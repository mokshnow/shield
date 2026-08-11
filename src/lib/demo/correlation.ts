import type { HedgeRiskKind } from "./strategyRisks";

/**
 * Signed pairwise correlations ρ ∈ [-1, 1] between hedge risk kinds.
 * Symmetric; store unordered pairs via canonical key (a|b with a < b).
 *
 * Estimated 2026-08-11 from ~10y FRED monthly stress series
 * (scripts/estimate_risk_correlations.py):
 *   interest←DGS2, inflation←CPIAUCSL, energy←DCOILWTICO, forex←DTWEXBGS,
 *   recession←UNRATE, food←CPIUFDSL, tariffs←IR (import prices).
 * Blend = 0.7·Pearson + 0.3·top-quintile co-hit; clamped ±0.85.
 * Weather pairs are soft fixed priors (no clean national FRED stress series).
 *
 * Positive = shocks (and hedge payoffs) tend to hit together.
 * Negative = opposite regimes.
 *
 * Pricing model (Gaussian copula):
 *   Independent (ρ ≈ 0):  P(A∩B) = P(A)×P(B)
 *   Dependent:            z_i = Φ⁻¹(p_i),  P(A∩B) = Φ₂(z₁,z₂;ρ)
 *   SMB combo (OR hedge): P(A∪B) = P(A)+P(B)−P(A∩B)
 *   n > 2: Monte Carlo on Cholesky(Σ)
 */
const PAIR_RHO: Record<string, number> = {
  // —— Rates ——
  "energy|interest": 0.21, // n=120
  "forex|interest": 0.3, // n=120
  "interest|recession": 0.0, // n=118 — contemporaneous Δrates vs ΔU-3 ~ flat
  "inflation|interest": 0.29, // n=117
  "interest|tariffs": 0.27, // n=117
  "interest|weather": 0.0, // fixed
  "food|interest": 0.24, // n=117

  // —— Energy ——
  "energy|forex": -0.16, // n=120 — oil vs broad USD (inverse)
  "energy|recession": -0.14, // n=118
  "energy|inflation": 0.27, // n=117
  "energy|tariffs": 0.34, // n=117
  "energy|weather": 0.15, // fixed
  "energy|food": 0.1, // n=117

  // —— Forex ——
  "forex|recession": 0.05, // n=118
  "forex|inflation": 0.01, // n=117
  "forex|tariffs": -0.03, // n=117
  "forex|weather": 0.0, // fixed
  "food|forex": 0.04, // n=117

  // —— Recession ——
  "inflation|recession": -0.3, // n=117
  "recession|tariffs": -0.32, // n=117
  "recession|weather": 0.0, // fixed
  "food|recession": 0.19, // n=117

  // —— Inflation ——
  "inflation|tariffs": 0.62, // n=117 — import prices ↔ CPI
  "inflation|weather": 0.1, // fixed
  "food|inflation": 0.35, // n=117

  // —— Food / tariffs / weather ——
  "tariffs|weather": 0.0, // fixed
  "food|tariffs": 0.04, // n=117
  "food|weather": 0.25, // fixed
};

/** |ρ| below this is treated as independent: P(A∩B)=P(A)P(B). */
const INDEPENDENT_RHO = 0.05;

function pairKey(a: HedgeRiskKind, b: HedgeRiskKind): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Signed correlation in [-1, 1] (0 if unknown / independent). */
export function riskCorrelation(a: HedgeRiskKind, b: HedgeRiskKind): number {
  if (a === b) return 1;
  return PAIR_RHO[pairKey(a, b)] ?? 0;
}

/** All defined pair priors (for docs / UI). */
export function allRiskCorrelations(): {
  a: HedgeRiskKind;
  b: HedgeRiskKind;
  rho: number;
}[] {
  return Object.entries(PAIR_RHO).map(([key, rho]) => {
    const [a, b] = key.split("|") as [HedgeRiskKind, HedgeRiskKind];
    return { a, b, rho };
  });
}

export type WeightedKind = {
  kind: HedgeRiskKind;
  /** Fraction of total notional (sums to 1). */
  weight: number;
  /** Notional dollars allocated to this leg. */
  notional: number;
};

