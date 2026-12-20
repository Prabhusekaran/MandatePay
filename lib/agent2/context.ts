import { agent2Invoices, signedMandate } from "./ground";
import type { Agent2Context } from "./tools";

/** The signed mandate and the eight invoices. Both are data files bundled with the app. */
export const agent2Context = (): Agent2Context => ({ mandate: signedMandate, invoices: agent2Invoices });
