#!/usr/bin/env python3
"""
Estimate pairwise correlations among Shield hedge risk kinds from FRED proxies.

Stress series (positive = risk "hits" / hedge direction):
  interest   Δ 2y Treasury (DGS2)              — rates up
  inflation  Δ YoY core-less headline CPI     — CPIAUCSL YoY change
  energy     WTI monthly return (DCOILWTICO)   — oil up
  forex      Broad USD monthly return         — DTWEXBGS up
  recession  Δ unemployment (UNRATE)          — jobless up
  food       Food CPI MoM (CPIUFDSL)          — food prices up
  tariffs    Import price MoM (IR)            — import costs up
  weather    left near 0 (no clean national stress proxy in FRED CSV)

Usage:
  python3 scripts/estimate_risk_correlations.py
  python3 scripts/estimate_risk_correlations.py --years 10 --out scripts/pair_rho.generated.ts
"""

from __future__ import annotations

import argparse
import csv
import io
import math
import statistics
import urllib.request
from datetime import date, datetime
from typing import Callable

FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={id}"

# Risk → (FRED id, transform name)
PROXIES: dict[str, tuple[str, str]] = {
    "interest": ("DGS2", "diff"),  # rate level change
    "inflation": ("CPIAUCSL", "pct"),  # CPI MoM — comparable to food
    "energy": ("DCOILWTICO", "pct"),
    "forex": ("DTWEXBGS", "pct"),
    "recession": ("UNRATE", "diff"),
    "food": ("CPIUFDSL", "pct"),
    "tariffs": ("IR", "pct"),  # import price index — trade-cost proxy
    # weather: no reliable open FRED CSV stress series → fixed near-0 below
}

WEATHER_FIXED: dict[str, float] = {
    "interest|weather": 0.0,
    "energy|weather": 0.15,  # mild: heat/cold ↔ power/gas demand
    "forex|weather": 0.0,
    "recession|weather": 0.0,
    "inflation|weather": 0.1,
    "food|weather": 0.25,  # crops / transport (kept soft without series)
    "tariffs|weather": 0.0,
}

KINDS = [
    "interest",
    "energy",
    "forex",
    "recession",
    "inflation",
    "tariffs",
    "weather",
    "food",
]


