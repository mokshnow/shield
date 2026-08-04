import OpenAI from "openai";

const GEMINI_OPENAI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai/";

export type LlmProvider = "openai" | "gemini";

export function getLlmProvider(): LlmProvider {
  const explicit = process.env.LLM_PROVIDER?.toLowerCase();
  if (explicit === "gemini") return "gemini";
  if (explicit === "openai") return "openai";
  if (process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY) return "gemini";
  return "openai";
}

export function hasLlmKey(): boolean {
  return Boolean(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY);
}

/** OpenAI SDK client pointed at OpenAI or Gemini's OpenAI-compatible endpoint. */
export function getLlmClient(): OpenAI {
  const provider = getLlmProvider();

  if (provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is required when using Gemini");
    }
    return new OpenAI({
      apiKey,
      baseURL: process.env.OPENAI_BASE_URL || GEMINI_OPENAI_BASE,
    });
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is required");
  }
  return new OpenAI({
    apiKey,
    baseURL: process.env.OPENAI_BASE_URL || undefined,
  });
}

export function getChatModel(): string {
  if (process.env.OPENAI_CHAT_MODEL) return process.env.OPENAI_CHAT_MODEL;
  // gemini-2.0-flash / 2.5-flash often have free-tier quota 0 for new keys;
  // gemini-flash-latest tracks a currently available flash model.
  return getLlmProvider() === "gemini" ? "gemini-flash-latest" : "gpt-4o-mini";
}

export function getEmbedModel(): string {
  if (process.env.OPENAI_EMBED_MODEL) return process.env.OPENAI_EMBED_MODEL;
  // OpenAI-compatible Gemini embeddings model id
  return getLlmProvider() === "gemini" ? "gemini-embedding-001" : "text-embedding-3-small";
}

export function getOpenAI(): OpenAI {
  return getLlmClient();
}

/** Parse LLM JSON — strips markdown fences some models wrap around json_object output. */
export function parseLlmJsonContent(text: string): unknown {
  let trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fenced) trimmed = fenced[1]!.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    trimmed = trimmed.slice(start, end + 1);
  }
  return JSON.parse(trimmed);
}
