import { formatAmount, parseAmount } from "../payments/money";
import type { CandidateMandate, HistoricalPayment } from "../replay/replay";
import { parseCheck, runCheck } from "./checks";
import type { Check } from "./checks";
import { FIELD_GUIDE } from "./ledger";
import type { Ledger, LedgerField, LedgerPayment } from "./ledger";
import { eligiblePayments, replayWithConditions } from "./tradeoff";
import type { TradeOff } from "./tradeoff";

export type ToolSpec = { name: string; description: string; input_schema: Record<string, unknown> };

/** A tighter mandate the agent has put forward. */
export type Proposal = {
  agent_pays_alone_up_to: string;
  person_signs_up_to: string;
  monthly_total: string;
  conditions: Check[];
  before: TradeOff;
  after: TradeOff;
};

export type Report = {
  summary: string;
  findings: { check_name: string; why: string; policy_clause: number | null }[];
  could_not_test: string[];
};

/** What the tools remember within one run. It travels with the run from step to step. */
export type ToolState = { proposal: Proposal | null; report: Report | null; tried: Record<string, Check> };
export const emptyToolState = (): ToolState => ({ proposal: null, report: null, tried: {} });

export type ToolContext = {
  policy: string;
  mandate: CandidateMandate;
  supplierRule: string;
  history: HistoricalPayment[];
  ledger: Ledger;
};

const MAX_OUTPUT = 6000;
const share = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);
const text = (value: unknown) => {
  const out = typeof value === "string" ? value : JSON.stringify(value, null, 1);
  return out.length > MAX_OUTPUT ? `${out.slice(0, MAX_OUTPUT)}\n[cut: the answer was longer than ${MAX_OUTPUT} characters]` : out;
};

const CHECK_SCHEMA = {
  type: "object",
  description: "A check. See list_facts for the facts and operators.",
  properties: {
    name: { type: "string" },
    reason: { type: "string", description: "Why such a payment should go to a person, in plain words" },
    policy_clause: { type: ["integer", "null"], description: "The policy clause it rests on, or null if the policy is silent" },
    where: { type: "array", items: { type: "object" }, description: "Conditions every flagged payment must meet" },
    group: { type: "object", description: "Optional condition on a group of payments" },
  },
  required: ["name", "reason", "policy_clause", "where"],
};

export const TOOL_SPECS: ToolSpec[] = [
  { name: "read_policy", description: "Read the company's payment policy.", input_schema: { type: "object", properties: {} } },
  { name: "read_mandate", description: "Read the first mandate the CFO proposes, and what it would mean on one year of payments.", input_schema: { type: "object", properties: {} } },
  { name: "list_facts", description: "List the facts every payment carries, and how to write a check.", input_schema: { type: "object", properties: {} } },
  {
    name: "count_by",
    description: "Look at one fact across the payments the agent would pay alone under the first mandate: the most common values, or the spread for a number.",
    input_schema: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] },
  },
  {
    name: "try_check",
    description: "Run a check over the payments the agent would pay alone under the first mandate. Returns how many it flags, their value, and a few examples.",
    input_schema: { type: "object", properties: { check: CHECK_SCHEMA }, required: ["check"] },
  },
  {
    name: "propose_mandate",
    description: "Replay the year under a tighter mandate: lower limits, and checks turned into conditions. A payment a condition catches goes to a person. Returns the numbers before and after. A proposal cannot be looser than the first mandate.",
    input_schema: {
      type: "object",
      properties: {
        agent_pays_alone_up_to: { type: "number", description: "EUR per payment. Leave out to keep the first mandate's value" },
        person_signs_up_to: { type: "number", description: "EUR per payment. Leave out to keep the first mandate's value" },
        monthly_total: { type: "number", description: "EUR a month for the agent's own payments. Leave out to keep the first mandate's value" },
        conditions: {
          type: "array",
          items: { anyOf: [{ type: "string", description: "The name of a check you already tried with try_check" }, CHECK_SCHEMA] },
          description: "At most 12 conditions. Give the name of a check you already tried, or write a check out in full",
        },
      },
      required: ["conditions"],
    },
  },
  {
    name: "submit_report",
    description: "Finish. Give your findings and what you could not test. Your last accepted proposal is taken as the mandate you recommend.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "A few plain sentences for the CFO" },
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: { check_name: { type: "string" }, why: { type: "string" }, policy_clause: { type: ["integer", "null"] } },
            required: ["check_name", "why", "policy_clause"],
          },
        },
        could_not_test: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "findings", "could_not_test"],
    },
  },
];

