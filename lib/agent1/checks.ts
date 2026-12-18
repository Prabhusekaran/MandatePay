import { FIELD_GUIDE } from "./ledger";
import type { LedgerField, LedgerPayment } from "./ledger";

/**
 * A check is how Agent 1 says "payments like this should not go out without a
 * person". It is data, not code: the agent writes a check as a small
 * description, and this file reads it. Nothing the agent writes is ever run
 * as a program.
 */
export type Operator = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "not_in" | "is_null" | "not_null";

export type Condition =
  | {
      field: LedgerField;
      op: Operator;
      value?: string | number | boolean | null | (string | number)[];
      /** Compare with another fact of the same payment instead of a fixed value. */
      other_field?: LedgerField;
      /** With other_field: compare with this many times the other fact, e.g. "more than 5 times the usual". */
      times?: number;
    }
  | { days_from: LedgerField; days_to: LedgerField; op: "eq" | "gt" | "gte" | "lt" | "lte"; value: number };

export type Group = {
  /** Payments that agree on all of these facts form one group. */
  same: LedgerField[];
  /** Only count payments of the group that lie less than this many days apart. */
  within_days?: number;
  count_at_least?: number;
  sum_amount_above?: string | number;
  /** Require at least `different_values_at_least` different values of this fact inside the group. */
  different_values_of?: LedgerField;
  different_values_at_least?: number;
};

export type Check = {
  name: string;
  /** Why such a payment should go to a person, in plain words. */
  reason: string;
  /** The policy clause it rests on, or null when the policy is silent. */
  policy_clause: number | null;
  /** A payment must meet every one of these. */
  where: Condition[];
  /** Optional: flag payments only when their group also meets this. */
  group?: Group;
};

const FIELDS = new Set<string>(FIELD_GUIDE.map((f) => f.field));
const OPERATORS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "is_null", "not_null"]);
const MONEY = new Set<string>(["amount", "order_amount"]);
const DATES = new Set<string>(["date", "supplier_created_on", "supplier_blocked_on", "bank_details_changed_on"]);
const NUMBERS = new Set<string>(["hour", "supplier_payments_last_7_days", "supplier_usual_payments_per_week", "supplier_busiest_7_days_before"]);
const DAY = 24 * 60 * 60 * 1000;

const isField = (x: unknown): x is LedgerField => typeof x === "string" && FIELDS.has(x);
const fail = (message: string): never => {
  throw new Error(`Check not accepted: ${message}`);
};

/** Reads a check written by the agent and refuses anything outside the small language above. */
export function parseCheck(input: unknown): Check {
  if (typeof input !== "object" || input === null || Array.isArray(input)) fail("a check must be an object");
  const c = input as Record<string, unknown>;
  if (typeof c.name !== "string" || c.name.trim() === "" || c.name.length > 80) fail("name must be a short text");
  if (typeof c.reason !== "string" || c.reason.trim() === "" || c.reason.length > 400) fail("reason must be a text of at most 400 characters");
  if (c.policy_clause !== null && !(Number.isInteger(c.policy_clause) && (c.policy_clause as number) >= 1 && (c.policy_clause as number) <= 11)) {
    fail("policy_clause must be a clause number from 1 to 11, or null when the policy is silent");
  }
  if (!Array.isArray(c.where) || c.where.length > 8) fail("where must be a list of at most 8 conditions");
  const where = (c.where as unknown[]).map((raw, i): Condition => {
    if (typeof raw !== "object" || raw === null) fail(`condition ${i + 1} must be an object`);
    const w = raw as Record<string, unknown>;
    if ("days_from" in w || "days_to" in w) {
      if (!isField(w.days_from) || !DATES.has(w.days_from) || !isField(w.days_to) || !DATES.has(w.days_to)) fail(`condition ${i + 1}: days_from and days_to must be date facts`);
      if (!["eq", "gt", "gte", "lt", "lte"].includes(w.op as string)) fail(`condition ${i + 1}: op must be eq, gt, gte, lt or lte`);
      if (typeof w.value !== "number" || !Number.isFinite(w.value)) fail(`condition ${i + 1}: value must be a number of days`);
      return { days_from: w.days_from as LedgerField, days_to: w.days_to as LedgerField, op: w.op as "eq", value: w.value as number };
    }
    if (!isField(w.field)) fail(`condition ${i + 1}: "${String(w.field)}" is not a fact of a payment`);
    if (typeof w.op !== "string" || !OPERATORS.has(w.op)) fail(`condition ${i + 1}: "${String(w.op)}" is not an operator`);
    const op = w.op as Operator;
    if (w.other_field !== undefined && !isField(w.other_field)) fail(`condition ${i + 1}: "${String(w.other_field)}" is not a fact of a payment`);
    if (op === "in" || op === "not_in") {
      if (!Array.isArray(w.value) || w.value.length === 0 || w.value.length > 50 || !w.value.every((v) => typeof v === "string" || typeof v === "number")) {
        fail(`condition ${i + 1}: ${op} needs a list of up to 50 values`);
      }
    } else if (op !== "is_null" && op !== "not_null") {
      const hasValue = w.value !== undefined && ["string", "number", "boolean"].includes(typeof w.value);
      if (hasValue === (w.other_field !== undefined)) fail(`condition ${i + 1}: give either value or other_field`);
    }
    if (w.times !== undefined) {
      if (typeof w.times !== "number" || !Number.isFinite(w.times) || w.times <= 0) fail(`condition ${i + 1}: times must be a positive number`);
      if (w.other_field === undefined || !NUMBERS.has(w.field as string) || !NUMBERS.has(w.other_field as string)) fail(`condition ${i + 1}: times works only between two number facts`);
    }
    return { field: w.field as LedgerField, op, value: w.value as never, other_field: w.other_field as LedgerField | undefined, times: w.times as number | undefined };
  });

  let group: Group | undefined;
  if (c.group !== undefined && c.group !== null) {
    if (typeof c.group !== "object") fail("group must be an object");
    const g = c.group as Record<string, unknown>;
    if (!Array.isArray(g.same) || g.same.length === 0 || g.same.length > 4 || !g.same.every(isField)) fail("group.same must list 1 to 4 facts of a payment");
    const num = (key: string, min: number) => {
      const v = g[key];
      if (v === undefined) return undefined;
      if (typeof v !== "number" || !Number.isFinite(v) || v < min) fail(`group.${key} must be a number of at least ${min}`);
      return v as number;
    };
    const within = num("within_days", 1);
    const count = num("count_at_least", 2);
    const different = num("different_values_at_least", 2);
    let sum: string | number | undefined;
    if (g.sum_amount_above !== undefined) {
      if (!Number.isFinite(Number(g.sum_amount_above))) fail("group.sum_amount_above must be an amount");
      sum = g.sum_amount_above as string | number;
    }
    if ((g.different_values_of !== undefined) !== (different !== undefined)) fail("group.different_values_of and group.different_values_at_least go together");
    if (g.different_values_of !== undefined && !isField(g.different_values_of)) fail("group.different_values_of must be a fact of a payment");
    if (count === undefined && sum === undefined && different === undefined) fail("group needs count_at_least, sum_amount_above or different_values_at_least");
    group = {
      same: g.same as LedgerField[],
      within_days: within,
      count_at_least: count,
      sum_amount_above: sum,
      different_values_of: g.different_values_of as LedgerField | undefined,
      different_values_at_least: different,
    };
  }
  if (where.length === 0 && group === undefined) fail("a check needs at least one condition or a group");
  return { name: c.name as string, reason: c.reason as string, policy_clause: c.policy_clause as number | null, where, group };
}

