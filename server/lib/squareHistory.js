/**
 * Shared history helpers for the Square syncs.
 *
 * Why this exists: every time-based Square sync used to begin its first run at
 * `Date.now() - 2 years`. Nothing chose two years -- it was just a default, and
 * it silently truncated our history to wherever the initial run happened to
 * land. Orders began at 2024-03-20 and payments at 2024-05-26 for no better
 * reason, hiding ~17,000 orders and about $1.16M of sales that Square had held
 * all along. Backfilling fixed this account; this fixes the next one.
 *
 * The naive repair -- start at the beginning of time -- swaps one bug for
 * another, because the syncs accumulate every record in memory before writing.
 * An unbounded initial pull on this account would now hold ~42k orders at once
 * on a shared host. So an initial sync walks a year at a time instead, reusing
 * the same date-window path a backfill uses: full history, bounded memory.
 */

/**
 * The year the Square account actually starts, from the oldest location.
 *
 * Locations are the earliest thing that exists on an account -- there is no
 * order, payment or shift before the location that recorded it -- so the oldest
 * location's created_at is the true floor. Falling back to a fixed number of
 * years would reintroduce exactly the bug this file exists to kill, so a
 * failure here is loud rather than quietly shortening history.
 */
export async function accountStartYear(token, base) {
  const res = await fetch(`${base}/v2/locations`, {
    headers: { 'Authorization': `Bearer ${token}`, 'Square-Version': '2025-05-21' },
  });
  if (!res.ok) throw new Error(`Square locations ${res.status}: ${await res.text()}`);
  const data = await res.json();

  // Every location, not just ACTIVE ones: a location closed years ago still
  // took the orders we want, and skipping it would clip the start date.
  const created = (data.locations || [])
    .map((l) => l.created_at)
    .filter(Boolean)
    .sort();
  if (!created.length) throw new Error('Square returned no locations; cannot determine account start');

  const year = new Date(created[0]).getUTCFullYear();
  const now  = new Date().getUTCFullYear();
  // A sanity floor. Square did not exist before 2009, so anything earlier is a
  // bad timestamp rather than real history, and we should not walk decades of
  // empty years because of one.
  return Math.min(Math.max(year, 2009), now);
}

/**
 * Run `fn` once per calendar year from `startYear` to now, summing the counts
 * each call returns.
 *
 * Years with no data cost one cheap empty request, which is well worth not
 * having to know in advance which years a seller was trading.
 */
export async function walkYears(startYear, fn) {
  const thisYear = new Date().getUTCFullYear();
  let totals = {};
  for (let year = startYear; year <= thisYear; year++) {
    const result = await fn({
      startAt: `${year}-01-01T00:00:00Z`,
      endAt:   `${year + 1}-01-01T00:00:00Z`,
    });
    totals = mergeCounts(totals, result);
  }
  return totals;
}

/** Add up the numeric fields of two sync results ({ ordersUpserted: n, ... }). */
export function mergeCounts(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    if (typeof v === 'number') out[k] = (out[k] || 0) + v;
  }
  return out;
}
