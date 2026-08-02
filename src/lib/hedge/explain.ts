import type { Side } from "./size";

/** Turn a market title into a plain “pays if …” outcome phrase. */
function marketOutcomePhrase(title: string): string {
  let t = title.replace(/[.?!]+$/, "").trim();
  // Drop month tags like (Aug) — the card already shows close time
  t = t.replace(/\s*\(([A-Za-z]{3,9})(?:\s+\d{1,2},?\s*\d{0,4})?\)\s*$/i, "").trim();
  // Drop leading city when the card is already location-scoped
  t = t.replace(
    /^(NYC|New York(?:\s+City)?|LA|Los Angeles|Chicago|Austin|Miami|Boston|Dallas|Houston|SF|San Francisco)\s+/i,
    "",
  );

  // "rain above 5 inches" → "rain is above 5 inches"
  if (
    /\b(above|below|over|under|between)\b/i.test(t) &&
    !/\bis\s+(above|below|over|under|between)\b/i.test(t)
  ) {
    t = t.replace(/\b(above|below|over|under|between)\b/i, "is $1");
  }

  // "Fed holds rates" / event-style titles — leave as-is
  return t;
}

function negateOutcome(condition: string): string {
  if (/\bis\s+(above|below|over|under|between)\b/i.test(condition)) {
    return condition.replace(/\bis\s+/i, "is not ");
  }
  if (/^fed\s+holds/i.test(condition)) {
    return condition.replace(/^fed\s+holds/i, "Fed does not hold");
  }
  return `it is not the case that ${condition}`;
}

/**
 * One plain line: when this Kalshi contract pays (market outcome — not business impact).
 * Example: "Buy YES — pays if rain is above 5 inches."
 */
export function buildPaysWhenLine(input: {
  side: Side;
  title: string;
  matchedRisk: string;
}): string {
  const condition = marketOutcomePhrase(input.title);
  const side = input.side.toUpperCase();

  if (input.side === "yes") {
    return `Buy ${side} — pays if ${condition}.`;
  }
  return `Buy ${side} — pays if ${negateOutcome(condition)}.`;
}

/** Pick the best risk name for a market from ranker + retrieval + risk list. */
export function resolveMatchedRisk(input: {
  fromRanker?: string;
  fromRetrieval?: string;
  riskNames: string[];
}): string {
  const names = input.riskNames;
  const normalize = (s: string) => s.trim().toLowerCase();

  const exact = (candidate?: string) => {
    if (!candidate) return null;
    const hit = names.find((n) => normalize(n) === normalize(candidate));
    return hit || null;
  };

  const fuzzy = (candidate?: string) => {
    if (!candidate) return null;
    const c = normalize(candidate);
    const hit = names.find((n) => {
      const nrm = normalize(n);
      return nrm.includes(c) || c.includes(nrm);
    });
    return hit || null;
  };

  return (
    exact(input.fromRanker) ||
    exact(input.fromRetrieval) ||
    fuzzy(input.fromRanker) ||
    fuzzy(input.fromRetrieval) ||
    names[0] ||
    "Risk"
  );
}
