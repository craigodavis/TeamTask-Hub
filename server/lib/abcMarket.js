/**
 * Other wineries' public Idaho ABC reports -> abc_market_reports.
 *
 * The ISP publishes every licensee's monthly beer/wine report at
 * https://apps.isp.idaho.gov/AbcReporting/report/bw/search -- no sign-in. This
 * searches by license, opens each monthly report, keeps the WINE column, and
 * upserts one row per organization per month (an amended month overwrites).
 *
 * Used by scripts/import-abc-market.mjs (by hand, any range) and by
 * startAbcMarketScheduler below (automatic, recent months only).
 */
import { query } from '../db.js';

export const DEFAULT_COMPANY_ID = process.env.ABC_MARKET_COMPANY_ID || '8d2df498-b5c0-4f73-94cd-323956036113';
const BASE = 'https://apps.isp.idaho.gov/AbcReporting';

// Huston, Parma Ridge Winery, Koenig, Scoria, Famici, Fujishin Estate,
// Dunning Estates, Hells Canyon, Williamson, Ste Chapelle,
// Sawtooth Winery, Veer, Vale/Hat Ranch, Telaya, Split Rail,
// and Kindred itself (files as Davis Family Winery).
export const DEFAULT_LICENSES = [10882, 18703, 7672, 20554, 33418, 34246, 37466, 28734, 1298, 11437, 1204,
  31431, 13149, 12277, 14991, 26043];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Report line label -> column. Labels are matched against the whole cell: "Production"
// also occurs inside "Purchases/In-State Production Transfer" and a column header.
const LINES = [
  ['Beginning Inventory', 'beginning_inventory'],
  ['Purchases/In-State Production Transfer', 'purchases'],
  ['Production', 'production'],
  ['Spoilage/Loss ~OR~ Samples/Tastings', 'spoilage_samples'],
  ['Sales/Transfers to In-State Wholesalers', 'sales_instate_wholesale'],
  ['Sales/Transfers to Out-of-State Wholesalers', 'sales_outofstate_wholesale'],
  ['Sales/Transfers to Idaho Retailers', 'sales_retail'],
  ['Sales to Consumers', 'sales_consumers'],
  ['Returned Product', 'returned_product'],
  ['Ending Inventory', 'ending_inventory'],
];

// Older reports (2016 on) differ: a shorter purchases label, and some have no
// returned-product line at all, which means none was reported.
const OLD_LABELS = { 'Purchases/In-State Production Transfer': 'Purchases' };
const OPTIONAL_LINES = new Set(['Returned Product']);

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
const toText = (html) => decode(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (r.ok) return await r.text();
    } catch { /* retry */ }
    await sleep(2000);
  }
  throw new Error(`Could not fetch ${url}`);
}

/**
 * Every report filed under one license: [{ reportId, month: 'YYYY-MM-01', submittedOn }].
 * Results come newest first, so paging stops once a page is entirely older
 * than `sinceMonth` ('YYYY-MM-01') -- a three-month refresh reads one page.
 */
async function listReports(licenseId, sinceMonth = null) {
  const seen = new Map();
  for (let page = 0; page < 100; page++) {
    const html = await get(`${BASE}/report/bw/search?name=&licenseId=${licenseId}&reportYear=&page=${page}`);
    const rows = [...html.matchAll(
      /data-row-click="\/AbcReporting\/bwReport\/(\d+)">\s*<td>[\s\S]*?<\/td>\s*<td>([A-Za-z]+) (\d{4})<\/td>\s*<td>[\s\S]*?<\/td>\s*<td>(\d\d)\/(\d\d)\/(\d{4})<\/td>/g)];
    const fresh = rows.filter((m) => !seen.has(m[1]));
    if (!fresh.length) break;
    let anyRecent = false;
    for (const m of fresh) {
      const mo = MONTHS.indexOf(m[2]) + 1;
      const month = `${m[3]}-${String(mo).padStart(2, '0')}-01`;
      if (!sinceMonth || month >= sinceMonth) anyRecent = true;
      seen.set(m[1], { reportId: m[1], month, submittedOn: `${m[6]}-${m[4]}-${m[5]}` });
    }
    if (!anyRecent) break;
  }
  return [...seen.values()].filter((r) => !sinceMonth || r.month >= sinceMonth);
}

