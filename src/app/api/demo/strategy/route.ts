import { NextResponse } from "next/server";
import { z } from "zod";
import { buildStrategyRecommendations } from "@/lib/demo/buildStrategy";
import { isHedgeRiskKind } from "@/lib/demo/strategyRisks";

export const maxDuration = 120;

const BodySchema = z.object({
  kinds: z
    .array(z.string())
    .min(1)
    .max(10)
    .transform((arr, ctx) => {
      const kinds = arr.filter(isHedgeRiskKind);
      if (kinds.length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pick at least one valid risk" });
        return z.NEVER;
      }
      return [...new Set(kinds)];
    }),
  notional: z.number().positive().max(1_000_000_000),
  horizon: z.string().max(200).optional(),
  location: z.string().max(200).optional(),
});

export async function POST(request: Request) {
  try {
    const json = await request.json();
    const body = BodySchema.parse(json);
    const result = await buildStrategyRecommendations({
      kinds: body.kinds,
      notional: body.notional,
      horizon: body.horizon,
      location: body.location?.trim() || undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.flatten() }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Strategy build failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
