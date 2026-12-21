import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A seal on a run's state. The run travels through the visitor's browser between
 * steps, so without a seal a visitor could send back an edited state (counters
 * reset, a run that never ends). The server seals every state it hands out with
 * a secret only it holds, and continues only a state whose seal matches.
 */
export function sealOf(state: unknown, secret: string): string {
  return createHmac("sha256", secret).update(JSON.stringify(state)).digest("hex");
}

export function sealMatches(state: unknown, seal: unknown, secret: string): boolean {
  if (typeof seal !== "string" || !/^[0-9a-f]{64}$/.test(seal)) return false;
  const want = Buffer.from(sealOf(state, secret), "hex");
  return timingSafeEqual(want, Buffer.from(seal, "hex"));
}
