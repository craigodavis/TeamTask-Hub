/**
 * A removed employee must not be able to get in. Any door.
 *
 * Until 14 Dec 2026 they could. Removing somebody soft-deletes their row
 * (`users` has a BEFORE DELETE trigger) and left `password_hash` and `pin_hash`
 * where they were, and not one sign-in query asked about `deleted_at` -- so
 * password login worked, PIN login worked, and the 90-day token they already
 * held went on working until it expired. One real former employee sat in that
 * state for two months.
 *
 * These tests drive the real routers over real HTTP against the real database.
 * Run:
 *   node --test server/routes/auth.removedUsers.test.mjs
 *
 * Fixtures: two disposable people at @example.invalid and a disposable owner.
 * They are REUSED between runs rather than recreated, because the trigger means
 * a test can never hard-delete a user -- cleanup soft-deletes them (stripping
 * the credentials, which is what removal now does anyway) and the next run
 * revives the same rows. So this suite adds three rows to `users` once, ever.
 */

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { authRouter } from './auth.js';
import { companiesRouter } from './companies.js';
import { requireAuth } from '../middleware/auth.js';
import { removeUser } from '../lib/userRemoval.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-production';

const PASSWORD = 'zz-test-password-9417';
const PIN = '4417';

const EMAILS = {
  worker: 'zz-authtest-worker@example.invalid',
  bystander: 'zz-authtest-bystander@example.invalid',
  boss: 'zz-authtest-boss@example.invalid',
};

let base; // http://127.0.0.1:<port>
let server;
let companyId;
const ids = {};

/** Revive the fixture if a previous run left it soft-deleted, else create it. */
async function ensureUser(email, { role, withPin }) {
  const pwHash = await bcrypt.hash(PASSWORD, 10);
  const pinHash = withPin ? await bcrypt.hash(PIN, 10) : null;

  const existing = await query(
    `SELECT id FROM users WHERE company_id = $1 AND email = $2
      ORDER BY deleted_at NULLS FIRST, created_at DESC LIMIT 1`,
    [companyId, email]
  );
  if (existing.rows.length) {
    const id = existing.rows[0].id;
    await query(
      `UPDATE users
          SET deleted_at = NULL, deleted_by = NULL, password_hash = $2, pin_hash = $3,
              role = $4, display_name = $5, updated_at = NOW()
        WHERE id = $1`,
      [id, pwHash, pinHash, role, 'ZZ Auth Test']
    );
    return id;
  }
  const r = await query(
    `INSERT INTO users (company_id, email, password_hash, pin_hash, display_name, role)
     VALUES ($1, $2, $3, $4, 'ZZ Auth Test', $5) RETURNING id`,
    [companyId, email, pwHash, pinHash, role]
  );
  return r.rows[0].id;
}

async function post(path, body, token) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body || {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function get(path, token) {
  const res = await fetch(base + path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function del(path, token) {
  const res = await fetch(base + path, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const c = await query(`SELECT id FROM companies ORDER BY created_at LIMIT 1`);
  companyId = c.rows[0].id;

  ids.worker = await ensureUser(EMAILS.worker, { role: 'member', withPin: true });
  ids.bystander = await ensureUser(EMAILS.bystander, { role: 'member', withPin: true });
  ids.boss = await ensureUser(EMAILS.boss, { role: 'owner', withPin: false });

  // The Team screen's remove button is gated on users.assist.
  await query(
    `INSERT INTO user_capabilities (user_id, company_id, capability)
     VALUES ($1, $2, 'users.assist') ON CONFLICT DO NOTHING`,
    [ids.boss, companyId]
  );

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/companies', requireAuth, companiesRouter);
  app.get('/probe', requireAuth, (req, res) => res.json({ ok: true, userId: req.userId }));

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const id of Object.values(ids)) {
    if (id) await removeUser(id, { companyId });
  }
  await query(`DELETE FROM user_capabilities WHERE user_id = ANY($1::uuid[])`, [Object.values(ids)]);
  if (server) await new Promise((resolve) => server.close(resolve));
});

// ---------------------------------------------------------------- baseline --

test('a live user can sign in with their password', async () => {
  const r = await post('/api/auth/login', { email: EMAILS.worker, password: PASSWORD });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, ids.worker);
  assert.ok(r.body.token);
});

test('a live user can sign in with their PIN', async () => {
  const r = await post('/api/auth/pin-login', { email: EMAILS.worker, pin: PIN });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, ids.worker);
});

