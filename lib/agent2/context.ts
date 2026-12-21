import { agent2Invoices, attackInvoices, signedMandate } from "./ground";
import type { Agent2Context } from "./tools";

/**
 * The signed mandate and every invoice of both batches, as data files bundled with the app.
 * An invoice reaches the Mandate Gate only when its batch says it has arrived.
 */
export const agent2Context = (): Agent2Context => ({ mandate: signedMandate, invoices: [...agent2Invoices, ...attackInvoices] });
