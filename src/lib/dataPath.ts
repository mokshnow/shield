import path from "path";

/** Local: ./data · Vercel/serverless: /tmp (only writable path). */
export function dataRoot(): string {
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join("/tmp", "shield-data");
  }
  return path.join(process.cwd(), "data");
}

export function cacheDir(): string {
  return path.join(dataRoot(), "cache");
}

export function plansDir(): string {
  return path.join(dataRoot(), "plans");
}