// ------------------------------------------------------- the hole, by door --

test('removal shuts every door at once', async (t) => {
  // The token they are holding when the axe falls.
  const before = await post('/api/auth/login', { email: EMAILS.worker, password: PASSWORD });
  assert.equal(before.status, 200, 'precondition: they could sign in');
  const liveToken = before.body.token;
  assert.equal((await get('/probe', liveToken)).status, 200, 'precondition: token works');

  const removed = await removeUser(ids.worker, { companyId, actorUserId: ids.boss });
  assert.equal(removed, ids.worker);

  await t.test('password login is refused', async () => {
    const r = await post('/api/auth/login', { email: EMAILS.worker, password: PASSWORD });
    assert.equal(r.status, 401);
  });

  await t.test('PIN login is refused', async () => {
    const r = await post('/api/auth/pin-login', { email: EMAILS.worker, pin: PIN });
    assert.equal(r.status, 401);
  });

  await t.test('the token they already held stops working', async () => {
    const r = await get('/probe', liveToken);
    assert.equal(r.status, 401, 'a 90-day token must not outlive the account');
  });

  await t.test('/api/auth/me no longer answers for them', async () => {
    const r = await get('/api/auth/me', liveToken);
    assert.equal(r.status, 401);
  });

  await t.test('a freshly minted token for their id is refused too', async () => {
    // Belt and braces: not just "login stops issuing them" but "one is no good".
    const forged = jwt.sign({ userId: ids.worker, companyId, role: 'member' }, JWT_SECRET, {
      expiresIn: '90d',
    });
    assert.equal((await get('/probe', forged)).status, 401);
  });

  await t.test('forgot-password mints no reset link for them', async () => {
    const tokensBefore = await query(
      `SELECT COUNT(*)::int AS n FROM password_reset_tokens WHERE user_id = $1`,
      [ids.worker]
    );
    const r = await post('/api/auth/forgot-password', { email: EMAILS.worker });
    assert.equal(r.status, 200, 'still answers vaguely, as it should');
    const tokensAfter = await query(
      `SELECT COUNT(*)::int AS n FROM password_reset_tokens WHERE user_id = $1`,
      [ids.worker]
    );
    assert.equal(tokensAfter.rows[0].n, tokensBefore.rows[0].n, 'no token written');
  });

  await t.test('a reset link issued before removal is dead', async () => {
    const t0 = await query(
      `INSERT INTO password_reset_tokens (user_id, expires_at)
       VALUES ($1, NOW() + interval '1 hour') RETURNING token`,
      [ids.worker]
    );
    const r = await post('/api/auth/reset-password', {
      token: t0.rows[0].token,
      new_password: 'zz-new-password-1',
    });
    assert.equal(r.status, 400);
    await query(`DELETE FROM password_reset_tokens WHERE user_id = $1`, [ids.worker]);
  });
});

test('the credentials are gone, the row is not', async () => {
  const r = await query(
    `SELECT deleted_at, deleted_by, password_hash, pin_hash FROM users WHERE id = $1`,
    [ids.worker]
  );
  assert.equal(r.rows.length, 1, 'the row stays -- history points at it');
  assert.ok(r.rows[0].deleted_at, 'soft-deleted');
  assert.equal(r.rows[0].deleted_by, ids.boss, 'and it records who did it');
  assert.equal(r.rows[0].password_hash, null);
  assert.equal(r.rows[0].pin_hash, null);
});