/** Parse one report page. Returns null when it has no wine column. */
export function parseReport(html) {
  const t = toText(html);
  const start = t.indexOf('Report for:');
  const head = t.slice(start, t.indexOf('Beginning Inventory', start));
  // "Report for: 8371 Free Dog Wines 15593 ... 34246 Fujishin Estate Winery ..." --
  // the organization is the report's own name; licenses are every id listed.
  const forText = head.slice('Report for:'.length).trim();
  const licenseIds = [...forText.matchAll(/(?:^|\bID \d{5}(?:-\d{4})?\s+)(\d{3,6}) /g)].map((m) => Number(m[1]));

  // Each line is one table row: label cell, then one cell per column.
  const table = html.match(/<table id='cli-[\s\S]*?<\/table>/)?.[0] || '';
  const rows = new Map([...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, tr]) => {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => toText(c[1]).trim());
    return [cells[0], cells.slice(1)];
  }));

  // The heading row names the columns; a report shows only those the licensee holds.
  const cols = [...rows.values()][0] || [];
  const wineAt = cols.indexOf('Wine Gallons');
  if (wineAt < 0) return null;

  const out = { licenseIds };
  for (const [label, col] of LINES) {
    const cells = rows.get(label) || rows.get(OLD_LABELS[label]);
    if (!cells && OPTIONAL_LINES.has(label)) { out[col] = 0; continue; }
    const num = cells?.length === cols.length && cells[wineAt].match(/-?[\d,]*\.?\d+/);
    // A line we cannot read is an error, never a zero.
    if (!num) throw new Error(`Could not read "${label}" on the report`);
    out[col] = Number(num[0].replace(/,/g, ''));
    // Normally added back ("+ 6.34"); a few old reports deduct it ("- ( 6.34 )").
    if (col === 'returned_product' && /^-\s*\(/.test(cells[wineAt])) out[col] = -out[col];
  }
  return out;
}

async function organizationFor(licenseId) {
  const html = await get(`${BASE}/report/bw/search?name=&licenseId=${licenseId}&reportYear=&page=0`);
  const m = html.match(/data-row-click="[^"]+">\s*<td>([^<]+)<\/td>/);
  return m ? decode(m[1]).trim() : null;
}

/**
 * Which licenses this company tracks: one per organization already in the
 * table, plus the defaults. Adding a winery by hand once is therefore enough
 * for the scheduler to keep it current.
 */
export async function trackedLicenses(companyId) {
  const r = await query(
    `SELECT DISTINCT ON (organization) license_ids[1] AS lic
       FROM abc_market_reports WHERE company_id = $1
      ORDER BY organization, period_month DESC`, [companyId]);
  const byOrg = r.rows.map((x) => Number(x.lic));
  // A default whose organization is already present (Fujishin is stored under
  // 8371 but listed by 34246) would fetch the same reports twice; harmless, but
  // skip ids already covered by a stored row's license list.
  const covered = new Set((await query(
    `SELECT DISTINCT unnest(license_ids) AS lic FROM abc_market_reports WHERE company_id = $1`,
    [companyId])).rows.map((x) => Number(x.lic)));
  return [...new Set([...byOrg, ...DEFAULT_LICENSES.filter((l) => !covered.has(l))])];
}

/**
 * Load reports for `licenses` from `sinceMonth` ('YYYY-MM-01') on.
 * Returns [{ license, organization, loaded, skipped, error? }].
 */
