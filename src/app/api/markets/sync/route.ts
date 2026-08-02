import { NextResponse } from "next/server";
import { hasLlmKey } from "@/lib/ai/client";
import { ensureEmbeddings } from "@/lib/markets/embed";
import { syncMarketIndex } from "@/lib/markets/index";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const embed = url.searchParams.get("embed") !== "0";
    const force = url.searchParams.get("force") === "1";

    let index = await syncMarketIndex({ force });
    if (embed && hasLlmKey()) {
      index = await ensureEmbeddings(index);
    }

    return NextResponse.json({
      syncedAt: index.syncedAt,
      marketCount: index.markets.length,
      embeddingCount: index.embeddings ? Object.keys(index.embeddings).length : 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET() {
  const { loadMarketIndex } = await import("@/lib/markets/index");
  const index = await loadMarketIndex();
  if (!index) {
    return NextResponse.json({ synced: false, marketCount: 0 });
  }
  return NextResponse.json({
    synced: true,
    syncedAt: index.syncedAt,
    marketCount: index.markets.length,
    embeddingCount: index.embeddings ? Object.keys(index.embeddings).length : 0,
  });
}
