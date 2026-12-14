/**
 * Wine inventory routes — /api/products/inventory
 * Case+bottle counts per product+location, with full history for as-of-date reporting.
 */

import express from 'express';
import { query, pool } from '../db.js';
import { requireCapability } from '../middleware/auth.js';
import { toTotalBottles, fromTotalBottles, toTotalBottlesFromRows, fromTotalBottlesWithRows,
         parseVolumeMl, mlToLitersGallons, CASE_SIZE, CASES_PER_ROW } from '../lib/wineInventory.js';
import { unfulfilledAsOf } from '../lib/abcFiling.js';
import { estimateForProducts } from '../lib/inventoryEstimate.js';
import { recordCount, undoCount, InventoryError } from '../lib/wineInventoryOps.js';

const router = express.Router();
const cid = (req) => req.companyId;

async function getCompanyTimezone(companyId) {
  const r = await query(`SELECT timezone FROM companies WHERE id = $1`, [companyId]);
  return r.rows[0]?.timezone || 'UTC';
}

/**
 * When a transfer happened, for a move that is being recorded after the fact.
 *
 * Omitted, it is now() and nothing changes — that is every transfer made from
 * the screen as somebody moves the wine.
 *
 * Given, it has to be a real instant that has already happened. A move dated
 * into the future would sit in front of every later count in the as-of history
 * and quietly win.
 *
 * A string carrying its own offset ("2026-12-13T19:00:00-07:00") is taken at
 * face value. A bare one ("2026-12-13T19:00") is read in the COMPANY's
 * timezone, deliberately — the production host runs on UTC, so reading it there
 * would land a 7pm move at noon and nobody would notice until a filing.
 *
 * @returns {{at: Date|null, error?: string}}
 */
async function resolveMovedAt(raw, companyId) {
  if (raw == null || String(raw).trim() === '') return { at: null };
  const s = String(raw).trim();
  const carriesZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  let at;
  try {
    const r = carriesZone
      ? await query(`SELECT $1::timestamptz AS t`, [s])
      : await query(`SELECT ($1::timestamp AT TIME ZONE $2) AS t`,
                    [s, await getCompanyTimezone(companyId)]);
    at = r.rows[0]?.t || null;
  } catch {
    at = null;
  }
  if (!at) {
    return { at: null, error: 'moved_at is not a date I can read. Use 2026-12-13T19:00 (company time) or an ISO timestamp with an offset.' };
  }
  // A minute of slack for clock skew between whoever sent it and this box.
  if (at.getTime() > Date.now() + 60_000) {
    return { at: null, error: 'moved_at is in the future. Wine does not move forwards.' };
  }
  return { at };
}

