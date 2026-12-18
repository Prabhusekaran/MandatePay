import { readFileSync } from "node:fs";
import path from "node:path";
import { examMandate } from "../cases/exam";
import type { PlantedRecord } from "../cases/exam";
import { parsePaymentsCsvFull } from "../replay/history";
import type { CandidateMandate } from "../replay/replay";
import { buildLedger } from "./ledger";
import type { ToolContext } from "./tools";

let loaded: ToolContext | null = null;

/**
 * Everything Agent 1's tools work on: the policy, the first mandate and the
 * year of payments with the planted records mixed in. It is read from the
 * app's own data files, once, on the server. The agent is given none of these
 * files, only what its tools answer.
 */
export function agent1Context(root: string = process.cwd()): ToolContext {
  if (loaded) return loaded;
  // Each file is named in full, so only these four travel with the deployed app.
  const policy = readFileSync(path.join(root, "data/policy.md"), "utf8");
  const first = JSON.parse(readFileSync(path.join(root, "data/first-mandate.json"), "utf8")) as CandidateMandate & { supplier_rule: string };
  const real = parsePaymentsCsvFull(readFileSync(path.join(root, "data/history/bpi2019-payments.csv"), "utf8"));
  const planted = (JSON.parse(readFileSync(path.join(root, "data/cases/planted-records.json"), "utf8")) as { records: PlantedRecord[] }).records;
  loaded = {
    policy,
    mandate: examMandate(first, planted),
    supplierRule: first.supplier_rule,
    history: [...real, ...planted],
    ledger: buildLedger(real, planted),
  };
  return loaded;
}
