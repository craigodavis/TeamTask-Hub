/**
 * Wine inventory operations — the rules, in one place.
 *
 * These used to live inside the POST handlers in routes/productInventory.js,
 * which was fine while the count screen was the only way to record a count. The
 * Kith connector makes it the second, and a rule written twice is a rule that
 * drifts: the count screen would keep the library-location check and the
 * is_library flag, and the connector would quietly grow its own version of
 * both. So the handler and the connector now call the same function.
 *
 * Nothing here decides WHO may count. That is the caller's job -- the route
 * through requireCapability('wine.inventory'), the connector by re-reading the
 * same capability at the moment of the call. This module is given a userId and
 * records it; it does not consult permissions.
 *
 * Errors carry a `status` so an HTTP caller can map them without re-deriving
 * which failures are the user's fault, and a plain message an MCP caller can
 * read out loud.
 */

import { query } from '../db.js';
import { toTotalBottlesFromRows, fromTotalBottles, fromTotalBottlesWithRows,
         CASES_PER_ROW } from './wineInventory.js';

class InventoryError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'InventoryError';
    this.status = status;
  }
}
export { InventoryError };

/**
 * Record a physical count of one wine at one location.
 *
 * `rows` is optional and additive throughout -- an absent rows behaves exactly
 * as cases+bottles always did, so an older client (or a mid-count tab that has
 * not reloaded) keeps working.
 */