// ── GET /api/products/inventory?location_id=X ────────────────────────────────
// Entry-list data: every available-for-sale product with its current count at
// this location, whether it was already counted today, and who/when last counted.
router.get('/', requireCapability('wine.inventory'), async (req, res) => {
  try {
    let { location_id } = req.query;
    if (!location_id) {
      // Most of the wine is in one building; making the page open there saves a
      // click every single time and removes the chance of counting into the wrong
      // location by leaving the picker where it was.
      const def = await query(
        `SELECT id FROM locations
          WHERE company_id = $1 AND is_default_inventory AND deleted_at IS NULL LIMIT 1`,
        [cid(req)]
      );
      location_id = def.rows[0]?.id;
    }
    if (!location_id) return res.status(400).json({ error: 'location_id is required' });

    const tz = await getCompanyTimezone(cid(req));

    const loc = (await query(
      `SELECT id, name, is_default_inventory, is_library_only
         FROM locations WHERE id = $1 AND company_id = $2`,
      [location_id, cid(req)]
    )).rows[0] || null;
    const libraryOnly = loc?.is_library_only === true;

    const r = await query(
      `SELECT p.id, p.name, p.vintage, p.varietal, p.display_order,
              COALESCE(pi.total_bottles, 0) AS total_bottles,
              COALESCE(pi.library_bottles, 0) AS library_bottles,
              pi.last_counted_at, p.is_library, p.is_active,
              u.display_name AS last_counted_by_name,
              -- An undo sets recount_requested, which overrides the date match.
              -- Without it, undoing a wine counted twice in one day restores the
              -- earlier of today's two entries and the wine stays marked done,
              -- so it never returns to the Uncompleted list to be recounted.
              (pi.last_counted_at IS NOT NULL
                AND DATE(pi.last_counted_at AT TIME ZONE $3) = DATE(NOW() AT TIME ZONE $3)
                AND NOT COALESCE(pi.recount_requested, false)
              ) AS counted_today,
              COALESCE(pi.recount_requested, false) AS recount_requested
       FROM product.products p
       LEFT JOIN product.product_inventory pi
         ON pi.product_id = p.id AND pi.location_id = $2
       LEFT JOIN users u ON u.id = pi.last_counted_by
       -- Counted because it physically exists, not because it is for sale. A
       -- club-release wine or one still resting is on the rack and must be
       -- counted; is_available would hide it.
       WHERE p.company_id = $1 AND p.is_archived = false
         -- Exclude products explicitly classified as something other than
         -- Wine (Beer, Food, etc.) via Commerce7's product_type, but don't
         -- hide not-yet-synced wines that still have a null type.
         AND (p.product_type = 'Wine' OR p.product_type IS NULL)
         -- A library location has its own roster: wines flagged is_library, which
         -- is independent of is_active so one pulled out for a special event stays
         -- on this list. Anything already counted here is listed whatever its flags
         -- say, so a count can never make a wine vanish from the page that
         -- recorded it. $5 lifts the filter when someone needs to count a wine that
         -- is not flagged yet — saving a count there sets the flag (see POST).
         AND CASE WHEN $5::boolean THEN true
                  WHEN $4::boolean THEN (p.is_library = true OR pi.product_id IS NOT NULL)
                  ELSE p.is_active = true
             END
       -- display_order is the tasting-menu order and means nothing to a library;
       -- walking a cellar, vintage is the thing you navigate by.
       ORDER BY CASE WHEN $4::boolean THEN p.vintage END DESC NULLS LAST,
                p.display_order, p.name`,
      [cid(req), location_id, tz, libraryOnly, req.query.all_wines === 'true']
    );

    // Commerce7 records no tasting room, so its sales can only be charged to one
    // location — the default. Charging them to whichever location happened to be
    // open on screen would be worse than not charging them at all.
    const isDefault = loc?.is_default_inventory === true;

    let estimates = new Map(), tastings = null;
    try {
      const est = await estimateForProducts(cid(req), location_id, isDefault, r.rows);
      estimates = est.estimates;
      tastings = est.tastings;
    } catch (e) {
      // The count is the thing this page exists for. An estimate that cannot be
      // computed must not take the count down with it.
      console.warn('[inventory] estimate failed, serving counts only:', e.message);
    }

    const items = r.rows.map((row) => ({
      id: row.id,
      name: row.name,
      vintage: row.vintage,
      varietal: row.varietal,
      last_counted_at: row.last_counted_at,
      last_counted_by_name: row.last_counted_by_name,
      counted_today: row.counted_today,
      recount_requested: row.recount_requested === true,
      is_library: row.is_library === true,
      is_active: row.is_active === true,
      ...fromTotalBottles(row.total_bottles),
      rows_view: fromTotalBottlesWithRows(row.total_bottles),
      library: fromTotalBottles(row.library_bottles),
      library_rows_view: fromTotalBottlesWithRows(row.library_bottles),
      estimate: estimates.get(row.id) || null,
    }));
    res.json({
      items,
      tastings,
      location: loc
        ? { id: loc.id, name: loc.name,
            is_default_inventory: loc.is_default_inventory === true,
            is_library_only: libraryOnly }
        : null,
      cases_per_row: CASES_PER_ROW,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/products/inventory ──────────────────────────────────────────────
// Body: { product_id, location_id, cases, bottles }
router.post('/', requireCapability('wine.inventory'), async (req, res) => {
  try {
    // The rules live in lib/wineInventoryOps.js so the Kith connector records a
    // count through exactly the same code this screen does.
    const result = await recordCount({
      companyId: cid(req),
      userId: req.userId,
      ...req.body,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── POST /api/products/inventory/undo ────────────────────────────────────────
// Body: { product_id, location_id }
// Discards the last count for this wine at this location and restores the one
// before it.
//
// The rules live in lib/wineInventoryOps.js, because the Kith connector undoes
// counts too and the contiguous-run rule must not exist twice. This route owns
// only the transaction and the HTTP status.
//
// It passes no `ownTodayOnly`: from the screen anyone with the capability may
// take back anyone's count from any day, because the confirm names the figure
// and the wine is in front of them. The connector, which has no card to look at,
// is the caller that is restricted.
router.post('/undo', requireCapability('wine.inventory'), async (req, res) => {
  const { product_id, location_id } = req.body || {};
  // query() releases its pool client per call, so BEGIN/COMMIT through it would
  // land on different connections and not be a transaction at all. Hold one.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await undoCount({
      client,
      companyId: cid(req),
      userId: req.userId,
      product_id,
      location_id,
    });
    await client.query('COMMIT');
    res.json(result);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof InventoryError) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    console.error('[inventory/undo]', err.message);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ── POST /api/products/inventory/transfer ────────────────────────────────────
//
// Wine moving between buildings is ONE event, not two counts. Recorded as two
// counts it is indistinguishable from a miscount afterwards: the source drops and
// the destination rises, and nothing says they were the same bottles. That
// ambiguity is exactly what made "23 Legacy +34" and "Cerceau +29" unexplainable.
//
// Both sides are written in a single transaction, and both sides also land in
// product_inventory_log so an as-of-date snapshot stays correct — the log is what
// the ABC filing reconstructs from.
router.post('/transfer', requireCapability('wine.inventory'), async (req, res) => {
  const { product_id, from_location_id, to_location_id, bottles, is_library, note, moved_at } = req.body || {};
  const companyId = cid(req);
  const qty = parseInt(bottles, 10);
  try {
    if (!product_id || !from_location_id || !to_location_id) {
      return res.status(400).json({ error: 'product_id, from_location_id and to_location_id are required' });
    }
    if (from_location_id === to_location_id) {
      return res.status(400).json({ error: 'Pick two different locations.' });
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: 'bottles must be a positive whole number.' });
    }
    const col = is_library ? 'library_bottles' : 'total_bottles';

    // Refuse to move more than the source is recorded as holding. A transfer that
    // drives a location negative is a count error being laundered into a movement.
    const src = await query(
      `SELECT ${col} AS have FROM product.product_inventory
        WHERE product_id = $1 AND location_id = $2`,
      [product_id, from_location_id]
    );
    const have = Number(src.rows[0]?.have ?? 0);
    if (have < qty) {
      return res.status(409).json({
        error: `Only ${have} bottle(s) recorded at the source — count it before moving ${qty}.`,
        available: have,
      });
    }

    const when = await resolveMovedAt(moved_at, companyId);
    if (when.error) return res.status(400).json({ error: when.error });

    // A back-dated move must land AFTER the counts it is meant to adjust.
    //
    // product_inventory is current state and does not care, but the log is
    // ordered, and an as-of-date snapshot takes the newest row at or before the
    // date. Date the move at or before a count that already exists and the count
    // wins: the history reads as though the wine never moved, while the live
    // figure says it did. Refused rather than warned, because the two would only
    // disagree in a report nobody reads until a filing.
    if (when.at) {
      const prior = await query(
        `SELECT DISTINCT ON (l.location_id) l.location_id, l.counted_at, loc.name
           FROM product.product_inventory_log l
           JOIN locations loc ON loc.id = l.location_id
          WHERE l.product_id = $1 AND l.location_id = ANY($2::uuid[]) AND l.voided_at IS NULL
          ORDER BY l.location_id, l.counted_at DESC, l.id DESC`,
        [product_id, [from_location_id, to_location_id]]
      );
      const clash = prior.rows.find((r) => when.at <= r.counted_at);
      if (clash) {
        return res.status(409).json({
          error: `${clash.name} was counted at ${new Date(clash.counted_at).toISOString()}, which is later than the date you gave. Date the move after that count, or the count will override the move in the history.`,
          counted_at: clash.counted_at,
          location: clash.name,
        });
      }
    }

    // One held connection for the whole thing. db.js's query() checks a client out
    // and releases it per call, so BEGIN and COMMIT issued through it would land on
    // different connections and the transaction would be a no-op — with a stray
    // BEGIN left on a pooled connection. Same pattern as squareInventorySync.
    const client = await pool.connect();
    try {
      await client.query(`SET search_path TO ${process.env.DB_SCHEMA || 'teamtask_hub'}`);
      await client.query('BEGIN');
      await client.query(
        `UPDATE product.product_inventory SET ${col} = ${col} - $3
          WHERE product_id = $1 AND location_id = $2`,
        [product_id, from_location_id, qty]
      );
      // The destination may never have held this wine before, hence the upsert.
      // last_counted_at is deliberately NOT touched on either side: nobody counted
      // anything, and claiming otherwise would make a stale line look freshly counted.
      await client.query(
        `INSERT INTO product.product_inventory
           (product_id, location_id, company_id, total_bottles, library_bottles)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (product_id, location_id) DO UPDATE
           SET ${col} = product.product_inventory.${col} + $6`,
        [product_id, to_location_id, companyId,
         is_library ? 0 : qty, is_library ? qty : 0, qty]
      );
      await client.query(
        `INSERT INTO product.inventory_transfers
           (company_id, product_id, from_location_id, to_location_id, bottles, is_library, moved_by, note, moved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9::timestamptz, now()))`,
        [companyId, product_id, from_location_id, to_location_id, qty, !!is_library,
         req.userId || null, (note || '').trim().slice(0, 500) || null, when.at]
      );
      // Log both sides at their post-move levels, so an as-of-date snapshot for any
      // later date reflects where the wine actually was. counted_by is null: this is
      // a movement, not a count, and the log should not imply a person counted it.
      for (const loc of [from_location_id, to_location_id]) {
        const now = await client.query(
          `SELECT total_bottles, library_bottles FROM product.product_inventory
            WHERE product_id = $1 AND location_id = $2`,
          [product_id, loc]
        );
        const row = now.rows[0];
        await client.query(
          `INSERT INTO product.product_inventory_log
             (product_id, location_id, company_id, total_bottles, library_bottles, counted_by, counted_at)
           VALUES ($1,$2,$3,$4,$5,NULL, COALESCE($6::timestamptz, now()))`,
          [product_id, loc, companyId, row?.total_bottles ?? 0, row?.library_bottles ?? 0, when.at]
        );
      }
      // Moving wine INTO a library location is the same statement as counting it
      // there: it is now cellar stock. Without this the Cellar's roster only grew
      // when someone counted, so wine moved in would not appear on the sheet that
      // is supposed to list it.
      //
      // Note the name clash: the `is_library` in this request body means "move the
      // library pile rather than the regular pile", which is a different question
      // from whether the DESTINATION is a library location. This looks at the
      // destination.
      //
      // It deliberately does NOT touch is_active. A move is usually partial — ten
      // cases to the cellar, forty still for sale in the Winerage — and is_active
      // forces is_available off and drops the wine off the other count sheets, so
      // retiring it here would strand stock that is still being sold.
      await client.query(
        `UPDATE product.products p SET is_library = true
          WHERE p.id = $1 AND p.company_id = $2 AND p.is_library = false
            AND EXISTS (SELECT 1 FROM locations l
                         WHERE l.id = $3 AND l.company_id = $2 AND l.is_library_only)`,
        [product_id, companyId, to_location_id]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    const after = await query(
      `SELECT l.name, pi.total_bottles, pi.library_bottles
         FROM product.product_inventory pi JOIN locations l ON l.id = pi.location_id
        WHERE pi.product_id = $1 AND pi.location_id = ANY($2::uuid[])`,
      [product_id, [from_location_id, to_location_id]]
    );
    // Whether anything is left outside the library. Reported rather than acted on:
    // retiring a wine is a decision about whether it is still sold, and is_active
    // gates the count sheets, so flipping it automatically would hide the wine from
    // the Winerage sheet and nobody would confirm it really is empty.
    const outside = (await query(
      `SELECT COALESCE(SUM(pi.total_bottles + pi.library_bottles), 0)::int AS bottles
         FROM product.product_inventory pi
         JOIN locations l ON l.id = pi.location_id
        WHERE pi.product_id = $1 AND l.company_id = $2
          AND l.deleted_at IS NULL AND NOT l.is_library_only`,
      [product_id, companyId]
    )).rows[0]?.bottles ?? 0;

    const flags = (await query(
      `SELECT is_library, is_active FROM product.products WHERE id = $1`, [product_id]
    )).rows[0] || {};

    res.status(201).json({
      ok: true,
      moved: qty,
      moved_at: when.at ? when.at.toISOString() : null,  // null = recorded as now
      is_library: !!is_library,
      locations: after.rows,
      marked_library: flags.is_library === true,
      bottles_outside_library: outside,
      // The only case where retiring the wine is even arguable.
      suggest_inactive: flags.is_library === true && flags.is_active === true && outside === 0,
    });
  } catch (err) {
    console.error('[inventory/transfer]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/inventory/transfers?product_id=&limit= ─────────────────
router.get('/transfers', requireCapability('wine.inventory'), async (req, res) => {
  try {
    const r = await query(
      `SELECT t.id, p.name AS wine, f.name AS from_location, d.name AS to_location,
              t.bottles, t.is_library, t.moved_at, t.note, u.display_name AS moved_by_name
         FROM product.inventory_transfers t
         JOIN product.products p ON p.id = t.product_id
         JOIN locations f ON f.id = t.from_location_id
         JOIN locations d ON d.id = t.to_location_id
         LEFT JOIN users u ON u.id = t.moved_by
        WHERE t.company_id = $1
          AND ($2::uuid IS NULL OR t.product_id = $2::uuid)
        ORDER BY t.moved_at DESC
        LIMIT LEAST(COALESCE($3::int, 50), 200)`,
      [cid(req), req.query.product_id || null, req.query.limit || null]
    );
    res.json({ transfers: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/inventory/report?as_of=YYYY-MM-DD&location_id=X&all_items=true|false ──
router.get('/report', requireCapability('wine.reports'), async (req, res) => {
  try {
    const companyId = cid(req);
    const asOf = req.query.as_of || new Date().toISOString().slice(0, 10);
    const locationId = req.query.location_id && req.query.location_id !== 'all' ? req.query.location_id : null;
    // Inverse of location_id: scope the table to every site EXCEPT this one.
    // Named by id rather than by a magic location name so the report does not
    // break if a site is renamed.
    const excludeLocationId = req.query.exclude_location_id || null;
    const allItems = req.query.all_items === 'true';

    // Most recent log entry per product+location at or before as_of. Always
    // pulls every location — the per-location summary at the bottom needs
    // all of them regardless of which one the main table is scoped to.
    const r = await query(
      `SELECT DISTINCT ON (product_id, location_id) product_id, location_id, total_bottles, counted_at
       FROM product.product_inventory_log
       WHERE company_id = $1 AND counted_at <= $2 AND voided_at IS NULL
       ORDER BY product_id, location_id, counted_at DESC`,
      [companyId, `${asOf}T23:59:59.999Z`]
    );

    const productParams = [companyId];
    let availabilityFilter = 'AND p.is_available = true';
    if (allItems) availabilityFilter = '';

    // One row per product with its default (or lowest-ordinal) variant's
    // bottle volume, needed for the liter/gallon total.
    const productsRes = await query(
      `SELECT p.id, p.name, p.vintage, p.varietal, p.is_available,
              (SELECT v.volume_format FROM product.product_variants v
               WHERE v.product_id = p.id
               ORDER BY v.is_default DESC, v.ordinal ASC LIMIT 1) AS volume_format
       FROM product.products p
       WHERE p.company_id = $1 AND p.is_archived = false ${availabilityFilter}
         AND (p.product_type = 'Wine' OR p.product_type IS NULL)
       ORDER BY p.display_order, p.name`,
      productParams
    );
    const validProductIds = new Set(productsRes.rows.map((p) => p.id));

    // Main table: sum across locations per product, scoped to the selected
    // location if one was requested (a no-op when 'all' is selected).
    const byProduct = new Map();
    for (const row of r.rows) {
      if (!validProductIds.has(row.product_id)) continue;
      if (locationId && row.location_id !== locationId) continue;
      if (excludeLocationId && row.location_id === excludeLocationId) continue;
      const prev = byProduct.get(row.product_id) || { total_bottles: 0, counted_at: null };
      prev.total_bottles += row.total_bottles;
      if (!prev.counted_at || row.counted_at > prev.counted_at) prev.counted_at = row.counted_at;
      byProduct.set(row.product_id, prev);
    }

    const items = productsRes.rows.map((p) => {
      const counted = byProduct.get(p.id);
      const { cases, bottles } = fromTotalBottles(counted?.total_bottles || 0);
      return {
        product_id: p.id,
        name: p.name,
        vintage: p.vintage,
        varietal: p.varietal,
        is_available: p.is_available,
        cases,
        bottles,
        last_counted_at: counted?.counted_at || null,
      };
    });

    // Bottom summary: total cases per location + grand total + volume,
    // always across every location regardless of the main table's scope.
    const locationsRes = await query(
      `SELECT id, name FROM locations WHERE company_id = $1 ORDER BY name`,
      [companyId]
    );
    const bottlesByLocation = new Map(locationsRes.rows.map((l) => [l.id, 0]));
    const bottlesByProductAllLocations = new Map();
    let grandTotalBottles = 0;
    for (const row of r.rows) {
      if (!validProductIds.has(row.product_id)) continue;
      bottlesByLocation.set(row.location_id, (bottlesByLocation.get(row.location_id) || 0) + row.total_bottles);
      bottlesByProductAllLocations.set(row.product_id, (bottlesByProductAllLocations.get(row.product_id) || 0) + row.total_bottles);
      grandTotalBottles += row.total_bottles;
    }
    // Volume must reflect every location, not just the selected one.
    let totalMl = 0;
    for (const p of productsRes.rows) {
      const bottleMl = parseVolumeMl(p.volume_format);
      totalMl += (bottlesByProductAllLocations.get(p.id) || 0) * bottleMl;
    }

    const locationSummary = locationsRes.rows.map((l) => ({
      location_id: l.id,
      location_name: l.name,
      total_bottles: bottlesByLocation.get(l.id) || 0,
      cases: Math.round(((bottlesByLocation.get(l.id) || 0) / CASE_SIZE) * 10) / 10,
    }));

    // A count answers "what is on the property", but the number people act on
    // is "what can I still sell" — and roughly 1,200 bottles of that is already
    // somebody's club order awaiting collection. Reporting the total alone
    // overstates what is available.
    const held = await unfulfilledAsOf(companyId, `${asOf}T23:59:59.999Z`);
    const heldBottles = held.bottles || 0;
    const sellableBottles = grandTotalBottles - heldBottles;

    res.json({
      as_of: asOf,
      items,
      summary: {
        all_locations: {
          total_bottles: grandTotalBottles,
          cases: Math.round((grandTotalBottles / CASE_SIZE) * 10) / 10,
        },
        held: {
          bottles: heldBottles,
          cases: Math.round((heldBottles / CASE_SIZE) * 10) / 10,
          pct: grandTotalBottles
            ? Math.round((heldBottles / grandTotalBottles) * 1000) / 10
            : null,
          by_method: held.byMethod,
        },
        sellable: {
          bottles: sellableBottles,
          cases: Math.round((sellableBottles / CASE_SIZE) * 10) / 10,
        },
        by_location: locationSummary,
        volume: mlToLitersGallons(totalMl),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export { router as productInventoryRouter };
