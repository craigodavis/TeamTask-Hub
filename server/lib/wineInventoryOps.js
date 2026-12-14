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
    `SELECT name, allows_library FROM locations WHERE id = $1 AND company_id = $2`,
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
