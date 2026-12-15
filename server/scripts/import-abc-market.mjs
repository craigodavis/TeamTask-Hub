/**
 * Load other wineries' monthly ABC reports into abc_market_reports, by hand.
 * The same import runs on its own weekly (lib/abcMarket.js, last 3 months);
 * use this for history or to add a winery -- once added, the weekly refresh
 * keeps it current.
 *
 *   node scripts/import-abc-market.mjs                 # tracked + default wineries, 2023 on
 *   node scripts/import-abc-market.mjs --since 2020
 *   node scripts/import-abc-market.mjs 7672 20554      # specific license ids
 */
import { importAbcMarket, trackedLicenses, DEFAULT_COMPANY_ID } from '../lib/abcMarket.js';

const args = process.argv.slice(2);
let since = 2023;
const si = args.indexOf('--since');
if (si >= 0) { since = Number(args[si + 1]); args.splice(si, 2); }

const licenses = args.length ? args.map(Number) : await trackedLicenses(DEFAULT_COMPANY_ID);
const results = await importAbcMarket({ licenses, sinceMonth: `${since}-01-01`, log: console.log });
console.log(`ABC market import: ${results.reduce((a, x) => a + x.loaded, 0)} rows.`);
process.exit(results.some((x) => x.error) ? 1 : 0);
