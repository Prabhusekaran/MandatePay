import type { Usage } from "./agent";

/**
 * A rough price per million tokens in US dollars, for Claude Opus 4.6 on Amazon
 * Bedrock through the EU routing. It is the higher of the public listings seen
 * on 18 December 2026 and is only there to give a feeling for the cost while a
 * run is going. The AWS bill is what counts.
 */
export const PRICE_PER_MILLION_USD = { input: 5.5, output: 27.5, cache_read: 0.55, cache_write: 6.875 } as const;

export function estimateCostUsd(usage: Usage): number {
  const p = PRICE_PER_MILLION_USD;
  const usd =
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cache_read +
      (usage.cache_write_input_tokens ?? 0) * p.cache_write) /
    1_000_000;
  return Math.round(usd * 100) / 100;
}
