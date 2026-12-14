/**
 * Wine inventory ops — the rules, tested against the real database.
 *
 * These are integration tests on purpose. Every rule here is a SQL predicate --
 * the contiguous run, the day boundary in the store's timezone, voided_at rather
 * than DELETE -- and a mock would only prove that the mock agrees with itself.
 *
 * TeamHub has one database, so "integration" means production. So every row
 * these tests touch is their own: a disposable wine, two disposable locations
 * and two disposable people, all named ZZ and all removed in after(). No real
 * wine, location or count is read or written, and a failure part-way still
 * cleans up.
 *
 *   node --test server/lib/wineInventoryOps.test.mjs
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { query, pool } from '../db.js';
import { recordCount, undoCount, InventoryError } from './wineInventoryOps.js';

const TAG = 'ZZ undo-test';
const fx = {};

/** Run one op in its own transaction, the way both real callers do. */
async function inTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const liveLog = () => query(
  `SELECT id, total_bottles, library_bottles, counted_by, counted_at, voided_at, voided_by
     FROM product.product_inventory_log
    WHERE product_id = $1 AND location_id = $2
    ORDER BY counted_at, id`,
  [fx.product, fx.normal]
);
const liveRow = () => query(
  `SELECT total_bottles, library_bottles, last_counted_at, last_counted_by, recount_requested
     FROM product.product_inventory WHERE product_id = $1 AND location_id = $2`,
  [fx.product, fx.normal]
);

/** Wipe counts between cases so each test starts from nothing. */
async function clearCounts() {
  await query(`DELETE FROM product.product_inventory_log WHERE product_id = $1`, [fx.product]);
  await query(`DELETE FROM product.product_inventory     WHERE product_id = $1`, [fx.product]);
}

before(async () => {
  fx.company = (await query(`SELECT id FROM companies ORDER BY created_at LIMIT 1`)).rows[0].id;

  fx.product = (await query(
    `INSERT INTO product.products (company_id, name) VALUES ($1, $2) RETURNING id`,
    [fx.company, `${TAG} wine`]
  )).rows[0].id;

  fx.normal = (await query(
    `INSERT INTO locations (company_id, name, allows_library) VALUES ($1, $2, false) RETURNING id`,
    [fx.company, `${TAG} normal`]
  )).rows[0].id;

  fx.library = (await query(
    `INSERT INTO locations (company_id, name, allows_library) VALUES ($1, $2, true) RETURNING id`,
    [fx.company, `${TAG} library`]
  )).rows[0].id;

  fx.me = (await query(
    `INSERT INTO users (company_id, email, display_name, role)
     VALUES ($1, $2, $3, 'member') RETURNING id`,
    [fx.company, 'zz-undo-me@example.invalid', `${TAG} me`]
  )).rows[0].id;

  fx.other = (await query(
    `INSERT INTO users (company_id, email, display_name, role)
     VALUES ($1, $2, $3, 'member') RETURNING id`,
    [fx.company, 'zz-undo-other@example.invalid', `${TAG} someone else`]
  )).rows[0].id;
});

after(async () => {
  if (fx.product) {
    await query(`DELETE FROM product.product_inventory_log WHERE product_id = $1`, [fx.product]);
    await query(`DELETE FROM product.product_inventory     WHERE product_id = $1`, [fx.product]);
    await query(`DELETE FROM product.products              WHERE id = $1`,         [fx.product]);
  }
  for (const id of [fx.normal, fx.library]) {
    if (id) await query(`DELETE FROM locations WHERE id = $1`, [id]);
  }
  for (const id of [fx.me, fx.other]) {
    if (id) {
      await query(`DELETE FROM user_capabilities WHERE user_id = $1`, [id]);
      await query(`DELETE FROM users             WHERE id = $1`,      [id]);
    }
  }
  await pool.end();
});

// ── Recording ───────────────────────────────────────────────────────────────

