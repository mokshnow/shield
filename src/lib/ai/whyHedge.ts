import { z } from "zod";
import { buildWhyHedge } from "@/lib/hedge/explain";
import type { Side } from "@/lib/hedge/size";
import { getChatModel, getOpenAI, hasLlmKey, parseLlmJsonContent } from "./client";

export type WhyHedgeInput = {
  ticker: string;
  business: string;
  matchedRisk: string;
  title: string;
  side: Side;
  paysWhen: string;
  yesSubTitle?: string;
};

const WhyHedgeBatchSchema = z.object({
  explanations: z.array(
    z.object({
      ticker: z.string(),
      whyHedge: z.string(),
    }),
  ),
});

const BOILERPLATE_PREFIX =
  /^(?:here(?:'s| is)|this (?:hedge|contract|market)|why this hedge:?|explanation:?)\s*[:\-—]?\s*/i;

/** Strip LLM framing; keep the explanation body. */
function stripBoilerplate(text: string): string {
  let t = text.replace(/\s+/g, " ").trim();
  t = t.replace(BOILERPLATE_PREFIX, "").trim();
  t = t.replace(/^["']|["']$/g, "").trim();
  return t;
}

function countSentences(text: string): number {
  const parts = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length > 0) return parts.length;
  return text.trim().length >= 30 ? 1 : 0;
}

function hasWrongSideClaim(text: string, side: Side): boolean {
  const sideUpper = side.toUpperCase();
  const opposite = side === "yes" ? "NO" : "YES";
  if (new RegExp(`\\b(?:buy(?:ing)?|take|taking)\\s+${opposite}\\b`, "i").test(text)) {
    return true;
  }
  return (
    new RegExp(`\\b${opposite}\\s+pays\\b`, "i").test(text) &&
    !new RegExp(`\\b${sideUpper}\\s+pays\\b`, "i").test(text)
  );
}

/** Reject wrong-side claims and exact compositional fallback clones. */
function validateWhyHedge(text: string, input: WhyHedgeInput, relaxed = false): string | null {
  let t = stripBoilerplate(text);
  if (!t) return null;

  const len = t.length;
  const minLen = relaxed ? 25 : 30;
  const maxLen = relaxed ? 600 : 550;
  if (len < minLen || len > maxLen) return null;

  const sentences = countSentences(t);
  if (!relaxed && (sentences < 1 || sentences > 5)) return null;
  if (relaxed && sentences < 1) return null;

  if (hasWrongSideClaim(t, input.side)) return null;

  // Exact compositional clone from buildWhyHedge — not polished Gemini copy
  if (
    !relaxed &&
    /^this contract pays if .+\. .+\. buying (?:YES|NO) pays when/i.test(t)
  ) {
    return null;
  }

  if (!t.endsWith(".") && !t.endsWith("!") && !t.endsWith("?")) {
    t = `${t}.`;
  }

  return t;
}

function fallbackWhyHedge(input: WhyHedgeInput): string {
  return buildWhyHedge({
    business: input.business,
    matchedRisk: input.matchedRisk,
    title: input.title,
    side: input.side,
    paysWhen: input.paysWhen,
    yesSubTitle: input.yesSubTitle,
    ticker: input.ticker,
  });
}

function buildWhyHedgePrompt(business: string, items: WhyHedgeInput[]): string {
  const payload = items.map((item) => ({
    ticker: item.ticker,
    marketTitle: item.title,
    matchedRisk: item.matchedRisk,
    side: item.side.toUpperCase(),
    paysWhen: item.paysWhen,
  }));

  return `You write "Why This Hedge" copy for Shield — plain-language explanations for small-business owners considering Kalshi prediction-market hedges.

Business: ${business}

For EACH hedge below, write one "whyHedge" field: 2–4 sentences, 30–550 characters total.

Tone — polished and specific, NOT a blunt template:
- Connect the Kalshi outcome to how this business actually feels the risk (cash flow, routes, ticket volume, margins, foot traffic).
- Sound confident and grounded — never salesy or hypey.
- Vary rhythm across entries; use situational ops detail where it fits.
- Plain English a shop owner gets. No jargon dump (no FOMC, EFFR, basis risk, discretionary).
- Do NOT invent strike numbers, prices, or dates not already in marketTitle or paysWhen.
- Do NOT repeat the same opener every time. Avoid starting every line with "This contract pays if…" or "Buying YES pays when…".
- Still be factual: the hedge must pay on the CORRECT side and outcome described in paysWhen.

Accuracy rules (critical):
- side and paysWhen define when THIS hedge pays. Never describe the opposite side paying.
- matchedRisk is what hurts the business; the contract should help offset that hurt when paysWhen occurs.
- Use the exact market strike/threshold from paysWhen — do not swap above/below or YES/NO meaning.

Return STRICT JSON:
{
  "explanations": [
    { "ticker": string, "whyHedge": string }
  ]
}

Hedges (write one explanation per ticker):
${JSON.stringify(payload, null, 2)}`;
}

async function requestWhyHedgeBatch(
  client: ReturnType<typeof getOpenAI>,
  business: string,
  items: WhyHedgeInput[],
  useJsonMode: boolean,
) {
  return client.chat.completions.create({
    model: getChatModel(),
    temperature: 0.45,
    ...(useJsonMode ? { response_format: { type: "json_object" as const } } : {}),
    messages: [
      {
        role: "system",
        content:
          "You write concise, polished hedge explanations for small-business owners. JSON only. Each whyHedge is 2–4 sentences, accurate to side and paysWhen, varied prose — never a repetitive template.",
      },
      { role: "user", content: buildWhyHedgePrompt(business, items) },
    ],
  });
}

/**
 * Batch-generate polished whyHedge copy via Gemini.
 * Falls back to compositional buildWhyHedge per ticker on missing key, LLM error, or validation failure.
 */
export async function generateWhyHedges(
  items: WhyHedgeInput[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (items.length === 0) return result;

  for (const item of items) {
    result.set(item.ticker, fallbackWhyHedge(item));
  }

  if (!hasLlmKey()) return result;

  const business = items[0]?.business || "your business";

  try {
    const client = getOpenAI();
    let response;
    try {
      response = await requestWhyHedgeBatch(client, business, items, true);
    } catch {
      response = await requestWhyHedgeBatch(client, business, items, false);
    }

    const text = response.choices[0]?.message?.content || "{}";
    let parsedJson: unknown;
    try {
      parsedJson = parseLlmJsonContent(text);
    } catch (parseErr) {
      console.warn("[whyHedge] Failed to parse LLM JSON; using compositional fallback.", {
        preview: text.slice(0, 200),
        error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      });
      return result;
    }

    const parsed = WhyHedgeBatchSchema.safeParse(parsedJson);
    if (!parsed.success) {
      console.warn("[whyHedge] LLM JSON failed schema validation; using compositional fallback.", {
        issues: parsed.error.issues.slice(0, 3),
      });
      return result;
    }

    const byTicker = new Map(items.map((i) => [i.ticker, i]));
    let llmAccepted = 0;
    const rejectionReasons: string[] = [];

    for (const row of parsed.data.explanations) {
      const input = byTicker.get(row.ticker);
      if (!input) continue;
      const validated =
        validateWhyHedge(row.whyHedge, input) ||
        validateWhyHedge(row.whyHedge, input, true);
      if (validated) {
        result.set(row.ticker, validated);
        llmAccepted++;
      } else {
        rejectionReasons.push(row.ticker);
      }
    }

    if (llmAccepted === 0 && items.length > 0) {
      console.warn("[whyHedge] All LLM explanations failed validation; compositional fallback in use.", {
        tickers: items.map((i) => i.ticker),
        rejected: rejectionReasons,
        rawExplanations: parsed.data.explanations.map((e) => ({
          ticker: e.ticker,
          length: e.whyHedge.length,
          preview: e.whyHedge.slice(0, 120),
        })),
      });
    }
  } catch (err) {
    console.warn("[whyHedge] LLM request failed; using compositional fallback.", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return result;
}