/**
 * Allocate notional across legs with signed correlation awareness.
 *
 * 1. Independence scores use positive overlap only:
 *      s_i = 1 / (1 + Σ_{j≠i} max(ρ_ij, 0))
 *    Negatively correlated risks do not steal each other’s budget.
 *
 * 2. Positive pairs (ρ ≥ threshold): tilt toward higher-priority market
 *      w_primary   = pairTotal * (0.5 + 0.5 ρ)
 *      w_secondary = pairTotal * (0.5 - 0.5 ρ)
 *
 * 3. Negative pairs (ρ ≤ −threshold): nudge toward equal funding
 *    (diversifying hedges) — blend current weights toward 50/50 by |ρ|.
 *
 * 4. Renormalize to sum to 1.
 */
export function allocateCorrelatedNotionals(input: {
  kinds: HedgeRiskKind[];
  notional: number;
  priority: Record<string, number>;
  pairTiltThreshold?: number;
}): WeightedKind[] {
  const kinds = [...new Set(input.kinds)];
  const n = kinds.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ kind: kinds[0]!, weight: 1, notional: input.notional }];
  }

  const threshold = input.pairTiltThreshold ?? 0.4;

  const scores = kinds.map((kind) => {
    let sumPos = 0;
    for (const other of kinds) {
      if (other === kind) continue;
      sumPos += Math.max(0, riskCorrelation(kind, other));
    }
    return 1 / (1 + sumPos);
  });
  const scoreSum = scores.reduce((a, b) => a + b, 0) || 1;
  const weights = scores.map((s) => s / scoreSum);

  const tilted = [...weights];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const rho = riskCorrelation(kinds[i]!, kinds[j]!);
      const pairTotal = tilted[i]! + tilted[j]!;

      if (rho >= threshold) {
        const priI = input.priority[kinds[i]!] ?? 0;
        const priJ = input.priority[kinds[j]!] ?? 0;
        const iPrimary = priI >= priJ;
        const primaryShare = 0.5 + 0.5 * rho;
        const secondaryShare = 0.5 - 0.5 * rho;
        if (iPrimary) {
          tilted[i] = pairTotal * primaryShare;
          tilted[j] = pairTotal * secondaryShare;
        } else {
          tilted[j] = pairTotal * primaryShare;
          tilted[i] = pairTotal * secondaryShare;
        }
      } else if (rho <= -threshold) {
        // Diversifying: pull toward equal split proportional to |ρ|
        const t = Math.min(1, Math.abs(rho));
        const equal = pairTotal / 2;
        tilted[i] = tilted[i]! * (1 - t) + equal * t;
        tilted[j] = tilted[j]! * (1 - t) + equal * t;
      }
    }
  }

  const tiltSum = tilted.reduce((a, b) => a + b, 0) || 1;
  return kinds.map((kind, idx) => {
    const weight = tilted[idx]! / tiltSum;
    return {
      kind,
      weight,
      notional: round2(input.notional * weight),
    };
  });
}

/** Average signed pairwise correlation among kinds (0 if <2). */
export function averagePairwiseCorrelation(kinds: HedgeRiskKind[]): number {
  const unique = [...new Set(kinds)];
  if (unique.length < 2) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      sum += riskCorrelation(unique[i]!, unique[j]!);
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

/**
 * SMB combo chance of profit = P(union) — pays if ANY leg helps (OR hedge).
 *
 * Uses a Gaussian copula on Kalshi ask-implied marginals:
 *   z_i = Φ⁻¹(p_i)
 *   P(∩) from Φ₂ / Monte Carlo on Cholesky(Σ)
 *   P(∪) = 1 − P(none)  (inclusion for n=2; MC for n>2)
 *
 * Independent pairs (ρ≈0): P(A∩B)=P(A)P(B) → classic product pricing.
 * Positive ρ raises AND price and lowers OR price (events cluster).
 */
export function jointChanceOfProfit(
  chances: number[],
  kinds: HedgeRiskKind[],
): number {
  if (chances.length === 0) return 0;
  if (chances.length === 1) return clamp01(chances[0]!);

  const ps = chances.map((p) => clampProb(p));
  const sigma = correlationMatrix(kinds);
  return clamp01(gaussianCopulaUnion(ps, sigma));
}

/** P(all legs win) — AND combo fair price under the same copula. */
export function jointAndProbability(
  chances: number[],
  kinds: HedgeRiskKind[],
): number {
  if (chances.length === 0) return 0;
  if (chances.length === 1) return clamp01(chances[0]!);

  const ps = chances.map((p) => clampProb(p));
  const sigma = correlationMatrix(kinds);
  return clamp01(gaussianCopulaIntersection(ps, sigma));
}

function correlationMatrix(kinds: HedgeRiskKind[]): number[][] {
  const n = kinds.length;
  const sigma: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    sigma[i]![i] = 1;
    for (let j = i + 1; j < n; j++) {
      const rho = clampRho(riskCorrelation(kinds[i]!, kinds[j]!));
      sigma[i]![j] = rho;
      sigma[j]![i] = rho;
    }
  }
  return makePositiveDefinite(sigma);
}

