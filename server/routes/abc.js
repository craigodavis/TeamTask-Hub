/**
 * Idaho ABC monthly wine report.
 *
 *   GET  /api/abc/filing/:month          compute the filing for YYYY-MM (Betty + review page)
 *   POST /api/abc/filing/:month/draft    save the computed filing as a draft awaiting review
 *   POST /api/abc/filing/:month/filed    mark a month as filed with the state (human only)
 *   GET  /api/abc/filings                filing history
 *   GET  /api/abc/market                 other wineries' monthly reports (wine.market)
 *   GET  /api/abc/market/summary         the same, totalled per winery per year
 *
 * Nothing here submits anything to the state. Betty prepares and saves; the
 * licensee reviews and submits. See docs/ABC_FILING.md and
 * docs/skills/abc-wine-report.md.
 */

import express from 'express';
import { query } from '../db.js';
import { requireCapability } from '../middleware/auth.js';
import { computeFiling, saveDraft, unfulfilledAsOf } from '../lib/abcFiling.js';
import { runAbcPortalFill, lastPortalRun } from '../lib/abcPortal.js';

const router = express.Router();

function cid(req) { return req.companyId || req.user?.company_id; }

// ── GET /api/abc/filing/:month ───────────────────────────────────────────────
router.get('/filing/:month', async (req, res) => {
  try {
    const stored = await query(
      `SELECT * FROM abc_filings WHERE company_id = $1 AND period_month = $2`,
      [cid(req), `${req.params.month}-01`]
    );
    const row = stored.rows[0];
    const storedMeta = row ? { status: row.status, prepared_at: row.prepared_at, filed_at: row.filed_at, notes: row.notes } : null;

    // Sold but still on the shelf. Both ends of the month, because the LEVEL is
    // not what reconciles — the CHANGE is. Beginning inventory came from a count
    // that already contained last month's outstanding wine, so only the amount
    // by which sales outran fulfilments during this month drives the two apart.
    const [y, mo] = req.params.month.split('-').map(Number);
    const monthStartIso = new Date(Date.UTC(y, mo - 1, 1)).toISOString();
    const monthEndIso = new Date(Date.UTC(y, mo, 1)).toISOString();
    const [openUnf, closeUnf] = await Promise.all([
      unfulfilledAsOf(cid(req), monthStartIso),
      unfulfilledAsOf(cid(req), monthEndIso),
    ]);
    const unfulfilled = {
      ...closeUnf,
      opening: openUnf.gallons,
      closing: closeUnf.gallons,
      change: Math.round((closeUnf.gallons - openUnf.gallons) * 100) / 100,
    };

    // A month with real stored detail (April/May/June 2026) was hand-reconciled
    // once and is served exactly as stored, never recomputed. April and May
    // CANNOT be reproduced by a live computeFiling() call — the reconciliation
    // deliberately booked May's real vintly bottling run onto April instead
    // (Craig's decision), which a fresh recompute correctly flags as a residual
    // failure. That is the check working as designed, not a bug — so these
    // months must never be recomputed, only handed over as-is.
    if (row?.has_detail) {
      const n = (v) => (v === null ? null : Number(v));
      return res.json({
        month: req.params.month,
        companyId: cid(req),
        readyToFile: row.status !== 'filed',
        blocking: row.status === 'filed'
          ? [{ id: 'already_filed', label: 'Already marked filed',
               detail: `${req.params.month} is already marked filed.` }]
          : [],
        checks: [{
          id: 'previously_reconciled', ok: true, label: 'Previously reconciled',
          detail: 'These figures come from the original hand reconciliation, not a live computation. Enter them as-is.',
        }],
        lines: {
          beginningInventory: n(row.beginning_inventory), purchases: n(row.purchases),
          production: n(row.production), spoilageSamples: n(row.spoilage_samples),
          salesWholesale: n(row.sales_wholesale), salesRetail: n(row.sales_retail),
          salesOther: n(row.sales_other), salesConsumers: n(row.sales_consumers),
          returnedProduct: n(row.returned_product), endingInventory: n(row.ending_inventory),
        },
        detail: { source: 'stored', freeTastings: n(row.free_tastings), residual: n(row.residual) },
        unfulfilled,
        stored: storedMeta,
      });
    }

    const filing = await computeFiling(cid(req), req.params.month, {
      countAsOf: req.query.count_as_of || req.body?.count_as_of || null,
      rawCount: /^(1|true|yes)$/i.test(String(req.query.raw_count || '')),
    });
    res.json({ ...filing, unfulfilled, stored: storedMeta });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ── GET /api/abc/next-month ──────────────────────────────────────────────────
// The oldest month not yet marked filed. Centralizes the "one at a time, in
// order" rule here rather than trusting every caller (Betty included) to work
// it out — the ABC portal itself only allows one report in progress at once.
router.get('/next-month', async (req, res) => {
  try {
    const r = await query(
      `SELECT period_month::text FROM abc_filings
        WHERE company_id = $1 AND status <> 'filed' AND has_detail = true
        ORDER BY period_month ASC LIMIT 1`,
      [cid(req)]);
    if (r.rows.length) {
      return res.json({ month: r.rows[0].period_month.slice(0, 7), reason: 'awaiting_submission' });
    }
    // Nothing outstanding among reconciled months — the next one is whatever
    // comes after the latest filed month, computed live.
    const latest = await query(
      `SELECT period_month::text FROM abc_filings
        WHERE company_id = $1 AND status = 'filed'
        ORDER BY period_month DESC LIMIT 1`,
      [cid(req)]);
    if (!latest.rows.length) return res.json({ month: null, reason: 'no_filing_history' });
    const d = new Date(latest.rows[0].period_month);
    d.setUTCMonth(d.getUTCMonth() + 1);
    res.json({ month: d.toISOString().slice(0, 7), reason: 'next_in_sequence' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/abc/filing/:month/draft ────────────────────────────────────────
// Betty calls this after preparing the filing on the portal. Refuses to save a
// draft that failed preflight — a draft that can't be filed shouldn't look ready.
router.post('/filing/:month/draft', async (req, res) => {
  try {
    const filing = await computeFiling(cid(req), req.params.month, {
      countAsOf: req.body?.count_as_of || req.query.count_as_of || null,
      rawCount: /^(1|true|yes)$/i.test(String(req.body?.raw_count ?? req.query.raw_count ?? '')),
    });
    if (!filing.readyToFile) {
      return res.status(409).json({
        error: 'Preflight failed — not saved.',
        blocking: filing.blocking,
        checks: filing.checks.filter((c) => !c.ok),
      });
    }
    const row = await saveDraft(cid(req), filing);
    if (!row) return res.status(409).json({ error: `${req.params.month} is already marked filed — refusing to overwrite.` });
    res.json({ ok: true, filing: row });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/abc/filing/:month/filed ────────────────────────────────────────
// Records that a human submitted the report. Deliberately not callable by the
// preparation routine — the attestation is the licensee's, not the agent's.
router.post('/filing/:month/filed', async (req, res) => {
  if (req.serviceTokenId) {
    return res.status(403).json({ error: 'Filing must be confirmed by a signed-in user, not a service token.' });
  }
  try {
    const r = await query(
      `UPDATE abc_filings
          SET status = 'filed', filed_at = NOW(), filed_by = $3,
              notes = COALESCE($4, notes), updated_at = NOW()
        WHERE company_id = $1 AND period_month = $2
        RETURNING *`,
      [cid(req), `${req.params.month}-01`, req.userId || null, req.body?.notes || null]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'No draft on record for that month.' });
    res.json({ ok: true, filing: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/abc/isp-credentials ─────────────────────────────────────────────
// The mirror image of POST /filed: that endpoint REJECTS service tokens because
// filing is the licensee's act. This endpoint REJECTS everyone EXCEPT a service
// token — a signed-in human browsing TeamHub should never be able to pull the
// raw ISP password back out through the API; only Betty's automation may.
// Craig enters the credential once through Settings; it is never echoed there.
router.get('/isp-credentials', async (req, res) => {
  if (!req.isServiceToken) {
    return res.status(403).json({ error: 'This endpoint is for the filing automation only.' });
  }
  try {
    const r = await query(
      `SELECT isp_username, isp_password FROM company_integrations WHERE company_id = $1`,
      [cid(req)]);
    const row = r.rows[0];
    if (!row?.isp_username || !row?.isp_password) {
      return res.status(404).json({ error: 'ISP portal credentials are not configured in Settings yet.' });
    }
    res.json({ username: row.isp_username, password: row.isp_password });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/abc/filing/:month/portal-fill ──────────────────────────────────
// Drives the state portal: fills the report and saves it, never submits.
// Signed-in humans only — a service token cannot start a portal session, so an
// agent can't quietly file on the licensee's behalf.
router.post('/filing/:month/portal-fill', async (req, res) => {
  if (req.isServiceToken) {
    return res.status(403).json({ error: 'Portal runs must be started by a signed-in user.' });
  }
  try {
    const result = await runAbcPortalFill(cid(req), req.params.month, {
      dryRun: req.body?.dryRun === true,
      trigger: 'manual',
    });
    res.status(result.ok ? 200 : 422).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/abc/portal-run/:month ───────────────────────────────────────────
router.get('/portal-run/:month', async (req, res) => {
  try {
    res.json({ run: await lastPortalRun(cid(req), req.params.month) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Area winery sales: other wineries' public ABC reports ────────────────────
// Loaded by scripts/import-abc-market.mjs. Wine gallons only. Owners and
// managers hold wine.market (migration 857).
const MARKET_COLS = `organization, license_ids, to_char(period_month, 'YYYY-MM') AS month,
  submitted_on, isp_report_id, beginning_inventory, purchases, production, spoilage_samples,
  sales_instate_wholesale, sales_outofstate_wholesale, sales_retail, sales_consumers,
  returned_product, ending_inventory, fetched_at`;

/** Shared filters: ?organization=koenig (substring) &license=7672 &from=2024-01 &to=2025-12 */
// wine_added = production + purchases: wineries report bottled wine on either
// line, so production alone reads as zero for some that make plenty.
function marketFilter(req) {
  const where = ['company_id = $1'];
  const params = [cid(req)];
  const { organization, license, from, to } = req.query;
  if (organization) { params.push(`%${organization}%`); where.push(`organization ILIKE $${params.length}`); }
  if (license) {
    const n = Number(license);
    if (!Number.isInteger(n)) throw new Error('license must be a number');
    params.push(n); where.push(`$${params.length} = ANY(license_ids)`);
  }
  for (const [v, op] of [[from, '>='], [to, '<=']]) {
    if (!v) continue;
    if (!/^\d{4}(-\d{2})?$/.test(v)) throw new Error('from/to must be YYYY or YYYY-MM');
    const m = v.length === 4 ? (op === '>=' ? `${v}-01` : `${v}-12`) : v;
    params.push(`${m}-01`); where.push(`period_month ${op} $${params.length}::date`);
  }
  return { where: where.join(' AND '), params };
}

// GET /api/abc/market — one row per winery per month.
router.get('/market', requireCapability('wine.market'), async (req, res) => {
  try {
    const { where, params } = marketFilter(req);
    const r = await query(
      `SELECT ${MARKET_COLS}, production + purchases AS wine_added FROM abc_market_reports WHERE ${where}
        ORDER BY organization, period_month DESC`, params);
    res.json({ unit: 'wine gallons', reports: r.rows });
  } catch (err) {
    res.status(/must be/.test(err.message) ? 400 : 500).json({ error: err.message });
  }
});

// GET /api/abc/market/summary — totals per winery per year, with months reported.
router.get('/market/summary', requireCapability('wine.market'), async (req, res) => {
  try {
    const { where, params } = marketFilter(req);
    const r = await query(
      `SELECT organization, license_ids, EXTRACT(YEAR FROM period_month)::int AS year,
              COUNT(*)::int AS months_reported,
              SUM(sales_consumers) AS sales_consumers,
              SUM(sales_instate_wholesale) AS sales_instate_wholesale,
              SUM(sales_outofstate_wholesale) AS sales_outofstate_wholesale,
              SUM(sales_retail) AS sales_retail,
              SUM(spoilage_samples) AS spoilage_samples,
              SUM(production + purchases) AS wine_added,
              SUM(production) AS production,
              SUM(purchases) AS purchases,
              to_char(MAX(period_month), 'YYYY-MM') AS latest_month
         FROM abc_market_reports WHERE ${where}
        GROUP BY organization, license_ids, year
        ORDER BY organization, year DESC`, params);
    res.json({ unit: 'wine gallons', years: r.rows });
  } catch (err) {
    res.status(/must be/.test(err.message) ? 400 : 500).json({ error: err.message });
  }
});

// ── GET /api/abc/filings ─────────────────────────────────────────────────────
router.get('/filings', async (req, res) => {
  try {
    const r = await query(
      `SELECT * FROM abc_filings WHERE company_id = $1 ORDER BY period_month DESC LIMIT 36`,
      [cid(req)]
    );
    res.json({ filings: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export { router as abcRouter };
