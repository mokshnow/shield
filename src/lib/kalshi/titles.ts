/** Strip Kalshi markdown emphasis and normalize whitespace. */
export function cleanKalshiText(text: string): string {
  return text
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Prefer the Kalshi event/header title (e.g. "Highest temperature in NYC today?")
 * over the long contract title ("Will the high temp in NYC be <82°...").
 * Append strike subtitles when needed (e.g. monthly rain "Above 5 inches").
 */
export function kalshiDisplayTitle(input: {
  marketTitle?: string;
  eventTitle?: string;
  seriesTitle?: string;
  yesSubTitle?: string;
}): string {
  const event = cleanKalshiText(input.eventTitle || "");
  const series = cleanKalshiText(input.seriesTitle || "");
  const market = cleanKalshiText(input.marketTitle || "");
  const yes = cleanKalshiText(input.yesSubTitle || "").replace(/\blow_inches\b/gi, "inches");

  const candidate =
    (event && !/^will the\b/i.test(event) ? event : "") ||
    (series && !/^will the\b/i.test(series) ? series : "") ||
    market ||
    event ||
    series;

  let title = formatTodayInTitle(candidate);

  // Bucket markets share one event title — keep the strike visible
  if (
    yes &&
    /above|below|between|over|under|inches|°|bps|to\s+\d|hike|cut|maintain/i.test(yes) &&
    !title.toLowerCase().includes(yes.toLowerCase())
  ) {
    title = `${title.replace(/\?$/, "")} — ${yes}`;
  }

  return shortenDisplayTitle(title, yes);
}

/** Public helper for UI / ranking — shortens already-cached long titles. */
export function shortenDisplayTitle(title: string, yesSubTitle?: string): string {
  let t = cleanKalshiText(title);
  if (!t) return t;

  const yes = cleanKalshiText(yesSubTitle || "").replace(/\blow_inches\b/gi, "inches");

  // Fed funds level after a meeting
  // "Will the upper bound of the federal funds rate be above 3.75% following the Fed's Sep 16, 2026 meeting?"
  let m = t.match(
    /(?:will the )?upper bound of the federal funds rate be (above|below)\s*([\d.]+%?)(?:\s+following the fed'?s?\s+([A-Za-z]{3,9})\s+\d{1,2},?\s*\d{0,4}\s+meeting)?/i,
  );
  if (m) {
    const dir = m[1]!.toLowerCase();
    const pct = m[2]!.includes("%") ? m[2]! : `${m[2]}%`;
    const mon = m[3] ? shortMonth(m[3]) : "";
    return mon ? `Fed funds ${dir} ${pct} (${mon})` : `Fed funds ${dir} ${pct}`;
  }

  // Recession year
  m = t.match(/(?:will there be a )?recession in (20\d{2})\??/i);
  if (m) {
    return `Recession in ${m[1]}`;
  }

  // Unemployment above X%
  m = t.match(
    /(?:will the )?unemployment rate(?:\s*\(u-?3\))?\s+be (above|below)\s*([\d.]+%?)(?:\s+in\s+([A-Za-z]{3,9}))?/i,
  );
  if (m) {
    const dir = m[1]!.toLowerCase();
    const pct = m[2]!.includes("%") ? m[2]! : `${m[2]}%`;
    const mon = m[3] ? shortMonth(m[3]) : "";
    return mon ? `Unemployment ${dir} ${pct} (${mon})` : `Unemployment ${dir} ${pct}`;
  }

  // Maintain / 0bps first (before generic hike/cut matcher)
  m = t.match(
    /(?:will the )?federal reserve (?:hike|cut)s?\s+rates?\s+by\s+0\s*bps\s+at their\s+([A-Za-z]+)\s+(\d{4})\s+meeting/i,
  );
  if (m) {
    return `Fed holds rates (${shortMonth(m[1]!)})`;
  }

  // Fed hike / cut at a meeting (drop duplicated " — Hike 25bps")
  m = t.match(
    /(?:will the )?federal reserve (hike|cut)s?\s+rates?\s+by\s+(>? ?[1-9]\d*\s*bps)\s+at their\s+([A-Za-z]+)\s+(\d{4})\s+meeting/i,
  );
  if (m) {
    const action = m[1]!.toLowerCase() === "hike" ? "hike" : "cut";
    const bps = m[2]!.replace(/\s+/g, "");
    const mon = shortMonth(m[3]!);
    return `Fed ${action} ${bps} (${mon})`;
  }

  // Already-short "Fed hike 25bps (Sep)"
  m = t.match(/^fed\s+(hike|cut)\s+(>? ?\d+\s*bps)(?:\s*\(([A-Za-z]{3})\))?$/i);
  if (m) {
    const action = m[1]!.toLowerCase();
    const bps = m[2]!.replace(/\s+/g, "");
    return m[3] ? `Fed ${action} ${bps} (${m[3]})` : `Fed ${action} ${bps}`;
  }

  // Generic "Fed decision…" already short — keep, maybe attach yes
  if (/^fed (decision|meeting|funds)\b/i.test(t) && yes && !t.toLowerCase().includes(yes.toLowerCase())) {
    return `${t.replace(/\?$/, "")} — ${yes}`;
  }

  // Rain: "Rain in NYC in Aug 2026 — Above 5 inches" → "NYC rain above 5" (Aug)"
  m = t.match(/^rain in ([A-Za-z .]+?) in ([A-Za-z]{3,9})\s*(\d{4})?(?:\s*[—\-]\s*(.+))?$/i);
  if (m) {
    const place = m[1]!.trim();
    const mon = shortMonth(m[2]!);
    const strike = cleanStrike(m[4] || yes);
    return strike ? `${place} rain ${strike} (${mon})` : `${place} rain (${mon})`;
  }

  // Temp: "Will the high temp in NYC be <80° on Aug 2, 2026?" / "Highest temperature in NYC today?"
  m = t.match(/(?:will the )?(high|low|highest|lowest)\s+temp(?:erature)?\s+in\s+([A-Za-z .]+?)\s+be\s+([<>]?\s*[\d.]+°?(?:\s*to\s*[\d.]+°?)?)/i);
  if (m) {
    const kind = /low/i.test(m[1]!) ? "Low" : "High";
    return `${kind} temp in ${m[2]!.trim()} ${m[3]!.replace(/\s+/g, "")}`;
  }

  // FX: "Will the EUR/USD open price be above 1.16599 at Aug 3, 2026 at 10:00 AM EDT?"
  m = t.match(
    /(?:will the )?((?:eur|gbp|aud)\/usd|usd\/(?:jpy|cny|mxn)|euro\/?usd|usd\/?(?:yen|rmb|peso))\s+(?:open |close |spot )?price be (above|below)\s*([\d.]+)/i,
  );
  if (m) {
    const pair = m[1]!.toUpperCase().replace("EURO/USD", "EUR/USD").replace("USD/YEN", "USD/JPY");
    return `${pair} ${m[2]!.toLowerCase()} ${m[3]}`;
  }

  // Oil / commodities: Brent / WTI / gold / copper / gas
  m = t.match(
    /(?:will (?:the|average)\s+)?\*?(brent(?: crude oil)?|wti(?: crude(?: oil)?)?(?: front-month settle oil)?|gold|silver|copper|coffee|corn|natural gas|diesel|gas prices?)\*?\s+(?:close |settlement |settle |spot |front-month settle oil )?price(?:s)? be (above|below|>|<)\s*\$?([\d.]+)/i,
  );
  if (m) {
    let name = m[1]!.toLowerCase().replace(/\*/g, "");
    if (name.startsWith("brent")) name = "Brent";
    else if (name.startsWith("wti")) name = "WTI";
    else if (name.startsWith("gas")) name = "US gas";
    else name = name.charAt(0).toUpperCase() + name.slice(1);
    const dir = m[2]!.startsWith(">") || m[2]!.toLowerCase() === "above" ? "above" : "below";
    const level = `$${m[3]}`;
    return `${name} ${dir} ${level}`;
  }

  // "Will average gas prices be above $4.100 — above 4.100"
  m = t.match(/average\s+\*?gas prices\*?\s+be\s+(above|below)\s*\$?([\d.]+)/i);
  if (m) {
    return `US gas ${m[1]!.toLowerCase()} $${m[2]}`;
  }

  // Already-shortened forms like "Brent above $104.99" / "USD/JPY below 157.250"
  m = t.match(/^((?:eur|gbp|aud)\/usd|usd\/(?:jpy|cny)|brent|wti|gold|silver|copper|us gas)\s+(above|below)\s*\$?([\d.]+)/i);
  if (m) {
    const name = m[1]!.includes("/") ? m[1]!.toUpperCase() : m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1);
    const level = /eur|usd|jpy|gbp|aud/i.test(name) ? m[3]! : `$${m[3]}`;
    return `${name} ${m[2]!.toLowerCase()} ${level}`;
  }

  // Drop leading "Will the/a/there"
  t = t.replace(/^will (there be|the|a|an)\s+/i, "");
  t = t.replace(/\?$/g, "");

  // Remove redundant em-dash duplicate of yes subtitle
  if (yes) {
    const dup = new RegExp(`\\s*[—\\-]\\s*${escapeRegExp(yes)}$`, "i");
    t = t.replace(dup, "");
    // If title still doesn't include strike and yes is informative, append short form
    if (/above|below|hike|cut|inches|bps|%/i.test(yes) && !t.toLowerCase().includes(yes.toLowerCase().slice(0, 8))) {
      t = `${t} — ${cleanStrike(yes)}`;
    }
  }

  // Soft length cap: keep start + strike if present
  if (t.length > 64) {
    const dash = t.indexOf(" — ");
    if (dash > 0 && dash < 50) {
      t = `${t.slice(0, dash)} — ${t.slice(dash + 3)}`;
      if (t.length > 72) t = `${t.slice(0, 69)}…`;
    } else {
      t = `${t.slice(0, 61)}…`;
    }
  }

  // Light polish: don't force "?" on every shortened label
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function shortMonth(raw: string): string {
  const key = raw.slice(0, 3).toLowerCase();
  const map: Record<string, string> = {
    jan: "Jan",
    feb: "Feb",
    mar: "Mar",
    apr: "Apr",
    may: "May",
    jun: "Jun",
    jul: "Jul",
    aug: "Aug",
    sep: "Sep",
    oct: "Oct",
    nov: "Nov",
    dec: "Dec",
  };
  return map[key] || raw.slice(0, 3);
}

function cleanStrike(strike: string): string {
  return cleanKalshiText(strike)
    .replace(/\blow_inches\b/gi, "inches")
    .replace(/^above\s+/i, "above ")
    .replace(/^below\s+/i, "below ");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatTodayInTitle(title: string): string {
  if (!title) return title;

  // "Highest temperature in NYC on Aug 1, 2026?" → "Highest temperature in NYC today?" when date is today
  const dated = title.match(/^(.*?)\s+on\s+([A-Za-z]{3,9}\s+\d{1,2},\s+\d{4})\??$/i);
  if (dated) {
    const parsed = Date.parse(dated[2]!);
    if (Number.isFinite(parsed)) {
      const d = new Date(parsed);
      const now = new Date();
      if (
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate()
      ) {
        return `${dated[1]} today?`;
      }
    }
    return title.endsWith("?") ? title : `${title}?`;
  }

  // Series-style title without a day: "Highest temperature in NYC"
  if (/^(highest|lowest)\s+temperature\b/i.test(title) && !/\btoday\b|\bon\b/i.test(title)) {
    return `${title.replace(/\?$/, "")} today?`;
  }

  return title;
}