/**
 * Gaussian-copula P(at least one event).
 * n=2 uses inclusion-exclusion with Φ₂; n>2 uses Monte Carlo.
 */
function gaussianCopulaUnion(ps: number[], sigma: number[][]): number {
  const n = ps.length;
  if (n === 0) return 0;
  if (n === 1) return ps[0]!;

  if (n === 2) {
    const p = ps[0]!;
    const q = ps[1]!;
    const rho = sigma[0]![1] ?? 0;
    const both = gaussianCopulaBoth(p, q, rho);
    return clamp01(p + q - both);
  }

  return monteCarloUnion(ps, sigma, 12_000);
}

function gaussianCopulaIntersection(ps: number[], sigma: number[][]): number {
  const n = ps.length;
  if (n === 0) return 0;
  if (n === 1) return ps[0]!;

  if (n === 2) {
    return gaussianCopulaBoth(ps[0]!, ps[1]!, sigma[0]![1] ?? 0);
  }

  return monteCarloIntersection(ps, sigma, 12_000);
}

/**
 * P(A∩B) under Gaussian copula.
 * ρ≈0 → product. Else Φ₂(Φ⁻¹(p), Φ⁻¹(q); ρ), clamped to Frechet bounds.
 */
function gaussianCopulaBoth(p: number, q: number, rho: number): number {
  const lower = Math.max(0, p + q - 1);
  const upper = Math.min(p, q);
  if (Math.abs(rho) < INDEPENDENT_RHO) {
    return clamp(p * q, lower, upper);
  }
  const z1 = invPhi(p);
  const z2 = invPhi(q);
  const both = bivariateNormCdf(z1, z2, clampRho(rho));
  return clamp(both, lower, upper);
}

function monteCarloUnion(ps: number[], sigma: number[][], samples: number): number {
  const L = cholesky(sigma);
  if (!L) {
    // Fallback: independence OR
    return 1 - ps.reduce((acc, p) => acc * (1 - p), 1);
  }
  const zs = ps.map((p) => invPhi(p));
  const n = ps.length;
  const rng = mulberry32(hashSeed(ps, sigma));
  let hits = 0;
  const z = Array(n).fill(0) as number[];
  for (let s = 0; s < samples; s++) {
    // correlated normals: z = L ε, ε ~ N(0,I)
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j <= i; j++) {
        sum += L[i]![j]! * gaussian(rng);
      }
      z[i] = sum;
    }
    let any = false;
    for (let i = 0; i < n; i++) {
      if (z[i]! <= zs[i]!) {
        any = true;
        break;
      }
    }
    if (any) hits += 1;
  }
  return hits / samples;
}

function monteCarloIntersection(ps: number[], sigma: number[][], samples: number): number {
  const L = cholesky(sigma);
  if (!L) {
    return ps.reduce((acc, p) => acc * p, 1);
  }
  const zs = ps.map((p) => invPhi(p));
  const n = ps.length;
  const rng = mulberry32(hashSeed(ps, sigma) ^ 0x9e3779b9);
  let hits = 0;
  const z = Array(n).fill(0) as number[];
  for (let s = 0; s < samples; s++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j <= i; j++) {
        sum += L[i]![j]! * gaussian(rng);
      }
      z[i] = sum;
    }
    let all = true;
    for (let i = 0; i < n; i++) {
      if (z[i]! > zs[i]!) {
        all = false;
        break;
      }
    }
    if (all) hits += 1;
  }
  return hits / samples;
}

/**
 * Haircut optimistic all-legs-win gain using positive average correlation only
 * (negative ρ diversifies — do not haircut further).
 * Net profit ≈ Σ net_i × (1 − max(ρ̄, 0)/2)
 */
export function correlatedMaxGain(nets: number[], avgRho: number): number {
  const raw = nets.reduce((a, b) => a + b, 0);
  const pos = Math.max(0, avgRho);
  return round2(raw * (1 - clamp01(pos) / 2));
}

// ——— Numerical helpers (Gaussian / linear algebra) ———

