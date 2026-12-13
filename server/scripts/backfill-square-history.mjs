/**
 * Backfill Square history → team_square.*
 *
 * Why this exists: every time-based Square sync starts from `Date.now() - 2
 * years` on its first run and incrementally after that, so the initial pull
 * reached back only as far as the day it happened to run. Orders began at
 * 2024-03-20 and payments/shifts at 2024-05-26 for no better reason than that.
 * Square itself still holds everything back to the account's first day in
 * February 2019.
 *
 * This walks one year at a time rather than passing a single 2019 start date,
 * for three reasons: the sync collects every record in memory before writing,
 * so an unbounded pull would hold ~42k orders at once on a shared host; a year
 * that fails can be re-run on its own; and each year can be counted against
 * Square before moving to the next.
 *
 * Every write is an idempotent upsert keyed on the Square id, so re-running a
 * year that already landed changes nothing. It calls the sync libraries
 * directly and never touches square_sync_objects.last_synced_at — that belongs
 * to the nightly incremental, which keeps running normally alongside this.
 *
 *   node server/scripts/backfill-square-history.mjs --from 2019 --to 2026
 *   node server/scripts/backfill-square-history.mjs --from 2021 --to 2021 --only orders
 *   node server/scripts/backfill-square-history.mjs --from 2020 --to 2020 --dry-run
 */

import { query } from '../db.js';
import { runOrdersSync }  from '../lib/squareOrdersSync.js';
import { runPaymentSync } from '../lib/squarePaymentSync.js';
import { runShiftSync }   from '../lib/squareShiftSync.js';
import { runPayoutSync }  from '../lib/squarePayoutSync.js';

const argv = process.argv.slice(2);
const arg = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes(`--${name}`);

const FROM   = parseInt(arg('from', '2019'), 10);
const TO     = parseInt(arg('to', String(new Date().getUTCFullYear())), 10);
const ONLY   = arg('only');                 // orders | payments | shifts | payouts
const DRYRUN = has('dry-run');

if (!Number.isInteger(FROM) || !Number.isInteger(TO) || FROM > TO) {
  console.error('Bad --from/--to range.');
  process.exit(1);
}

const KINDS = [
  { key: 'orders',   label: 'orders',   run: runOrdersSync  },
  { key: 'payments', label: 'payments', run: runPaymentSync },
  { key: 'shifts',   label: 'shifts',   run: runShiftSync   },
  { key: 'payouts',  label: 'payouts',  run: runPayoutSync  },
].filter((k) => !ONLY || k.key === ONLY);

/** Row counts for a year, so each pass can be reported as a delta, not a claim. */
async function snapshot(year) {
  const r = await query(
    `SELECT
       (SELECT count(*) FROM team_square."order"
         WHERE created_at >= $1 AND created_at < $2)                         AS orders,
       (SELECT count(*) FROM team_square.order_line_item li
          JOIN team_square."order" o ON o.id = li.order_id
         WHERE o.created_at >= $1 AND o.created_at < $2)                     AS line_items,
       (SELECT count(*) FROM team_square.payment
         WHERE created_at >= $1 AND created_at < $2)                         AS payments,
       (SELECT count(*) FROM team_square.shift
         WHERE start_at  >= $1 AND start_at  < $2)                           AS shifts,
       (SELECT count(*) FROM team_square.payout
         WHERE created_at >= $1 AND created_at < $2)                         AS payouts`,
    [`${year}-01-01T00:00:00Z`, `${year + 1}-01-01T00:00:00Z`]
  );
  return r.rows[0];
}

const companyId = (await query(
  `SELECT company_id FROM company_integrations
    WHERE square_access_token IS NOT NULL LIMIT 1`
)).rows[0]?.company_id;
if (!companyId) {
  console.error('No company with a Square access token configured.');
  process.exit(1);
}

console.log(`Backfilling Square ${FROM}..${TO}${ONLY ? ` (${ONLY} only)` : ''}${DRYRUN ? '  [DRY RUN]' : ''}`);
console.log('');

const failures = [];

for (let year = FROM; year <= TO; year++) {
  const startAt = `${year}-01-01T00:00:00Z`;
  const endAt   = `${year + 1}-01-01T00:00:00Z`;
  const before  = await snapshot(year);

  console.log(`── ${year} ─────────────────────────────────────────────`);
  console.log(`   before: orders=${before.orders} items=${before.line_items} payments=${before.payments} shifts=${before.shifts} payouts=${before.payouts}`);

  if (DRYRUN) { console.log('   (dry run — nothing fetched)\n'); continue; }

  for (const kind of KINDS) {
    const t0 = Date.now();
    try {
      const res = await kind.run(companyId, null, { startAt, endAt });
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`   ${kind.label.padEnd(9)} ${JSON.stringify(res)}  (${secs}s)`);
    } catch (err) {
      // One kind failing must not abandon the rest of the year or the years
      // after it — each is an independent pull, and a partial backfill is
      // still a smaller gap. Failures are collected and reported at the end.
      console.log(`   ${kind.label.padEnd(9)} FAILED: ${err.message}`);
      failures.push({ year, kind: kind.key, message: err.message });
    }
  }

  const after = await snapshot(year);
  const d = (k) => {
    const n = Number(after[k]) - Number(before[k]);
    return n > 0 ? `+${n}` : String(n);
  };
  console.log(`   after:  orders=${after.orders} (${d('orders')}) items=${after.line_items} (${d('line_items')}) payments=${after.payments} (${d('payments')}) shifts=${after.shifts} (${d('shifts')}) payouts=${after.payouts} (${d('payouts')})`);
  console.log('');
}

if (failures.length) {
  console.log(`FAILURES (${failures.length}):`);
  for (const f of failures) console.log(`  ${f.year} ${f.kind}: ${f.message}`);
  process.exit(1);
}
console.log('Done.');
process.exit(0);