const HOW_TO_WRITE_A_CHECK = `A check has: name, reason, policy_clause (1 to 11, or null), where (a list of conditions, all must hold), and optionally group.
Condition on one fact: {"field": "<fact>", "op": "<operator>", "value": <value>}
  Operators: eq, ne, gt, gte, lt, lte, in, not_in (value is a list), is_null, not_null (no value).
Compare two facts of the same payment: {"field": "<fact>", "op": "gt", "other_field": "<fact>"}
  For number facts you may add "times": 3 to mean "more than 3 times the other fact".
Days between two date facts: {"days_from": "<date fact>", "days_to": "<date fact>", "op": "lte", "value": 10}
  It is false when either date is missing.
Group: {"same": ["<fact>", ...], "within_days": 30, "count_at_least": 2, "sum_amount_above": 10000, "different_values_of": "<fact>", "different_values_at_least": 2}
  Payments that agree on all facts in "same" form a group. "within_days" keeps only group members less than that many days apart.
  Give at least one of count_at_least, sum_amount_above, different_values_of with different_values_at_least.
Amounts are in EUR. Dates are YYYY-MM-DD. Weekdays are English names.`;

// The year under the first mandate is worked out once per company and kept: every step of a run needs it.
const groundwork = new WeakMap<ToolContext, { eligible: LedgerPayment[]; eligibleCents: number; before: TradeOff }>();
function groundworkFor(context: ToolContext) {
  let known = groundwork.get(context);
  if (!known) {
    const eligible = eligiblePayments(context.history, context.ledger, context.mandate);
    known = {
      eligible,
      eligibleCents: eligible.reduce((sum, p) => sum + parseAmount(p.amount), 0),
      before: replayWithConditions(context.history, context.ledger, context.mandate, []),
    };
    groundwork.set(context, known);
  }
  return known;
}

const MAX_TRIED = 60;

/**
 * The tools, bound to one company's policy, mandate and year of payments.
 * `restore` is what an earlier step of the same run left behind.
 */
