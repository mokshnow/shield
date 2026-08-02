import { NextResponse } from "next/server";
import { isShareablePlan } from "@/lib/hedge/plan";
import { savePlan } from "@/lib/hedge/planStore";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!isShareablePlan(body)) {
      return NextResponse.json({ error: "Invalid plan payload" }, { status: 400 });
    }
    const id = await savePlan(body);
    return NextResponse.json({ id, path: `/plan/${id}` });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save plan";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
