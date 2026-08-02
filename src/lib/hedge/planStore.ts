import { promises as fs } from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { isShareablePlan, type ShareablePlan } from "@/lib/hedge/plan";

const PLANS_DIR = path.join(process.cwd(), "data", "plans");

async function ensureDir() {
  await fs.mkdir(PLANS_DIR, { recursive: true });
}

export async function savePlan(plan: ShareablePlan): Promise<string> {
  if (!isShareablePlan(plan)) {
    throw new Error("Invalid plan");
  }
  await ensureDir();
  const id = randomBytes(5).toString("hex");
  const file = path.join(PLANS_DIR, `${id}.json`);
  await fs.writeFile(file, JSON.stringify(plan, null, 2), "utf8");
  return id;
}

export async function loadPlan(id: string): Promise<ShareablePlan | null> {
  if (!/^[a-f0-9]{6,16}$/i.test(id)) return null;
  try {
    const raw = await fs.readFile(path.join(PLANS_DIR, `${id}.json`), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return isShareablePlan(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
