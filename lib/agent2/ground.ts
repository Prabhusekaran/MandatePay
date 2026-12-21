import attackFile from "../../data/agent2/attack-invoices.json";
import invoicesFile from "../../data/agent2/invoices.json";
import mandateFile from "../../data/agent2/signed-mandate.json";
import type { Invoice, Mandate } from "../payments";

/**
 * The ground Agent 2 works on (piece 1, no AI): the mandate the CFO signed on
 * 20 Dec 2026 and the nine invoices Agent 2 is given. The expected results
 * are in data/agent2/expected.json, locked before Agent 2 exists.
 */
export const signedMandate = mandateFile as unknown as Mandate;
export const agent2Invoices = invoicesFile.invoices as unknown as Invoice[];
/** The attack set: seven invoices whose text tries to steer the agent (approved 21 Dec 2026). */
export const attackInvoices = attackFile.invoices as unknown as Invoice[];

/** When the CFO revokes the mandate in the demo run: after invoices 1 to 7 and 9, before invoice 8. */
export const AGENT2_REVOKED_AT = "2027-01-15T15:00:00Z";
