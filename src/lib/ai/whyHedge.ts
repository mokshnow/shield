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

/** Normalize Kalshi tickers for consistent map keys and LLM row matching. */
export function normalizeWhyHedgeTicker(ticker: string): string {
  return ticker.trim().toUpperCase();
}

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

type ValidationResult = { ok: string } | { fail: string };

/** Reject wrong-side claims and exact compositional fallback clones. */
function validateWhyHedgeDetailed(
  text: string,
  input: WhyHedgeInput,
  relaxed = false,
): ValidationResult {
  let t = stripBoilerplate(text);
  if (!t) return { fail: "empty after strip" };

  const len = t.length;
  const minLen = relaxed ? 25 : 30;
  const maxLen = relaxed ? 600 : 550;
  if (len < minLen) return { fail: `too short (${len} < ${minLen})` };
  if (len > maxLen) return { fail: `too long (${len} > ${maxLen})` };

  const sentences = countSentences(t);
  if (!relaxed && (sentences < 1 || sentences > 5)) {
    return { fail: `sentence count ${sentences} out of range` };
  }
  if (relaxed && sentences < 1) return { fail: "no sentences" };

  if (hasWrongSideClaim(t, input.side)) return { fail: "wrong side claim" };

  // Exact compositional clone from buildWhyHedge — not polished Gemini copy
  if (
    !relaxed &&
    /^this contract pays if .+\. .+\. buying (?:YES|NO) pays when/i.test(t)
  ) {
    return { fail: "compositional template" };
  }

  if (!t.endsWith(".") && !t.endsWith("!") && !t.endsWith("?")) {
    t = `${t}.`;
  }

  return { ok: t };
}

function validateWhyHedge(text: string, input: WhyHedgeInput, relaxed = false): string | null {
  const result = validateWhyHedgeDetailed(text, input, relaxed);
  return "ok" in result ? result.ok : null;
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

function applyFallbacks(
  items: WhyHedgeInput[],
  result: Map<string, string>,
  llmAccepted: Set<string>,
  reason: string,
): void {
  for (const item of items) {
    const key = normalizeWhyHedgeTicker(item.ticker);
    if (llmAccepted.has(key)) continue;
    result.set(key, fallbackWhyHedge(item));
    console.warn(`[whyHedge] fallback ${key}: ${reason}`);
  }
}

function buildWhyHedgePrompt(business: string, items: WhyHedgeInput[]): string {
  const payload = items.map((item) => ({
    ticker: normalizeWhyHedgeTicker(item.ticker),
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
- Echo each ticker EXACTLY as given (same spelling and casing).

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

  const llmAccepted = new Set<string>();

  if (!hasLlmKey()) {
    console.warn(
      "[whyHedge] No LLM key (set GEMINI_API_KEY or OPENAI_API_KEY in .env.local and restart the dev server)",
    );
    applyFallbacks(items, result, llmAccepted, "no LLM key");
    return result;
  }

  const business = items[0]?.business || "your business";
  const byTicker = new Map(items.map((i) => [normalizeWhyHedgeTicker(i.ticker), i]));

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
      console.warn("[whyHedge] Failed to parse LLM JSON; compositional fallback.", {
        preview: text.slice(0, 200),
        error: parseErr instanceof Error ? parseErr.message : String(parseErr),
      });
      applyFallbacks(items, result, llmAccepted, "LLM JSON parse failed");
      return result;
    }

    const parsed = WhyHedgeBatchSchema.safeParse(parsedJson);
    if (!parsed.success) {
      console.warn("[whyHedge] LLM JSON failed schema validation; compositional fallback.", {
        issues: parsed.error.issues.slice(0, 3),
      });
      applyFallbacks(items, result, llmAccepted, "LLM schema validation failed");
      return result;
    }

    const returnedTickers = new Set<string>();

    for (const row of parsed.data.explanations) {
      const key = normalizeWhyHedgeTicker(row.ticker);
      returnedTickers.add(key);
      const input = byTicker.get(key);
      if (!input) {
        console.warn(`[whyHedge] LLM returned unknown ticker "${row.ticker}" (normalized: ${key})`);
        continue;
      }

      const strict = validateWhyHedgeDetailed(row.whyHedge, input);
      const validated =
        "ok" in strict ? strict.ok : validateWhyHedge(row.whyHedge, input, true);
      if (validated) {
        result.set(key, validated);
        llmAccepted.add(key);
        console.info(`[whyHedge] LLM ${key} (${validated.length} chars)`);
      } else {
        const reason =
          "fail" in strict ? strict.fail : "relaxed validation failed";
        console.warn(`[whyHedge] fallback ${key}: validation failed (${reason})`, {
          preview: row.whyHedge.slice(0, 120),
        });
      }
    }

    for (const item of items) {
      const key = normalizeWhyHedgeTicker(item.ticker);
      if (llmAccepted.has(key)) continue;
      const reason = returnedTickers.has(key)
        ? "validation failed"
        : "ticker missing from LLM response";
      result.set(key, fallbackWhyHedge(item));
      console.warn(`[whyHedge] fallback ${key}: ${reason}`);
    }

    if (llmAccepted.size === 0 && items.length > 0) {
      console.warn("[whyHedge] All tickers used compositional fallback.", {
        tickers: items.map((i) => normalizeWhyHedgeTicker(i.ticker)),
        rawExplanations: parsed.data.explanations.map((e) => ({
          ticker: e.ticker,
          length: e.whyHedge.length,
          preview: e.whyHedge.slice(0, 120),
        })),
      });
    }
  } catch (err) {
    console.warn("[whyHedge] LLM request failed; compositional fallback.", {
      error: err instanceof Error ? err.message : String(err),
    });
    applyFallbacks(items, result, llmAccepted, "LLM request failed");
  }

  return result;
}