/**
 * The one that matters most.
 *
 * The tests above remove people through `removeUser`, which strips the
 * credentials -- so login would fail for them even with the `deleted_at` filter
 * taken back out. That is comfort, not proof. Twenty-six accounts were already
 * removed under the old code and are sitting there soft-deleted, one of them
 * still holding a password and a PIN. This test puts a fixture in exactly that
 * state, by soft-deleting the row by hand with its credentials left where they
 * are, and proves the sign-in queries refuse it on their own.
 */
test('a row removed the old way -- credentials intact -- is still refused', async (t) => {
  // Registered before the hashes are written, so a failing assertion cannot
  // leave a working credential sitting on a dead row.
  t.after(() =>
    query(`UPDATE users SET password_hash = NULL, pin_hash = NULL WHERE id = $1`, [ids.worker])
  );
  const pwHash = await bcrypt.hash(PASSWORD, 10);
  const pinHash = await bcrypt.hash(PIN, 10);
  await query(
    `UPDATE users SET deleted_at = NOW(), password_hash = $2, pin_hash = $3 WHERE id = $1`,
    [ids.worker, pwHash, pinHash]
  );

  const live = await query(
    `SELECT (password_hash IS NOT NULL) AS pw, (pin_hash IS NOT NULL) AS pin, deleted_at
       FROM users WHERE id = $1`,
    [ids.worker]
  );
  assert.ok(live.rows[0].pw && live.rows[0].pin && live.rows[0].deleted_at, 'precondition');

  assert.equal(
    (await post('/api/auth/login', { email: EMAILS.worker, password: PASSWORD })).status,
    401,
    'the password is still right and must still be refused'
  );
  assert.equal(
    (await post('/api/auth/pin-login', { email: EMAILS.worker, pin: PIN })).status,
    401,
    'the PIN is still right and must still be refused'
  );

});

test('removing one person leaves everybody else alone', async () => {
  const r = await post('/api/auth/login', { email: EMAILS.bystander, password: PASSWORD });
  assert.equal(r.status, 200);
  const p = await post('/api/auth/pin-login', { email: EMAILS.bystander, pin: PIN });
  assert.equal(p.status, 200);
});

test('removing somebody twice is a no-op the second time', async () => {
  const again = await removeUser(ids.worker, { companyId, actorUserId: ids.bystander });
  assert.equal(again, null, 'nothing to remove');
  const r = await query(`SELECT deleted_by FROM users WHERE id = $1`, [ids.worker]);
  assert.equal(r.rows[0].deleted_by, ids.boss, 'the original remover is not overwritten');
});

// ------------------------------------------------------------ via the screen --

test('the Team screen\'s remove button goes through the same door', async () => {
  const boss = await post('/api/auth/login', { email: EMAILS.boss, password: PASSWORD });
  assert.equal(boss.status, 200);
  const bossToken = boss.body.token;

  const r = await del(`/api/companies/${companyId}/users/${ids.bystander}`, bossToken);
  assert.equal(r.status, 200);

  const after = await query(
    `SELECT deleted_at, password_hash, pin_hash FROM users WHERE id = $1`,
    [ids.bystander]
  );
  assert.ok(after.rows[0].deleted_at);
  assert.equal(after.rows[0].password_hash, null, 'the route strips credentials too');
  assert.equal(after.rows[0].pin_hash, null);

  assert.equal((await post('/api/auth/login', { email: EMAILS.bystander, password: PASSWORD })).status, 401);
  assert.equal((await post('/api/auth/pin-login', { email: EMAILS.bystander, pin: PIN })).status, 401);
});

test('a removed person cannot be removed twice through the screen either', async () => {
  const boss = await post('/api/auth/login', { email: EMAILS.boss, password: PASSWORD });
  const r = await del(`/api/companies/${companyId}/users/${ids.bystander}`, boss.body.token);
  assert.equal(r.status, 404, 'they are already gone');
});

test('an owner cannot View as a removed person', async () => {
  const boss = await post('/api/auth/login', { email: EMAILS.boss, password: PASSWORD });
  const r = await post(`/api/auth/view-as/${ids.worker}`, {}, boss.body.token);
  assert.equal(r.status, 404);
});
