export const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export function severityRank(severity: string | undefined): number {
  return severity ? (SEVERITY_RANK[severity] ?? 9) : 9;
}

/** Lower rank = higher severity (high=0, medium=1, low=2, unknown=9). */
export function severityRankForMatchedRisk(
  matchedRisk: string | undefined,
  risks: { name: string; severity: string }[],
): number {
  if (!matchedRisk) return 9;
  const key = matchedRisk.toLowerCase();
  const hit = risks.find((r) => r.name.toLowerCase() === key);
  return hit ? severityRank(hit.severity) : 9;
}

export function severityRankFromMap(
  matchedRisk: string | undefined,
  severityByRisk: Map<string, string>,
): number {
  if (!matchedRisk) return 9;
  return severityRank(severityByRisk.get(matchedRisk.toLowerCase()));
}