def fetch_fred(series_id: str) -> list[tuple[date, float]]:
    url = FRED_CSV.format(id=series_id)
    # Prefer curl — macOS Python often lacks system CA certs for urllib.
    try:
        import subprocess

        proc = subprocess.run(
            ["curl", "-fsSL", url],
            check=True,
            capture_output=True,
            text=True,
            timeout=60,
        )
        text = proc.stdout
    except Exception:
        req = urllib.request.Request(url, headers={"User-Agent": "ShieldCorr/1.0"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            text = resp.read().decode("utf-8", errors="replace")
    if text.lstrip().startswith("<"):
        raise RuntimeError(f"FRED returned HTML for {series_id}")
    rows: list[tuple[date, float]] = []
    reader = csv.DictReader(io.StringIO(text))
    value_key = None
    for row in reader:
        if value_key is None:
            value_key = next(k for k in row.keys() if k != "observation_date")
        raw = (row.get(value_key) or "").strip()
        if not raw or raw == ".":
            continue
        try:
            d = datetime.strptime(row["observation_date"], "%Y-%m-%d").date()
            rows.append((d, float(raw)))
        except ValueError:
            continue
    return rows


def to_month_end(series: list[tuple[date, float]]) -> dict[date, float]:
    """Last observation in each calendar month → key = first of that month."""
    buckets: dict[tuple[int, int], tuple[date, float]] = {}
    for d, v in series:
        key = (d.year, d.month)
        prev = buckets.get(key)
        if prev is None or d >= prev[0]:
            buckets[key] = (d, v)
    return {date(y, m, 1): v for (y, m), (_, v) in sorted(buckets.items())}


Transform = Callable[[dict[date, float]], dict[date, float]]


def transform_pct(levels: dict[date, float]) -> dict[date, float]:
    keys = sorted(levels)
    out: dict[date, float] = {}
    for i in range(1, len(keys)):
        a, b = keys[i - 1], keys[i]
        if levels[a] == 0:
            continue
        out[b] = (levels[b] - levels[a]) / abs(levels[a])
    return out


def transform_diff(levels: dict[date, float]) -> dict[date, float]:
    keys = sorted(levels)
    out: dict[date, float] = {}
    for i in range(1, len(keys)):
        a, b = keys[i - 1], keys[i]
        out[b] = levels[b] - levels[a]
    return out


def transform_yoy_diff(levels: dict[date, float]) -> dict[date, float]:
    """First difference of YoY % change (acceleration of inflation)."""
    keys = sorted(levels)
    yoy: dict[date, float] = {}
    by_ym = {(d.year, d.month): (d, levels[d]) for d in keys}
    for d in keys:
        prev = by_ym.get((d.year - 1, d.month))
        if not prev or prev[1] == 0:
            continue
        yoy[d] = (levels[d] - prev[1]) / abs(prev[1])
    return transform_diff(yoy)


TRANSFORMS: dict[str, Transform] = {
    "pct": transform_pct,
    "diff": transform_diff,
    "yoy_diff": transform_yoy_diff,
}


def pearson(xs: list[float], ys: list[float]) -> float:
    n = len(xs)
    if n < 24:
        return float("nan")
    mx = statistics.fmean(xs)
    my = statistics.fmean(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    denx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    deny = math.sqrt(sum((y - my) ** 2 for y in ys))
    if denx == 0 or deny == 0:
        return float("nan")
    return num / (denx * deny)


def cohit_rho(xs: list[float], ys: list[float], q: float = 0.80) -> float:
    """Bernoulli correlation from joint top-quintile 'stress' hits."""
    n = len(xs)
    if n < 36:
        return float("nan")
    tx = sorted(xs)[int(q * (n - 1))]
    ty = sorted(ys)[int(q * (n - 1))]
    ax = [1.0 if x >= tx else 0.0 for x in xs]
    ay = [1.0 if y >= ty else 0.0 for y in ys]
    px = statistics.fmean(ax)
    py = statistics.fmean(ay)
    pxy = statistics.fmean(a * b for a, b in zip(ax, ay))
    denom = math.sqrt(max(px * (1 - px) * py * (1 - py), 1e-12))
    return (pxy - px * py) / denom


def pair_key(a: str, b: str) -> str:
    return f"{a}|{b}" if a < b else f"{b}|{a}"


def clamp_rho(r: float, lo: float = -0.85, hi: float = 0.85) -> float:
    if math.isnan(r):
        return 0.0
    return max(lo, min(hi, r))


def round_rho(r: float) -> float:
    return round(clamp_rho(r), 2)


def build_stress_series(years: int) -> dict[str, dict[date, float]]:
    cutoff = date.today().replace(year=date.today().year - years)
    out: dict[str, dict[date, float]] = {}
    for kind, (series_id, transform_name) in PROXIES.items():
        print(f"fetch {kind:10s} ← {series_id} ({transform_name})")
        levels = to_month_end(fetch_fred(series_id))
        stress = TRANSFORMS[transform_name](levels)
        out[kind] = {d: v for d, v in stress.items() if d >= cutoff}
        print(f"  months={len(out[kind])}")
    return out


def aligned_pairs(
    a: dict[date, float], b: dict[date, float]
) -> tuple[list[float], list[float]]:
    keys = sorted(set(a) & set(b))
    return [a[k] for k in keys], [b[k] for k in keys]


def estimate_matrix(
    stress: dict[str, dict[date, float]],
) -> tuple[dict[str, float], dict[str, dict]]:
    rhos: dict[str, float] = {}
    meta: dict[str, dict] = {}
    kinds = [k for k in KINDS if k != "weather"]
    for i, a in enumerate(kinds):
        for b in kinds[i + 1 :]:
            xs, ys = aligned_pairs(stress[a], stress[b])
            r_p = pearson(xs, ys)
            r_c = cohit_rho(xs, ys)
            # Blend: prefer Pearson; pull slightly toward co-hit when available
            if math.isnan(r_p) and math.isnan(r_c):
                blended = 0.0
            elif math.isnan(r_c):
                blended = r_p
            elif math.isnan(r_p):
                blended = r_c
            else:
                blended = 0.7 * r_p + 0.3 * r_c
            key = pair_key(a, b)
            rhos[key] = round_rho(blended)
            meta[key] = {
                "n": len(xs),
                "pearson": None if math.isnan(r_p) else round(r_p, 3),
                "cohit": None if math.isnan(r_c) else round(r_c, 3),
                "used": rhos[key],
            }
    rhos.update({k: round_rho(v) for k, v in WEATHER_FIXED.items()})
    for k, v in WEATHER_FIXED.items():
        meta[k] = {"n": 0, "pearson": None, "cohit": None, "used": v, "note": "fixed"}
    return rhos, meta


def emit_typescript(rhos: dict[str, float], meta: dict[str, dict], years: int) -> str:
    today = date.today().isoformat()
    lines = [
        "/**",
        f" * PAIR_RHO estimated {today} from FRED proxies (~{years}y monthly).",
        " * Generated by scripts/estimate_risk_correlations.py — do not hand-edit blindly.",
        " * Blend = 0.7·Pearson + 0.3·co-hit (top-quintile stress). Clamped to ±0.85.",
        " */",
        "const PAIR_RHO: Record<string, number> = {",
    ]

    groups = [
        ("Rates", ["interest"]),
        ("Energy", ["energy"]),
        ("Forex", ["forex"]),
        ("Recession", ["recession"]),
        ("Inflation", ["inflation"]),
        ("Tariffs / food / weather", ["tariffs", "food", "weather"]),
    ]
    emitted: set[str] = set()

    def comment_for(key: str) -> str:
        m = meta.get(key, {})
        if m.get("note") == "fixed":
            return "fixed (no clean FRED weather stress series)"
        parts = [f"n={m.get('n')}"]
        if m.get("pearson") is not None:
            parts.append(f"ρ={m['pearson']}")
        if m.get("cohit") is not None:
            parts.append(f"cohit={m['cohit']}")
        return ", ".join(parts)

    # Stable order matching kinds pairs
    ordered_keys: list[str] = []
    for i, a in enumerate(KINDS):
        for b in KINDS[i + 1 :]:
            ordered_keys.append(pair_key(a, b))

    current_header = None
    for key in ordered_keys:
        if key not in rhos:
            continue
        a, b = key.split("|")
        header = None
        if a == "interest" or b == "interest":
            header = "Rates"
        elif a == "energy" or b == "energy":
            header = "Energy"
        elif a == "forex" or b == "forex":
            header = "Forex"
        elif a == "recession" or b == "recession":
            header = "Recession"
        elif a == "inflation" or b == "inflation":
            header = "Inflation"
        else:
            header = "Food / tariffs / weather"
        if header != current_header:
            lines.append(f"  // —— {header} ——")
            current_header = header
        rho = rhos[key]
        lines.append(f'  "{key}": {rho}, // {comment_for(key)}')
        emitted.add(key)

    lines.append("};")
    lines.append("")
    return "\n".join(lines)


def print_matrix(rhos: dict[str, float]) -> None:
    print("\nCorrelation matrix (used values):")
    header = f"{'':10s}" + "".join(f"{k[:7]:>8s}" for k in KINDS)
    print(header)
    for a in KINDS:
        row = f"{a:10s}"
        for b in KINDS:
            if a == b:
                row += f"{'1.00':>8s}"
            else:
                row += f"{rhos[pair_key(a, b)]:>8.2f}"
        print(row)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--years", type=int, default=10)
    parser.add_argument(
        "--out",
        type=str,
        default="scripts/pair_rho.generated.ts",
        help="Write TS snippet here",
    )
    args = parser.parse_args()

    stress = build_stress_series(args.years)
    rhos, meta = estimate_matrix(stress)
    print_matrix(rhos)
    print("\nPair detail:")
    for key in sorted(meta):
        print(f"  {key:24s} {meta[key]}")

    ts = emit_typescript(rhos, meta, args.years)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(ts)
    print(f"\nWrote {args.out}")


if __name__ == "__main__":
    main()