test('library bottles are refused where the location does not hold library stock', async () => {
  await clearCounts();
  await assert.rejects(
    () => recordCount({
      companyId: fx.company, userId: fx.me,
      product_id: fx.product, location_id: fx.normal,
      cases: 1, bottles: 0, library_cases: 1, library_bottles: 0,
    }),
    (err) => err instanceof InventoryError
          && err.status === 400
          && /does not hold library stock/.test(err.message)
  );
  assert.equal((await liveLog()).rowCount, 0, 'a refusal must not write a log row');
});

test('library bottles are accepted where the location does hold them', async () => {
  const r = await recordCount({
    companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.library,
    cases: 2, bottles: 0, library_cases: 1, library_bottles: 1,
  });
  assert.equal(r.cases, 2);
  assert.equal(r.library.cases, 1);
  assert.equal(r.library.bottles, 1);
});

test('a wine that is not ours is refused', async () => {
  await assert.rejects(
    () => recordCount({
      companyId: fx.company, userId: fx.me,
      product_id: '00000000-0000-0000-0000-000000000000',
      location_id: fx.normal, cases: 1, bottles: 0,
    }),
    (err) => err instanceof InventoryError && err.status === 404 && /No such wine/.test(err.message)
  );
});

// ── Undo: what the connector may take back ──────────────────────────────────

test('your own count, entered today: undone, and the previous figure comes back', async () => {
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 5, bottles: 0 });
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 3, bottles: 2 });

  const r = await inTx((client) => undoCount({
    client, companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
  }));

  assert.equal(r.rows_voided, 1);
  assert.equal(r.undone.cases, 3, 'the figure discarded');
  assert.equal(r.undone.bottles, 2);
  assert.equal(r.restored.cases, 5, 'the figure before it');
  assert.equal(r.now_uncounted, false);
  assert.equal(r.on_hand.cases, 5, 'what is on the shelf now');
  assert.equal(r.on_hand.bottles, 0);
  assert.equal(r.product, `${TAG} wine`);
  assert.equal(r.location, `${TAG} normal`);

  const row = (await liveRow()).rows[0];
  assert.equal(row.total_bottles, 60);
  assert.equal(row.recount_requested, true, 'it must come back to be counted again');
});

test('the restored count keeps its own log row — the ABC filing invariant', async () => {
  // THE REGRESSION TEST. The predicate used to be given prev.counted_at as a JS
  // Date, truncated from microseconds to milliseconds, so it asked for an instant
  // just before prev and voided prev's own row along with the bad one. Here the
  // bad count is a single row and so is the good one: nothing masks it.
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 6, bottles: 0 });
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 1, bottles: 1 });

  const r = await inTx((client) => undoCount({
    client, companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
  }));
  assert.equal(r.rows_voided, 1, 'only the bad count');

  const rows = (await liveLog()).rows;
  const live = rows.filter((x) => x.voided_at === null);
  assert.equal(live.length, 1);
  assert.equal(live[0].total_bottles, 72, 'the figure now on the shelf is still in the log');
  const row = (await liveRow()).rows[0];
  assert.equal(
    new Date(row.last_counted_at).getTime(),
    new Date(live[0].counted_at).getTime(),
    'and the live row points at that same count'
  );
});

test('one count is one undo, however many rows the card wrote', async () => {
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 5, bottles: 0 });
  // The draft-save burst: same figure, three rows, milliseconds apart.
  for (let i = 0; i < 3; i++) {
    await recordCount({ companyId: fx.company, userId: fx.me,
      product_id: fx.product, location_id: fx.normal, cases: 9, bottles: 0 });
  }
  const r = await inTx((client) => undoCount({
    client, companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
  }));
  assert.equal(r.rows_voided, 3, 'the whole contiguous run, not one row of it');
  assert.equal(r.restored.cases, 5);
});

test('rows are voided, never deleted, and carry who voided them', async () => {
  const rows = (await liveLog()).rows;
  const voided = rows.filter((r) => r.voided_at !== null);
  assert.ok(rows.length >= 4, 'every row written is still on record');
  assert.equal(voided.length, 3);
  for (const v of voided) assert.equal(v.voided_by, fx.me);
});