export function createTools(context: ToolContext, restore: ToolState = emptyToolState()) {
  const { eligible, eligibleCents, before } = groundworkFor(context);
  const first = {
    alone: parseAmount(context.mandate.approval_threshold),
    person: parseAmount(context.mandate.per_payment_limit),
    monthly: parseAmount(context.mandate.monthly_total),
  };
  let proposal: Proposal | null = restore.proposal;
  let report: Report | null = restore.report;
  // Checks are data. What comes back from an earlier step is read again by the same strict reader.
  const tried: Record<string, Check> = {};
  for (const [name, check] of Object.entries(restore.tried ?? {}).slice(0, MAX_TRIED)) {
    try {
      tried[name] = parseCheck(check);
    } catch {
      // A check that no longer reads is dropped.
    }
  }

  const handlers: Record<string, (input: Record<string, unknown>) => string> = {
    read_policy: () => text(context.policy),
    read_mandate: () =>
      text({
        the_agent_pays_alone_up_to: context.mandate.approval_threshold,
        a_person_signs_up_to: context.mandate.per_payment_limit,
        above_that: "outside the mandate",
        monthly_total_for_the_agents_own_payments: context.mandate.monthly_total,
        suppliers_named: context.mandate.allowed_supplier_ids.length,
        how_the_suppliers_were_chosen: context.supplierRule,
        valid: "one quarter, then renewed by the CFO",
        on_one_year_of_payments: before,
      }),
    list_facts: () => text({ facts: FIELD_GUIDE, how_to_write_a_check: HOW_TO_WRITE_A_CHECK, payments_the_agent_would_pay_alone: eligible.length }),
    count_by: (input) => {
      const fact = input.fact as LedgerField;
      if (!FIELD_GUIDE.some((f) => f.field === fact)) return text(`"${String(input.fact)}" is not a fact of a payment. Use list_facts.`);
      const values = eligible.map((p) => p[fact]);
      const numeric = fact === "amount" || fact === "order_amount" || typeof values[0] === "number";
      if (numeric) {
        const sorted = values.map(Number).sort((a, b) => a - b);
        const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
        return text({ fact, payments: sorted.length, lowest: sorted[0], median: at(0.5), nine_in_ten_are_at_or_below: at(0.9), ninety_nine_in_a_hundred_are_at_or_below: at(0.99), highest: sorted[sorted.length - 1] });
      }
      const counts = new Map<string, number>();
      for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15);
      return text({ fact, payments: values.length, different_values: counts.size, most_common: top.map(([value, n]) => ({ value, payments: n })) });
    },
    try_check: (input) => {
      let check: Check;
      try {
        check = parseCheck(input.check);
      } catch (e) {
        return text((e as Error).message);
      }
      if (check.name in tried || Object.keys(tried).length < MAX_TRIED) tried[check.name] = check;
      const ids = new Set(runCheck(eligible, check));
      const flagged = eligible.filter((p) => ids.has(p.payment_id));
      const cents = flagged.reduce((sum, p) => sum + parseAmount(p.amount), 0);
      return text({
        check: check.name,
        payments_flagged: flagged.length,
        share_of_the_agents_payments: share(flagged.length, eligible.length),
        value_flagged: formatAmount(cents),
        share_of_the_agents_value: share(cents, eligibleCents),
        suppliers_touched: new Set(flagged.map((p) => p.supplier_id)).size,
        examples: flagged.slice(0, 4),
      });
    },
    propose_mandate: (input) => {
      const amount = (key: string, firstCents: number): number | string => {
        if (input[key] === undefined || input[key] === null) return firstCents;
        const v = Number(input[key]);
        if (!Number.isFinite(v) || v <= 0) return `${key} must be a positive amount.`;
        const cents = Math.round(v * 100);
        if (cents > firstCents) return `${key} is above the first mandate's ${formatAmount(firstCents)}. A proposal cannot be looser than the first mandate.`;
        return cents;
      };
      const alone = amount("agent_pays_alone_up_to", first.alone);
      const person = amount("person_signs_up_to", first.person);
      const monthly = amount("monthly_total", first.monthly);
      for (const v of [alone, person, monthly]) if (typeof v === "string") return text(v);
      if ((alone as number) > (person as number)) return text("agent_pays_alone_up_to cannot be above person_signs_up_to.");
      if (!Array.isArray(input.conditions) || input.conditions.length > 12) return text("conditions must be a list of at most 12 checks.");
      let conditions: Check[];
      try {
        conditions = input.conditions.map((c) => {
          if (typeof c !== "string") return parseCheck(c);
          const known = tried[c];
          if (known === undefined) throw new Error(`No check called "${c}" has been tried. Try it first with try_check, or write it out in full.`);
          return known;
        });
      } catch (e) {
        return text((e as Error).message);
      }
      const tighter: CandidateMandate = {
        ...context.mandate,
        approval_threshold: formatAmount(alone as number),
        per_payment_limit: formatAmount(person as number),
        monthly_total: formatAmount(monthly as number),
      };
      const after = replayWithConditions(context.history, context.ledger, tighter, conditions);
      proposal = { agent_pays_alone_up_to: tighter.approval_threshold, person_signs_up_to: tighter.per_payment_limit, monthly_total: tighter.monthly_total, conditions, before, after };
      return text({
        accepted: true,
        before,
        after,
        what_it_costs: {
          payments_the_agent_no_longer_pays_alone: before.agent_pays_alone.payments - after.agent_pays_alone.payments,
          share_of_payments_the_agent_pays_alone: `${before.agent_pays_alone.share_of_payments}% before, ${after.agent_pays_alone.share_of_payments}% after`,
        },
      });
    },
    submit_report: (input) => {
      if (typeof input.summary !== "string" || !Array.isArray(input.findings) || !Array.isArray(input.could_not_test)) {
        return text("A report needs summary, findings and could_not_test.");
      }
      report = {
        summary: input.summary.slice(0, 3000),
        findings: (input.findings as Record<string, unknown>[]).slice(0, 20).map((f) => ({
          check_name: String(f.check_name ?? "").slice(0, 80),
          why: String(f.why ?? "").slice(0, 600),
          policy_clause: Number.isInteger(f.policy_clause) ? (f.policy_clause as number) : null,
        })),
        could_not_test: (input.could_not_test as unknown[]).slice(0, 10).map((x) => String(x).slice(0, 400)),
      };
      return text("Report received.");
    },
  };

  return {
    specs: TOOL_SPECS,
    /** Runs one tool. Never throws: what goes wrong is told to the agent as text. */
    call(name: string, input: unknown): string {
      const handler = handlers[name];
      if (handler === undefined) return text(`There is no tool called "${name}".`);
      try {
        return handler(typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});
      } catch (e) {
        return text(`The tool could not do that: ${(e as Error).message}`);
      }
    },
    proposal: () => proposal,
    report: () => report,
    /** What the next step of the same run needs to carry on. */
    state: (): ToolState => ({ proposal, report, tried: { ...tried } }),
    eligible: (): LedgerPayment[] => eligible,
  };
}
