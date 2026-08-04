import { z } from "zod";
import { buildWhyHedge } from "@/lib/hedge/explain";
import type { Side } from "@/lib/hedge/size";
import { getChatModel, getOpenAI, hasLlmKey } from "./client";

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
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0).length;
}

/** Reject wrong-side claims and template-y one-liners. */
function validateWhyHedge(text: string, input: WhyHedgeInput): string | null {
  let t = stripBoilerplate(text);
  if (!t) return null;

  const len = t.length;
  if (len < 40 || len > 450) return null;

  const sentences = countSentences(t);
  if (sentences < 2 || sentences > 4) return null;

  const sideUpper = input.side.toUpperCase();
  const opposite = input.side === "yes" ? "NO" : "YES";
  if (new RegExp(`\\b(?:buy(?:ing)?|take|taking)\\s+${opposite}\\b`, "i").test(t)) {
    return null;
  }
  if (new RegExp(`\\b${opposite}\\s+pays\\b`, "i").test(t) && !new RegExp(`\\b${sideUpper}\\s+pays\\b`, "i").test(t)) {
    return null;
  }

  // Blunt compositional template — prefer LLM to sound different
  if (/^this contract pays if .+\. .+\. buying/i.test(t)) return null;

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

For EACH hedge below, write one "whyHedge" field: 2–4 sentences, 40–450 characters total.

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
    const response = await client.chat.completions.create({
      model: getChatModel(),
      temperature: 0.45,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You write concise, polished hedge explanations for small-business owners. JSON only. Each whyHedge is 2–4 sentences, accurate to side and paysWhen, varied prose — never a repetitive template.",
        },
        { role: "user", content: buildWhyHedgePrompt(business, items) },
      ],
    });

    const text = response.choices[0]?.message?.content || "{}";
    const parsed = WhyHedgeBatchSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return result;

    const byTicker = new Map(items.map((i) => [i.ticker, i]));
    for (const row of parsed.data.explanations) {
      const input = byTicker.get(row.ticker);
      if (!input) continue;
      const validated = validateWhyHedge(row.whyHedge, input);
      if (validated) {
        result.set(row.ticker, validated);
      }
    }
  } catch {
    // Keep compositional fallbacks already in result
  }

  return result;
}