/** Standard normal CDF via erf. */
function phi(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/** Inverse standard normal CDF (Acklam’s approximation). */
function invPhi(p: number): number {
  const pp = clamp(p, 1e-10, 1 - 1e-10);
  // Coefficients from Peter J. Acklam
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614736e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];

  const plow = 0.02425;
  const phigh = 1 - plow;

  if (pp < plow) {
    const q = Math.sqrt(-2 * Math.log(pp));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (pp > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - pp));
    return -(
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  const q = pp - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/**
 * Bivariate standard normal CDF Φ₂(h,k;ρ).
 * Uses Genz-style single-integral approximation (Gauss–Legendre).
 */
function bivariateNormCdf(h: number, k: number, rho: number): number {
  if (Math.abs(rho) < INDEPENDENT_RHO) {
    return phi(h) * phi(k);
  }
  if (rho >= 0.999) return phi(Math.min(h, k));
  if (rho <= -0.999) {
    // Perfect negative dependence Frechet lower for Gaussian margins
    return Math.max(0, phi(h) + phi(k) - 1);
  }

  // Φ₂(h,k;ρ) = (1/2π) ∫₀^arcsin(ρ) exp(−(h²+k²−2hk sinθ)/(2 cos²θ)) dθ
  //            + Φ(h)Φ(k)   (Drezner / Owen style via arcsine integral)
  const asinRho = Math.asin(clampRho(rho));
  const nodes = [
    -0.9602898565, -0.7966664774, -0.5255324099, -0.1834346425,
    0.1834346425, 0.5255324099, 0.7966664774, 0.9602898565,
  ];
  const weights = [
    0.1012285363, 0.2223810345, 0.3137066459, 0.3626837834,
    0.3626837834, 0.3137066459, 0.2223810345, 0.1012285363,
  ];

  let integral = 0;
  for (let i = 0; i < nodes.length; i++) {
    const theta = (asinRho / 2) * (nodes[i]! + 1); // map [-1,1] → [0, asinρ]
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const cos2 = Math.max(1e-12, cosT * cosT);
    const expArg = -((h * h + k * k - 2 * h * k * sinT) / (2 * cos2));
    integral += weights[i]! * Math.exp(expArg);
  }
  integral *= asinRho / 2;

  return clamp01(phi(h) * phi(k) + integral / (2 * Math.PI));
}

function erf(x: number): number {
  // Abramowitz & Stegun 7.1.26
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

/** Cholesky L such that Σ = L Lᵀ. Returns null if not PD. */
function cholesky(sigma: number[][]): number[][] | null {
  const n = sigma.length;
  const L: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      for (let k = 0; k < j; k++) sum += L[i]![k]! * L[j]![k]!;
      if (i === j) {
        const diag = sigma[i]![i]! - sum;
        if (diag <= 1e-12) return null;
        L[i]![j] = Math.sqrt(diag);
      } else {
        const denom = L[j]![j]!;
        if (Math.abs(denom) < 1e-12) return null;
        L[i]![j] = (sigma[i]![j]! - sum) / denom;
      }
    }
  }
  return L;
}

/** Diagonal loading until Cholesky succeeds (pairwise priors can be inconsistent). */
function makePositiveDefinite(sigma: number[][]): number[][] {
  const n = sigma.length;
  const out = sigma.map((row) => [...row]);
  for (let attempt = 0; attempt < 12; attempt++) {
    if (cholesky(out)) return out;
    const eps = 1e-4 * (attempt + 1);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) out[i]![j] = 1;
        else out[i]![j] = clampRho((out[i]![j] ?? 0) * (1 - eps));
      }
    }
  }
  // Identity fallback
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  );
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box–Muller using rng in (0,1). */
function gaussian(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function hashSeed(ps: number[], sigma: number[][]): number {
  let h = 2166136261;
  for (const p of ps) {
    h ^= Math.round(p * 1e6);
    h = Math.imul(h, 16777619);
  }
  for (let i = 0; i < sigma.length; i++) {
    for (let j = i; j < sigma.length; j++) {
      h ^= Math.round((sigma[i]![j] ?? 0) * 1e4);
      h = Math.imul(h, 16777619);
    }
  }
  return h >>> 0;
}

function clampProb(n: number): number {
  // Keep away from 0/1 so Φ⁻¹ is finite
  return clamp(n, 1e-6, 1 - 1e-6);
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function clampRho(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(-1, n));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
