/**
 * Transfers that are recorded after the fact.
 *
 * A move used to be stamped now() in three places and nowhere else: the
 * transfer row, and the two product_inventory_log rows that keep the as-of-date
 * history honest. Recording Sunday's move on Tuesday therefore produced correct
 * figures attached to the wrong date, which is the one thing an ABC filing
 * reads. `moved_at` fixes that, and these tests pin what it is allowed to do.
 *
 * Run:
 *   node --test server/routes/inventoryTransfer.test.mjs
 *
 * Fixtures: a disposable product and two disposable locations, cleaned up in
 * after(). Locations carry the same soft-delete trigger users do, so they are
 * reused between runs rather than recreated.
 */

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { query } from '../db.js';
import { productInventoryRouter } from './productInventory.js';

const NAME = 'ZZ transfer-test wine';
const LOCS = ['ZZ transfer-test source', 'ZZ transfer-test destination'];

let base, server, companyId, userId;
let productId, fromId, toId;

async function post(path, body) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const bottlesAt = async (loc) =>
  Number((await query(
    `SELECT total_bottles FROM product.product_inventory WHERE product_id = $1 AND location_id = $2`,
    [productId, loc]
  )).rows[0]?.total_bottles ?? 0);

const logAt = async (loc) =>
  (await query(
    `SELECT total_bottles, counted_by, counted_at FROM product.product_inventory_log
      WHERE product_id = $1 AND location_id = $2 AND voided_at IS NULL
      ORDER BY counted_at DESC, id DESC`,
    [productId, loc]
  )).rows;

before(async () => {
  companyId = (await query(`SELECT id FROM companies ORDER BY created_at LIMIT 1`)).rows[0].id;
  userId = (await query(
    `SELECT u.id FROM users u JOIN user_capabilities c ON c.user_id = u.id
      WHERE u.deleted_at IS NULL AND c.capability = 'wine.inventory' LIMIT 1`
  )).rows[0].id;

  const p = await query(
    `INSERT INTO product.products (company_id, name, product_type, is_available)
     VALUES ($1, $2, 'wine', true)
     ON CONFLICT DO NOTHING RETURNING id`, [companyId, NAME]
  );
  productId = p.rows[0]?.id
    || (await query(`SELECT id FROM product.products WHERE company_id=$1 AND name=$2 LIMIT 1`,
                    [companyId, NAME])).rows[0].id;

  const ids = [];
  for (const n of LOCS) {
    const found = await query(
      `SELECT id FROM locations WHERE company_id=$1 AND name=$2 ORDER BY deleted_at NULLS FIRST LIMIT 1`,
      [companyId, n]
    );
    if (found.rows.length) {
      await query(`UPDATE locations SET deleted_at = NULL WHERE id = $1`, [found.rows[0].id]);
      ids.push(found.rows[0].id);
    } else {
      ids.push((await query(
        `INSERT INTO locations (company_id, name) VALUES ($1,$2) RETURNING id`, [companyId, n]
      )).rows[0].id);
    }
  }
  [fromId, toId] = ids;

  const app = express();
  app.use(express.json());
  // Stand in for requireAuth: these tests are about dates, not the gate.
  app.use((req, _res, next) => {
    req.companyId = companyId;
    req.userId = userId;
    req.capabilities = new Set(['wine.inventory']);
    next();
  });
  app.use('/api/products/inventory', productInventoryRouter);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await query(`DELETE FROM product.inventory_transfers WHERE product_id = $1`, [productId]);
  await query(`DELETE FROM product.product_inventory_log WHERE product_id = $1`, [productId]);
  await query(`DELETE FROM product.product_inventory WHERE product_id = $1`, [productId]);
  await query(`DELETE FROM product.products WHERE id = $1`, [productId]);
  // The trigger soft-deletes these; the next run revives them.
  await query(`DELETE FROM locations WHERE id = ANY($1::uuid[])`, [[fromId, toId]]);
  if (server) await new Promise((r) => server.close(r));
});

/** Put the source at `n` bottles with a count stamped `at`. */
async function seed(n, at) {
  await query(`DELETE FROM product.inventory_transfers WHERE product_id = $1`, [productId]);
  await query(`DELETE FROM product.product_inventory_log WHERE product_id = $1`, [productId]);
  await query(`DELETE FROM product.product_inventory WHERE product_id = $1`, [productId]);
  await query(
    `INSERT INTO product.product_inventory (product_id, location_id, company_id, total_bottles, last_counted_at, last_counted_by)
     VALUES ($1,$2,$3,$4,$5,$6)`, [productId, fromId, companyId, n, at, userId]
  );
  await query(
    `INSERT INTO product.product_inventory_log (product_id, location_id, company_id, total_bottles, counted_by, counted_at)
     VALUES ($1,$2,$3,$4,$5,$6)`, [productId, fromId, companyId, n, userId, at]
  );
}

