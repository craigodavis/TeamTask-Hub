/**
 * Removing somebody from the company.
 *
 * `users` carries a BEFORE DELETE trigger (`soft_delete()`) that turns every
 * `DELETE FROM users` into `deleted_at = now()` and swallows the delete. That
 * is deliberate — the row is referenced all over the history (who counted what,
 * who closed which task) and hard-deleting it would tear holes in the record.
 *
 * But a soft-deleted row kept its `password_hash` and its `pin_hash`, and until
 * 14 Dec 2026 the sign-in queries did not ask about `deleted_at`. A removed
 * employee could still sign in, by password or by PIN, and their existing
 * 90-day token kept working. One real former employee was in that state for two
 * months.
 *
 * The fix that actually closes it is the `deleted_at IS NULL` filter now on
 * every sign-in query and on `requireAuth` (see routes/auth.js and
 * middleware/auth.js). This module is the second line: a removed account should
 * not be sitting there holding a usable credential at all, so that no future
 * query written without the filter can be let in by one.
 *
 * Every path that removes a user goes through here — the Team screen's remove
 * button, the Square auto-sync's nightly reconciliation, and the per-person
 * Square exclusion toggle — so there is one copy of what "removed" means.
 */

import { query as defaultQuery } from '../db.js';

/**
 * Remove users: strip their credentials, drop any outstanding password-reset
 * link, then soft-delete them.
 *
 * Order matters. The credentials are cleared while the rows are still live, so
 * the `deleted_at IS NULL` guard tells us exactly which ones we really removed;
 * the soft delete comes last.
 *
 * @param {string[]} userIds
 * @param {object}   opts
 * @param {string}   opts.companyId      scope — a user is only ever removed from their own company
 * @param {string?}  opts.actorUserId    who did it, recorded in `deleted_by`
 * @param {Function} [opts.q]            query function (pass a transaction client's)
 * @returns {Promise<string[]>} the ids actually removed (already-removed ids are not repeated)
 */
export async function removeUsers(userIds, { companyId, actorUserId = null, q = defaultQuery } = {}) {
  const ids = (Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean);
  if (!ids.length) return [];
  if (!companyId) throw new Error('removeUsers: companyId is required');

  // Credentials first, while the rows are still live. `deleted_at IS NULL`
  // makes this idempotent: removing somebody twice returns nothing the second
  // time rather than re-stamping deleted_by.
  const cleared = await q(
    `UPDATE users
        SET password_hash = NULL,
            pin_hash      = NULL,
            deleted_by    = COALESCE($3, deleted_by),
            updated_at    = NOW()
      WHERE id = ANY($1::uuid[])
        AND company_id = $2
        AND deleted_at IS NULL
      RETURNING id`,
    [ids, companyId, actorUserId]
  );
  const removed = cleared.rows.map((r) => r.id);
  if (!removed.length) return [];

  // A reset link outlives the account otherwise, and it sets a password_hash.
  await q(`DELETE FROM password_reset_tokens WHERE user_id = ANY($1::uuid[])`, [removed]);

  // The trigger turns this into `deleted_at = now()`.
  await q(`DELETE FROM users WHERE id = ANY($1::uuid[]) AND company_id = $2`, [removed, companyId]);

  return removed;
}

/** One user, by id. Same rules. */
export async function removeUser(userId, opts) {
  const removed = await removeUsers([userId], opts);
  return removed[0] || null;
}
