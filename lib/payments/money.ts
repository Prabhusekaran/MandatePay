// Money is handled as whole euro cents, never as decimal fractions.
// The data files carry amounts as text with exactly two decimals ("300.00"),
// so nothing can be rounded on the way in or on the way out.

const AMOUNT_PATTERN = /^(0|[1-9]\d*)\.\d{2}$/;

/** Turns "1200.00" into 120000 cents. Rejects anything not written with exactly two decimals. */
export function parseAmount(text: string): number {
  if (typeof text !== "string" || !AMOUNT_PATTERN.test(text)) {
    throw new Error(`Not a valid amount: ${JSON.stringify(text)}`);
  }
  const [euros, cents] = text.split(".");
  const value = Number(euros) * 100 + Number(cents);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Amount too large: ${text}`);
  }
  return value;
}

/** Turns 120000 cents back into "1200.00". */
export function formatAmount(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error(`Not a valid amount in cents: ${cents}`);
  }
  const euros = Math.floor(cents / 100);
  const rest = String(cents % 100).padStart(2, "0");
  return `${euros}.${rest}`;
}