test('no date given: still stamped now, as it always was', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36,
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.moved_at, null, 'reported as now');
  const t = (await query(`SELECT moved_at FROM product.inventory_transfers WHERE product_id=$1`, [productId])).rows[0];
  assert.ok(Date.now() - new Date(t.moved_at).getTime() < 60_000);
});

test('a past date lands on all three timestamps, not just the transfer row', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  const when = '2026-12-13T19:00:00-07:00';
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36, moved_at: when,
  });
  assert.equal(r.status, 201);
  assert.equal(new Date(r.body.moved_at).toISOString(), new Date(when).toISOString());

  const t = (await query(`SELECT moved_at FROM product.inventory_transfers WHERE product_id=$1`, [productId])).rows[0];
  assert.equal(new Date(t.moved_at).toISOString(), new Date(when).toISOString(), 'the transfer row');

  for (const [label, loc] of [['source', fromId], ['destination', toId]]) {
    const rows = await logAt(loc);
    assert.equal(new Date(rows[0].counted_at).toISOString(), new Date(when).toISOString(),
      `the ${label} log row carries the date too`);
    assert.equal(rows[0].counted_by, null, 'a move is not a count');
  }
});

test('the figures move, and the count does not override the move', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36,
    moved_at: '2026-12-13T19:00:00-07:00',
  });
  assert.equal(await bottlesAt(fromId), 64, 'source = count minus the move');
  assert.equal(await bottlesAt(toId), 36);

  // What an as-of-date snapshot would read: newest row at or before the date.
  const asOf = await query(
    `SELECT DISTINCT ON (location_id) location_id, total_bottles
       FROM product.product_inventory_log
      WHERE product_id = $1 AND counted_at <= $2 AND voided_at IS NULL
      ORDER BY location_id, counted_at DESC, id DESC`,
    [productId, '2026-12-13T23:59:59-07:00']
  );
  const src = asOf.rows.find((x) => x.location_id === fromId);
  assert.equal(Number(src.total_bottles), 64,
    'as of 13 Dec the history must show the move, not the earlier count');
});

test('a bare date is read in company time, not the server timezone', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  const tz = (await query(`SELECT timezone FROM companies WHERE id=$1`, [companyId])).rows[0].timezone;
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36,
    moved_at: '2026-12-13T19:00',
  });
  assert.equal(r.status, 201);
  const expected = (await query(`SELECT ('2026-12-13T19:00'::timestamp AT TIME ZONE $1) AS t`, [tz])).rows[0].t;
  assert.equal(new Date(r.body.moved_at).toISOString(), new Date(expected).toISOString(),
    'the host runs on UTC — a bare 7pm must not land at noon');
});

test('a future date is refused', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  const ahead = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36, moved_at: ahead,
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /future/i);
  assert.equal(await bottlesAt(fromId), 100, 'nothing moved');
});

test('a date at or before an existing count is refused, by name', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36,
    moved_at: '2026-12-13T18:00:00-07:00',       // an hour BEFORE the count
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /ZZ transfer-test source/);
  assert.match(r.body.error, /override the move/);
  assert.equal(await bottlesAt(fromId), 100, 'nothing moved');
  assert.equal(await bottlesAt(toId), 0);
});

test('nonsense is refused rather than silently becoming now', async () => {
  await seed(100, '2026-12-13T18:47:00-07:00');
  for (const bad of ['last tuesday', '2026-13-45', 'yes']) {
    const r = await post('/api/products/inventory/transfer', {
      product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36, moved_at: bad,
    });
    assert.equal(r.status, 400, `${bad} must be refused`);
  }
  assert.equal(await bottlesAt(fromId), 100, 'nothing moved');
});

test('moving more than the source holds is still refused, dated or not', async () => {
  await seed(10, '2026-12-13T18:47:00-07:00');
  const r = await post('/api/products/inventory/transfer', {
    product_id: productId, from_location_id: fromId, to_location_id: toId, bottles: 36,
    moved_at: '2026-12-13T19:00:00-07:00',
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Only 10 bottle/);
});
