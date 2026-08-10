import { NextResponse } from "next/server";
import { z } from "zod";
import { extractRisks } from "@/lib/ai/risks";

export const runtime = "nodejs";
export const maxDuration = 60;

const BodySchema = z.object({
  business: z.string().min(10).max(4000),
  notional: z.number().positive().max(1_000_000_000),
  location: z.string().max(200).optional(),
  horizon: z.string().max(200).optional(),
  mode: z.enum(["smb", "enterprise"]).optional(),
});

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const body = BodySchema.parse(json);
    const risks = await extractRisks(body);
    return NextResponse.json(risks);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const rateLimited = /429|rate limit|quota|resource_exhausted/i.test(message);
    const status =
      message.includes("required") || message.includes("Invalid") || message.includes("Too small")
        ? 400
        : rateLimited
          ? 429
          : 500;
    return NextResponse.json(
      {
        error: rateLimited
          ? "AI rate limit hit — please wait a few seconds and try again."
          : message,
      },
      { status },
    );
  }
}