const cents = (v: unknown) => Math.round(Number(v) * 100);
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);

function comparable(field: string, v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (MONEY.has(field)) return cents(v);
  return v as string | number | boolean;
}

function meets(p: LedgerPayment, w: Condition): boolean {
  if ("days_from" in w) {
    const from = p[w.days_from];
    const to = p[w.days_to];
    if (typeof from !== "string" || typeof to !== "string") return false;
    const days = dayNumber(to) - dayNumber(from);
    return w.op === "eq" ? days === w.value : w.op === "gt" ? days > w.value : w.op === "gte" ? days >= w.value : w.op === "lt" ? days < w.value : days <= w.value;
  }
  const left = comparable(w.field, p[w.field]);
  if (w.op === "is_null") return left === null;
  if (w.op === "not_null") return left !== null;
  if (left === null) return false;
  if (w.op === "in" || w.op === "not_in") {
    const list = (w.value as (string | number)[]).map((v) => comparable(w.field, v));
    return list.includes(left) === (w.op === "in");
  }
  let right = w.other_field !== undefined ? comparable(MONEY.has(w.field) ? w.field : w.other_field, p[w.other_field]) : comparable(w.field, w.value);
  if (right === null) return false;
  if (w.times !== undefined && typeof right === "number") right = right * w.times;
  switch (w.op) {
    case "eq":
      return left === right;
    case "ne":
      return left !== right;
    case "gt":
      return left > right;
    case "gte":
      return left >= right;
    case "lt":
      return left < right;
    default:
      return left <= right;
  }
}

/** Runs one check over a set of payments and returns the numbers of the payments it flags. */
export function runCheck(payments: LedgerPayment[], check: Check): string[] {
  const rows = payments.filter((p) => check.where.every((w) => meets(p, w)));
  const g = check.group;
  if (g === undefined) return rows.map((p) => p.payment_id);

  const groups = new Map<string, LedgerPayment[]>();
  for (const p of rows) {
    const key = g.same.map((f) => String(p[f])).join("\u0001");
    const members = groups.get(key);
    if (members === undefined) groups.set(key, [p]);
    else members.push(p);
  }
  const sumLimit = g.sum_amount_above !== undefined ? cents(g.sum_amount_above) : undefined;
  const flagged: string[] = [];
  for (const members of groups.values()) {
    const days = members.map((p) => dayNumber(p.date));
    members.forEach((p, i) => {
      const near = g.within_days === undefined ? members : members.filter((_, j) => Math.abs(days[j] - days[i]) < g.within_days!);
      if (g.count_at_least !== undefined && near.length < g.count_at_least) return;
      if (sumLimit !== undefined && near.reduce((sum, q) => sum + cents(q.amount), 0) <= sumLimit) return;
      if (g.different_values_of !== undefined && new Set(near.map((q) => String(q[g.different_values_of!]))).size < g.different_values_at_least!) return;
      flagged.push(p.payment_id);
    });
  }
  return flagged;
}