export async function importAbcMarket({ companyId = DEFAULT_COMPANY_ID, licenses, sinceMonth, log = () => {} }) {
  const results = [];
  for (const lic of licenses) {
    try {
      const organization = await organizationFor(lic);
      if (!organization) { results.push({ license: lic, organization: null, loaded: 0, skipped: 0 }); log(`  ${lic}: no reports found`); continue; }
      const reports = await listReports(lic, sinceMonth);
      let n = 0, skipped = 0;
      for (const r of reports) {
        const parsed = parseReport(await get(`${BASE}/bwReport/${r.reportId}`));
        if (!parsed) { skipped++; continue; }
        const licenseIds = (parsed.licenseIds.length ? parsed.licenseIds : [lic]).sort((a, b) => a - b);
        const cols = LINES.map(([, c]) => c);
        await query(
          `INSERT INTO abc_market_reports
             (company_id, organization, license_ids, period_month, isp_report_id, submitted_on,
              ${cols.join(', ')}, fetched_at)
           VALUES ($1, $2, $3, $4, $5, $6, ${cols.map((_, i) => `$${i + 7}`).join(', ')}, NOW())
           ON CONFLICT (company_id, organization, period_month) DO UPDATE SET
             license_ids = EXCLUDED.license_ids, isp_report_id = EXCLUDED.isp_report_id,
             submitted_on = EXCLUDED.submitted_on,
             ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, fetched_at = NOW()`,
          [companyId, organization, licenseIds, r.month, r.reportId, r.submittedOn,
            ...cols.map((c) => parsed[c])]
        );
        n++;
      }
      results.push({ license: lic, organization, loaded: n, skipped });
      log(`  ${organization} (lic ${lic}): ${n} months loaded${skipped ? `, ${skipped} without a wine column skipped` : ''}`);
    } catch (err) {
      // One winery's bad page must not stop the rest.
      results.push({ license: lic, organization: null, loaded: 0, skipped: 0, error: err.message });
      log(`  ${lic}: failed - ${err.message}`);
    }
  }
  return results;
}

/** First day of the month `back` months before now, as 'YYYY-MM-01'. */
export function monthsAgo(back, now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * The automatic refresh.
 *
 * Checks daily; does work only when this company's data was last fetched more
 * than REFRESH_DAYS ago, so it is weekly in practice and survives restarts
 * (the clock is fetched_at in the table, not a timer in this process).
 * Re-reads the last LOOKBACK_MONTHS months: reports are due mid-month and
 * some come in late or amended, so a single month would miss them.
 */
const REFRESH_DAYS = 7;
const LOOKBACK_MONTHS = 3;

export async function runAbcMarketRefresh({ companyId = DEFAULT_COMPANY_ID, force = false } = {}) {
  if (!force) {
    const r = await query(
      `SELECT MAX(fetched_at) AS last FROM abc_market_reports WHERE company_id = $1`, [companyId]);
    const last = r.rows[0]?.last;
    if (last && Date.now() - new Date(last).getTime() < REFRESH_DAYS * 86400000) {
      return { ok: true, action: 'fresh', last };
    }
  }
  const licenses = await trackedLicenses(companyId);
  const sinceMonth = monthsAgo(LOOKBACK_MONTHS);
  const results = await importAbcMarket({ companyId, licenses, sinceMonth });
  const failed = results.filter((x) => x.error);
  const loaded = results.reduce((a, x) => a + x.loaded, 0);
  // Touch fetched_at even when nothing was re-read, so a quiet week (or the
  // ISP site being down for one winery) does not re-trigger every day.
  if (!loaded) await query(`UPDATE abc_market_reports SET fetched_at = NOW() WHERE company_id = $1 AND period_month >= $2`, [companyId, sinceMonth]);
  return { ok: failed.length === 0, action: 'refreshed', sinceMonth, loaded, failed };
}

let started = false;
export function startAbcMarketScheduler() {
  if (started) return;
  started = true;
  const run = async () => {
    try {
      const res = await runAbcMarketRefresh();
      if (res.action === 'refreshed') {
        console.log(`ABC market refresh: ${res.loaded} rows since ${res.sinceMonth}` +
          (res.failed.length ? `; failed: ${res.failed.map((f) => `${f.license} (${f.error})`).join(', ')}` : ''));
      }
    } catch (e) {
      console.error('ABC market refresh failed:', e.message);
    }
  };
  setTimeout(run, 300 * 1000);            // shortly after boot, after the ABC filing watch
  setInterval(run, 24 * 60 * 60 * 1000);  // then daily; does work weekly
  console.log('Area winery ABC refresh scheduler started (daily check, weekly refresh).');
}
