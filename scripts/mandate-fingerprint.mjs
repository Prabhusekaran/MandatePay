// Works out a mandate's fingerprint without the app, so anyone can check it.
//
//   node scripts/mandate-fingerprint.mjs data/agent2/signed-mandate.json
//
// The fingerprint is SHA-256 over the mandate written out with its keys in
// alphabetical order and no spaces. It must equal the "mandate_fingerprint"
// on every payment record and evidence pack made under that mandate.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v !== null && typeof v === "object"
      ? `{${Object.keys(v)
          .filter((k) => v[k] !== undefined)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(",")}}`
      : JSON.stringify(v);

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/mandate-fingerprint.mjs <mandate.json>");
  process.exit(1);
}
const mandate = JSON.parse(readFileSync(file, "utf8"));
console.log(`sha256:${createHash("sha256").update(canonical(mandate), "utf8").digest("hex")}`);