export async function recordCount({
  companyId, userId, product_id, location_id,
  rows, cases, bottles,
  library_rows, library_cases, library_bottles,
}) {
  if (!product_id || !location_id) {
    throw new InventoryError('product_id and location_id are required');
  }
  if (!companyId) throw new InventoryError('No company for this caller', 500);
  if (!userId)    throw new InventoryError('A count must be attributed to someone', 500);

  const totalBottles   = toTotalBottlesFromRows(rows, cases, bottles);
  const libraryBottles = toTotalBottlesFromRows(library_rows, library_cases, library_bottles);

  // The wine has to belong to this company. The route reached here through a
  // session that already fixed the company, but the connector is reachable from
  // the internet with a token that names a person, so ownership is checked here
  // rather than assumed by whoever called.
  const prod = await query(
    `SELECT name FROM product.products WHERE id = $1 AND company_id = $2`,
    [product_id, companyId]
  );
  if (!prod.rows.length) throw new InventoryError('No such wine', 404);

  const loc = await query(
    `SELECT name, allows_library FROM locations
      WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [location_id, companyId]
  );
  if (!loc.rows.length) throw new InventoryError('No such location', 404);

  // Library is its own pile, not a slice of the regular count, so there is no
  // ceiling to check -- regular can be zero while the library holds eleven
  // cases. Both still have to be non-negative, which the database enforces.
  //
  // Not every location keeps library stock. The count screen hides the field
  // there, but hiding a control is presentation -- this is the rule.
  if (libraryBottles > 0 && loc.rows[0].allows_library === false) {
    throw new InventoryError(
      `${loc.rows[0].name} does not hold library stock — record it at the location that does.`
    );
  }

  await query(
    `INSERT INTO product.product_inventory
       (product_id, location_id, company_id, total_bottles, library_bottles,
        last_counted_at, last_counted_by)
     VALUES ($1, $2, $3, $4, $6, NOW(), $5)
     ON CONFLICT (product_id, location_id) DO UPDATE
       SET total_bottles = $4, library_bottles = $6,
           last_counted_at = NOW(), last_counted_by = $5,
           -- Counting it is what satisfies an outstanding recount request.
           recount_requested = false`,
    [product_id, location_id, companyId, totalBottles, userId, libraryBottles]
  );

  await query(
    `INSERT INTO product.product_inventory_log
       (product_id, location_id, company_id, total_bottles, library_bottles, counted_by)
     VALUES ($1, $2, $3, $4, $6, $5)`,
    [product_id, location_id, companyId, totalBottles, userId, libraryBottles]
  );

  // Counting a wine at a library location IS the statement that it is a library
  // wine — flagging it here means the roster maintains itself as the cellar gets
  // walked, instead of needing a separate admin step before a count can happen.
  // One-way on purpose: it never clears the flag, so a wine counted down to zero
  // in the cellar stays on next month's list to be confirmed as still empty.
  if (totalBottles > 0) {
    await query(
      `UPDATE product.products p SET is_library = true
        WHERE p.id = $1 AND p.company_id = $2 AND p.is_library = false
          AND EXISTS (SELECT 1 FROM locations l
                       WHERE l.id = $3 AND l.company_id = $2 AND l.is_library_only)`,
      [product_id, companyId, location_id]
    );
  }

  return {
    product: prod.rows[0].name,
    location: loc.rows[0].name,
    ...fromTotalBottles(totalBottles),
    rows_view: fromTotalBottlesWithRows(totalBottles),
    library: fromTotalBottles(libraryBottles),
    library_rows_view: fromTotalBottlesWithRows(libraryBottles),
    cases_per_row: CASES_PER_ROW,
    counted_today: true,
  };
}

/**
 * Discard the last count for one wine at one location, and restore the one before.
 *
 * Lifted out of POST /api/products/inventory/undo when the connector gained an
 * undo of its own. Two callers, one copy -- the contiguous-run rule below is the
 * part that must never be written twice, because a second version of it that
 * popped a single row would look like a broken button and get pressed again.
 *
 * THE CALLER OWNS THE TRANSACTION. This function is given a client and runs
 * SELECT ... FOR UPDATE on it; it never issues BEGIN or COMMIT. `query()` hands
 * back its pool client per call, so a BEGIN sent through it would land on a
 * different connection from the UPDATE and not be a transaction at all.
 *
 * ── THE TWO THINGS THAT ARE NOT OBVIOUS
 *
 *  1. ONE COUNT IS NOT ONE LOG ROW. The count card draft-saves on a debounce and
 *     again on blur before Done writes the final figure, so one count lands as
 *     two to four identical rows milliseconds apart -- 23 Summer Silhouette's
 *     mis-entry wrote three. So we void the whole contiguous run of rows holding
 *     the current figure: one logical count, however many writes it took.
 *  2. IT VOIDS, NEVER DELETES. The ABC filing reconstructs physical counts from
 *     this log as of a date, so a mis-keyed figure left live keeps distorting
 *     those reports -- but a deleted row cannot be audited and cannot be put
 *     back. `voided_at` is how it is both gone from the reports and still true
 *     that somebody once typed it.
 *
 * ── `ownTodayOnly`, AND WHY ONLY THE CONNECTOR PASSES IT
 *
 * On the screen you are looking at the card: the confirm names the figure and
 * the wine is in front of you, so undoing somebody else's count from last week
 * is a deliberate act with the evidence on screen. Through the connector there
 * is no card. A wine misheard, or a location assumed, would void a real count
 * and set the wine back to uncounted, and the person asking would never see what
 * went. So the connector may only take back what that same person entered today,
 * and anything else is refused by pointing at the screen, which can do it.
 */
export async function undoCount({
  client, companyId, userId, product_id, location_id,
  ownTodayOnly = false, timezone = 'America/Boise',
}) {
  if (!client)    throw new InventoryError('undoCount must be given a transaction client', 500);
  if (!companyId) throw new InventoryError('No company for this caller', 500);
  if (!userId)    throw new InventoryError('An undo must be attributed to someone', 500);
  if (!product_id || !location_id) {
    throw new InventoryError('product_id and location_id are required');
  }

  // Ownership, for the same reason recordCount checks it: the connector is
  // reachable from the internet with a token that names a person and nothing
  // else, so "the caller already knows this wine is ours" is not knowable here.
  // The names are also what the caller reads back, so they are needed either way.
  const prod = (await client.query(
    `SELECT name FROM product.products WHERE id = $1 AND company_id = $2`,
    [product_id, companyId]
  )).rows[0];
  if (!prod) throw new InventoryError('No such wine', 404);

  const loc = (await client.query(
    `SELECT name FROM locations WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
    [location_id, companyId]
  )).rows[0];
  if (!loc) throw new InventoryError('No such location', 404);

  // Lock the live row first, so two people undoing the same wine cannot both
  // read the same "current" value and pop past each other.
  const live = (await client.query(
    `SELECT total_bottles, library_bottles, last_counted_at FROM product.product_inventory
      WHERE product_id = $1 AND location_id = $2
        FOR UPDATE`,
    [product_id, location_id]
  )).rows[0];

  const latest = (await client.query(
    `SELECT id, total_bottles, library_bottles, counted_at, counted_by
       FROM product.product_inventory_log
      WHERE product_id = $1 AND location_id = $2 AND company_id = $3
        AND voided_at IS NULL
      ORDER BY counted_at DESC, id DESC
      LIMIT 1`,
    [product_id, location_id, companyId]
  )).rows[0];

  // Two different nothings. A wine with no live log rows AND no counted-at is
  // one somebody has already undone back to never-counted -- pressing undo again
  // is not an error state worth a different word, it is just nothing left. A
  // figure that is set but has no history behind it is the other case: it came
  // from somewhere other than a count (an import, a transfer) and there is no
  // earlier count to go back to, which is worth saying differently.
  if (!latest && (!live || live.last_counted_at === null)) {
    throw new InventoryError(
      `There is no count left to undo for ${prod.name} at ${loc.name}.`, 404);
  }
  if (!latest) {
    throw new InventoryError(
      `The figure for ${prod.name} at ${loc.name} has no count history behind it,`
      + ' so there is nothing to go back to.', 409);
  }

  // The newest row holding a DIFFERENT figure is the count before this one.
  // Everything above it is the current count's duplicate writes.
  //
  // `counted_at_raw` is the same instant as `counted_at`, kept as text, and the
  // comparisons below use IT. This is not belt and braces -- it is a bug fix.
  // Postgres stores counted_at to the microsecond (.626720) and node-postgres
  // parses it into a JS Date, which holds milliseconds (.626). Sending that Date
  // back as a parameter therefore asks for an instant slightly EARLIER than the
  // row it came from, so `(counted_at, id) > (prev.counted_at, prev.id)` matched
  // prev's own row and the undo voided the count it was restoring.
  //
  // It had been doing that in production since the button shipped. It did no
  // damage only because the draft-save burst writes a figure two to four times,
  // so voiding the newest copy left its twins live and the log still agreed with
  // the shelf. A count written exactly once -- which is every count the Kith
  // connector records -- has no twin to save it, and would have lost the row the
  // ABC filing reconstructs from. Compare in text and the question does not arise.
  const prev = (await client.query(
    `SELECT id, total_bottles, library_bottles, counted_at, counted_at::text AS counted_at_raw,
            counted_by
       FROM product.product_inventory_log
      WHERE product_id = $1 AND location_id = $2 AND company_id = $3
        AND voided_at IS NULL
        AND (total_bottles IS DISTINCT FROM $4 OR library_bottles IS DISTINCT FROM $5)
      ORDER BY counted_at DESC, id DESC
      LIMIT 1`,
    [product_id, location_id, companyId, latest.total_bottles, latest.library_bottles]
  )).rows[0] || null;

  // The exact rows this undo would void, named once and then voided by id. With
  // prev, that is everything above it. Without prev, every live row holds the
  // same figure, so the whole live history IS that one count.
  const run = (await client.query(
    prev
      ? `SELECT l.id, l.counted_by, (l.counted_at AT TIME ZONE $6)::date AS local_day,
                u.display_name AS counted_by_name
           FROM product.product_inventory_log l
           LEFT JOIN users u ON u.id = l.counted_by
          WHERE l.product_id = $1 AND l.location_id = $2 AND l.company_id = $3
            AND l.voided_at IS NULL
            AND (l.counted_at, l.id) > ($4::timestamptz, $5::uuid)`
      : `SELECT l.id, l.counted_by, (l.counted_at AT TIME ZONE $4)::date AS local_day,
                u.display_name AS counted_by_name
           FROM product.product_inventory_log l
           LEFT JOIN users u ON u.id = l.counted_by
          WHERE l.product_id = $1 AND l.location_id = $2 AND l.company_id = $3
            AND l.voided_at IS NULL`,
    prev
      ? [product_id, location_id, companyId, prev.counted_at_raw, prev.id, timezone]
      : [product_id, location_id, companyId, timezone]
  )).rows;

  if (ownTodayOnly) {
    const today = (await client.query(
      `SELECT (NOW() AT TIME ZONE $1)::date AS d`, [timezone]
    )).rows[0].d;
    const sameDay = (d) => String(d) === String(today);

    // Checked across the WHOLE run, not just the newest row. The rows of one
    // count are milliseconds apart and practically always one person's, but a
    // figure that happens to match somebody else's earlier one would extend the
    // run back over their work, and this is the check that notices.
    const theirs = run.find((r) => String(r.counted_by) !== String(userId));
    if (theirs) {
      throw new InventoryError(
        `That count was entered by ${theirs.counted_by_name || 'somebody else'}, not by you.`
        + ` Only the person who entered a count can take it back from here —`
        + ` the Undo button on the Wine Inventory screen can undo anyone's.`, 403
      );
    }
    const older = run.find((r) => !sameDay(r.local_day));
    if (older) {
      throw new InventoryError(
        `That count was entered on ${older.local_day}, not today.`
        + ` From here you can only take back a count you entered today —`
        + ` use the Undo button on the Wine Inventory screen for an older one.`, 403
      );
    }
  }

  const del = await client.query(
    `UPDATE product.product_inventory_log
        SET voided_at = NOW(), voided_by = $2
      WHERE id = ANY($1::uuid[])`,
    [run.map((r) => r.id), userId]
  );

  if (prev) {
    // Restore the EARLIER timestamp, not NOW(). The wine has to stop looking
    // counted-today so it returns to the Uncompleted list to be counted
    // properly -- which is the whole point of undoing a wrong entry.
    await client.query(
      `UPDATE product.product_inventory
          SET total_bottles = $3, library_bottles = $4,
              last_counted_at = $5::timestamptz, last_counted_by = $6,
              -- Restoring the earlier timestamp is not enough on its own: when a
              -- wine was counted twice in one day the restored timestamp is also
              -- today, so the date arithmetic alone would keep it marked done.
              -- 25 A Souvenir hit exactly that.
              recount_requested = true
        WHERE product_id = $1 AND location_id = $2`,
      [product_id, location_id, prev.total_bottles, prev.library_bottles,
       prev.counted_at_raw, prev.counted_by]
    );
  } else {
    // Back to never-counted rather than to a zero, which would read as
    // "somebody looked and found none".
    await client.query(
      `UPDATE product.product_inventory
          SET total_bottles = 0, library_bottles = 0,
              last_counted_at = NULL, last_counted_by = NULL,
              recount_requested = true
        WHERE product_id = $1 AND location_id = $2`,
      [product_id, location_id]
    );
  }

  // is_library is deliberately NOT cleared. It is one-way by design: a wine
  // counted in the cellar stays on next month's list to be confirmed as still
  // empty, and an undo is about the figure, not about whether this is a library
  // wine at all.
  const nowTotal   = prev ? prev.total_bottles   : 0;
  const nowLibrary = prev ? prev.library_bottles : 0;

  return {
    ok: true,
    rows_voided: del.rowCount,
    product: prod.name,
    location: loc.name,
    undone: {
      ...fromTotalBottles(latest.total_bottles),
      total_bottles: latest.total_bottles,
      counted_at: latest.counted_at,
    },
    restored: prev
      ? { ...fromTotalBottles(prev.total_bottles),
          rows_view: fromTotalBottlesWithRows(prev.total_bottles),
          total_bottles: prev.total_bottles,
          counted_at: prev.counted_at }
      : null,
    now_uncounted: !prev,
    // What is on the shelf now that the bad figure is gone -- the sentence the
    // connector reads back, so nobody has to work it out from `restored`.
    on_hand: {
      ...fromTotalBottles(nowTotal),
      total_bottles: nowTotal,
      library: fromTotalBottles(nowLibrary),
    },
    cases_per_row: CASES_PER_ROW,
  };
}
