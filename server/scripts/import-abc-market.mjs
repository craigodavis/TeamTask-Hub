/**
 * Load other wineries' monthly ABC reports into abc_market_reports.
 *
 * The ISP publishes every licensee's beer/wine report at
 * https://apps.isp.idaho.gov/AbcReporting/report/bw/search -- no sign-in. This
 * searches by license, opens each monthly report, keeps the WINE column, and
 * upserts one row per organization per month. Safe to re-run: a month already
 * loaded is overwritten, so running it monthly picks up new and amended reports.
 *
 *   node scripts/import-abc-market.mjs                 # the default list, 2023 on
 *   node scripts/import-abc-market.mjs --since 2020
 *   node scripts/import-abc-market.mjs 7672 20554      # specific license ids
 *
 * Reports with no wine column (a brewery under the same name) are skipped.
 */
import { query } from '../db.js';

const COMPANY_ID = process.env.ABC_MARKET_COMPANY_ID || '8d2df498-b5c0-4f73-94cd-323956036113';
const BASE = 'https://apps.isp.idaho.gov/AbcReporting';

// Huston, Parma Ridge Winery, Koenig, Scoria, Famici, Fujishin Estate,
// Dunning Estates, Hells Canyon, and Kindred itself (files as Davis Family Winery).
const DEFAULT_LICENSES = [10882, 18703, 7672, 20554, 33418, 34246, 37466, 28734, 26043];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Report line label -> column. Order matters: each line's numbers run up to the next label.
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

// A report shows only the columns the licensee holds, in this order.
const HEADERS = [
  ['beer', /(?<!Strong )Beer Gallons/], ['strong', /Strong Beer Gallons/],
  ['contract', /Contracted Beer Production/], ['wine', /Wine Gallons/],
  ['lowproof', /Low Proof Spirits Gallons/],
];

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

/** Every report filed under one license: [{ reportId, month: 'YYYY-MM-01', submittedOn }]. */
async function listReports(licenseId) {
  const seen = new Map();
  for (let page = 0; page < 100; page++) {
    const html = await get(`${BASE}/report/bw/search?name=&licenseId=${licenseId}&reportYear=&page=${page}`);
    const rows = [...html.matchAll(
      /data-row-click="\/AbcReporting\/bwReport\/(\d+)">\s*<td>[\s\S]*?<\/td>\s*<td>([A-Za-z]+) (\d{4})<\/td>\s*<td>[\s\S]*?<\/td>\s*<td>(\d\d)\/(\d\d)\/(\d{4})<\/td>/g)];
    const fresh = rows.filter((m) => !seen.has(m[1]));
    if (!fresh.length) break;
    for (const m of fresh) {
      const mo = MONTHS.indexOf(m[2]) + 1;
      seen.set(m[1], {
        reportId: m[1],
        month: `${m[3]}-${String(mo).padStart(2, '0')}-01`,
        submittedOn: `${m[6]}-${m[4]}-${m[5]}`,
      });
    }
  }
  return [...seen.values()];
}

/** Parse one report page. Returns null when it has no wine column. */
function parseReport(html) {
  const t = toText(html);
  const start = t.indexOf('Report for:');
  const head = t.slice(start, t.indexOf('Beginning Inventory', start));
  const cols = HEADERS.filter(([, h]) => h.test(head)).map(([k]) => k);
  const wineAt = cols.indexOf('wine');
  if (wineAt < 0) return null;

  // "Report for: 8371 Free Dog Wines 15593 ... 34246 Fujishin Estate Winery ..." --
  // the organization is the report's own name; licenses are every id listed.
  const forText = head.slice('Report for:'.length).trim();
  const licenseIds = [...forText.matchAll(/(?:^|\bID \d{5}(?:-\d{4})?\s+)(\d{3,6}) /g)].map((m) => Number(m[1]));

  const out = { licenseIds };
  LINES.forEach(([label, col], i) => {
    const a = t.indexOf(`${label} `, start);
    if (a < 0) return;
    const end = i + 1 < LINES.length ? t.indexOf(`${LINES[i + 1][0]} `, a + label.length) : t.length;
    const nums = t.slice(a + label.length, end).match(/-?[\d,]+(?:\.\d+)?/g) || [];
    if (nums.length >= cols.length) out[col] = Number(nums[wineAt].replace(/,/g, ''));
  });
  return out;
}

async function organizationFor(licenseId) {
  const html = await get(`${BASE}/report/bw/search?name=&licenseId=${licenseId}&reportYear=&page=0`);
  const m = html.match(/data-row-click="[^"]+">\s*<td>([^<]+)<\/td>/);
  return m ? decode(m[1]).trim() : null;
}

async function main() {
  const args = process.argv.slice(2);
  let since = 2023;
  const si = args.indexOf('--since');
  if (si >= 0) { since = Number(args[si + 1]); args.splice(si, 2); }
  const licenses = args.length ? args.map(Number) : DEFAULT_LICENSES;

  let loaded = 0;
  for (const lic of licenses) {
    const organization = await organizationFor(lic);
    if (!organization) { console.log(`  ${lic}: no reports found`); continue; }
    const reports = (await listReports(lic)).filter((r) => Number(r.month.slice(0, 4)) >= since);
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
        [COMPANY_ID, organization, licenseIds, r.month, r.reportId, r.submittedOn,
          ...cols.map((c) => parsed[c] ?? 0)]
      );
      n++;
    }
    loaded += n;
    console.log(`  ${organization} (lic ${lic}): ${n} months loaded${skipped ? `, ${skipped} without a wine column skipped` : ''}`);
  }
  console.log(`ABC market import: ${loaded} rows.`);
}

main().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
