// Claude Haiku 4.5 pricing (USD per million tokens).
// https://www.anthropic.com/pricing
export const PRICING = {
  inputPerMillion: 1.0,
  outputPerMillion: 5.0,
  cacheReadPerMillion: 0.1,
  cacheCreationPerMillion: 1.25,
} as const;

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
};

export function costFor(u: Usage): number {
  return (
    (u.input_tokens * PRICING.inputPerMillion +
      u.output_tokens * PRICING.outputPerMillion +
      u.cache_read_tokens * PRICING.cacheReadPerMillion +
      u.cache_creation_tokens * PRICING.cacheCreationPerMillion) /
    1_000_000
  );
}

/** What /api/usage answers: every turn this visitor has played. */
export type UsageSummary = { turns: number; tokens: Usage; estimatedCostUsd: number };

/** The totals with one more turn, from what its reply said it used. */
export function addTurn({ turns, tokens: t }: UsageSummary, turn: Usage): UsageSummary {
  const tokens = {
    input_tokens: t.input_tokens + turn.input_tokens,
    output_tokens: t.output_tokens + turn.output_tokens,
    cache_read_tokens: t.cache_read_tokens + turn.cache_read_tokens,
    cache_creation_tokens: t.cache_creation_tokens + turn.cache_creation_tokens,
  };
  return { turns: turns + 1, tokens, estimatedCostUsd: costFor(tokens) };
}

export function formatCost(usd: number): string {
  if (usd < 0.001) return "<$0.001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