test('your own count from a previous day is refused, and nothing is voided', async () => {
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 4, bottles: 0 });
  await query(
    `UPDATE product.product_inventory_log SET counted_at = NOW() - interval '2 days'
      WHERE product_id = $1 AND location_id = $2`, [fx.product, fx.normal]);

  await assert.rejects(
    () => inTx((client) => undoCount({
      client, companyId: fx.company, userId: fx.me,
      product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
    })),
    (err) => err instanceof InventoryError && err.status === 403
          && /not today/.test(err.message)
          && /Wine Inventory screen/.test(err.message)
  );
  assert.equal((await liveLog()).rows.filter((r) => r.voided_at).length, 0);
});

test('somebody else\'s count is refused, by name, and nothing is voided', async () => {
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.other,
    product_id: fx.product, location_id: fx.normal, cases: 7, bottles: 0 });

  await assert.rejects(
    () => inTx((client) => undoCount({
      client, companyId: fx.company, userId: fx.me,
      product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
    })),
    (err) => err instanceof InventoryError && err.status === 403
          && err.message.includes(`${TAG} someone else`)
          && /Wine Inventory screen/.test(err.message)
  );
  assert.equal((await liveLog()).rows.filter((r) => r.voided_at).length, 0);
});

// ── Undo: what the screen may take back ─────────────────────────────────────

test('the screen is not restricted: it undoes an older count by somebody else', async () => {
  // Same state the two refusals above were given: not mine, not today.
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.other,
    product_id: fx.product, location_id: fx.normal, cases: 7, bottles: 0 });
  await query(
    `UPDATE product.product_inventory_log SET counted_at = NOW() - interval '5 days'
      WHERE product_id = $1 AND location_id = $2`, [fx.product, fx.normal]);

  const r = await inTx((client) => undoCount({
    client, companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal,   // no ownTodayOnly
  }));
  assert.equal(r.rows_voided, 1);
  assert.equal(r.now_uncounted, true, 'nothing behind it, so back to never counted');
  assert.equal(r.on_hand.cases, 0);

  const row = (await liveRow()).rows[0];
  assert.equal(row.last_counted_at, null, 'never counted, not counted-as-zero');
  assert.equal(row.recount_requested, true);
});

// ── Retired locations ───────────────────────────────────────────────────────

test('a retired location is not somewhere a count can be recorded or undone', async () => {
  // locations carries a BEFORE DELETE trigger that turns a delete into
  // deleted_at, so "removed" locations are still rows. Every list in the app
  // filters them; these lookups have to as well, or a count goes somewhere
  // nobody will look again.
  await clearCounts();
  await recordCount({ companyId: fx.company, userId: fx.me,
    product_id: fx.product, location_id: fx.normal, cases: 2, bottles: 0 });
  await query(`UPDATE locations SET deleted_at = NOW() WHERE id = $1`, [fx.normal]);
  try {
    await assert.rejects(
      () => recordCount({ companyId: fx.company, userId: fx.me,
        product_id: fx.product, location_id: fx.normal, cases: 3, bottles: 0 }),
      (err) => err instanceof InventoryError && err.status === 404
            && /No such location/.test(err.message)
    );
    await assert.rejects(
      () => inTx((client) => undoCount({
        client, companyId: fx.company, userId: fx.me,
        product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
      })),
      (err) => err instanceof InventoryError && err.status === 404
            && /No such location/.test(err.message)
    );
  } finally {
    await query(`UPDATE locations SET deleted_at = NULL WHERE id = $1`, [fx.normal]);
  }
});

// ── Undo: the edges ─────────────────────────────────────────────────────────

test('nothing to undo is a 404, not a crash', async () => {
  await clearCounts();
  await assert.rejects(
    () => inTx((client) => undoCount({
      client, companyId: fx.company, userId: fx.me,
      product_id: fx.product, location_id: fx.normal, ownTodayOnly: true,
    })),
    (err) => err instanceof InventoryError && err.status === 404
          && /no count left to undo/.test(err.message)
  );
});

test('a missing id is the caller\'s fault, not a 500', async () => {
  await assert.rejects(
    () => inTx((client) => undoCount({
      client, companyId: fx.company, userId: fx.me, location_id: fx.normal,
    })),
    (err) => err instanceof InventoryError && err.status === 400
  );
});
