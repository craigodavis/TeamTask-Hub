/**
 * TeamHub's connector door — POST /api/mcp
 *
 * The missing half of the Kith connector. CONNECTOR.md's "Not done yet" named
 * it exactly: *"`teamhub` is already a valid grant and has no endpoint, so
 * granting it today offers nothing. The relay needs no changes for it — only a
 * `/api/mcp` on TeamHub's side and `TEAMHUB_MCP_URL`."* This is that endpoint.
 *
 * Kith is the only authorization server. An employee adds Kith's connector in
 * Claude, signs in as themselves, and Kith relays the call here with the bearer
 * it minted. Kith and TeamHub share one Postgres, so this verifies the token
 * ITSELF rather than trusting the relay — this endpoint is reachable from the
 * internet, so "Kith already checked" is not something TeamHub can know.
 *
 * This is NOT the read-only /mcp/<MCP_PATH_SECRET> door in routes/mcpDb.js.
 * That one is guarded by an unguessable URL and is all of one person's read
 * access; it stays exactly as it is. Vintly retired its equivalent on
 * 2026-12-06 once this shape existed. The two differ in the only way that
 * matters here: this one knows who is asking.
 *
 * What a caller may do is decided by their TeamHub capabilities, re-read from
 * the database at the moment of the call. Not by the token, and not by the
 * grant. A token minted in January must not still grant January's permissions:
 * revoke wine.inventory on the Users screen and the next tool call reflects it,
 * with nothing to revoke here.
 */

import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { query, pool } from '../db.js';
import { recordCount, undoCount, InventoryError } from '../lib/wineInventoryOps.js';
import { fromTotalBottles, CASE_SIZE } from '../lib/wineInventory.js';

export const mcpConnectorRouter = express.Router();

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const text = (v) => ({
  content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }],
});

/**
 * Who is calling, and what may they do.
 *
 * Three facts, all read here, none taken on trust from the relay:
 *   - the token is live, unexpired, unrevoked      kith.oauth_tokens
 *   - the person still exists                      teamtask_hub.users
 *   - somebody granted them TeamHub                kith.connector_grants
 *
 * Capabilities are read in the same breath, so authority is always as of now.
 *
 * Wrapped because the kith tables may not exist on a host where Kith's
 * migrations 104/106 have not been applied. A missing table is "no access",
 * not a 500, and must never be able to affect the read-only door.
 */
async function callerFromBearer(req) {
  const hdr = req.headers.authorization || '';
  if (!hdr.startsWith('Bearer ')) return null;
  const token = hdr.slice(7).trim();
  if (!token) return null;

  try {
    const { rows } = await query(
      `SELECT t.user_id, t.company_id, u.display_name, u.email, u.role,
              COALESCE(
                (SELECT array_agg(c.capability)
                   FROM teamtask_hub.user_capabilities c
                  WHERE c.user_id = t.user_id AND c.company_id = t.company_id),
                '{}'
              ) AS capabilities
         FROM kith.oauth_tokens t
         JOIN teamtask_hub.users u
           ON u.id = t.user_id AND u.deleted_at IS NULL
         JOIN kith.connector_grants g
           ON g.user_id = t.user_id AND g.company_id = t.company_id
          AND g.app = 'teamhub' AND g.revoked_at IS NULL
        WHERE t.access_token_hash = $1
          AND t.revoked_at IS NULL
          AND t.expires_at > NOW()`,
      [sha256(token)]
    );
    if (!rows[0]) return null;
    return { ...rows[0], capabilities: new Set(rows[0].capabilities || []) };
  } catch (e) {
    console.warn('[mcp-connector] bearer check unavailable:', e.message);
    return null;
  }
}

/**
 * Two gates, not one — the shape Kith's connector settled on.
 *
 * A tool the caller's capabilities do not cover is left out of tools/list AND
 * refused inside the call. The filtering is for the model, which uses a short
 * list of relevant tools far better than a long list of mostly-forbidden ones.
 * The refusal is the control: a tool name is a string a client may send without
 * ever having asked for a list.
 *
 * A description is not a permission. "Inventory managers only" written into a
 * tool description is text a language model reads and may be argued out of.
 */
/**
 * Which midnight counts as midnight.
 *
 * Read from the company row so this rule cannot drift from the rest of the app,
 * which already asks the same question for the counted-today column. Kindred's
 * row says `America/Denver`; Caldwell keeps Mountain time, so that and
 * `America/Boise` are the same offset and the same DST dates -- the stored value
 * is used, and the name differing from the valley's is not a bug.
 *
 * The fallback is NOT UTC. An unset timezone with a UTC fallback would put the
 * day boundary at 5pm local, so an evening count would be "yesterday" and could
 * not be taken back by the person who just made it.
 */
async function dayBoundaryZone(companyId) {
  const r = await query(`SELECT timezone FROM companies WHERE id = $1`, [companyId]);
  return r.rows[0]?.timezone || 'America/Boise';
}

function buildServer(who) {
  const server = new McpServer({ name: 'teamhub', version: '1.0.0' });
  const can = (cap) => who.capabilities.has(cap);

  const guard = (cap, handler) => async (args) => {
    // Belt and braces. Registration below is already conditional, so an
    // ungranted tool is not merely hidden -- it does not exist to be called,
    // and the SDK answers "tool not found". This check is what keeps that true
    // if a later tool is ever registered unconditionally, and it reads the row
    // fetched at the start of THIS request, not the token.
    if (!can(cap)) return text(`You do not have permission to do that in TeamHub (needs ${cap}).`);
    try {
      return await handler(args);
    } catch (err) {
      // An InventoryError is a rule the caller broke and can act on; anything
      // else is ours and should not be dressed up as advice.
      if (err instanceof InventoryError) return text(`Refused: ${err.message}`);
      console.error('[mcp-connector] tool failed:', err);
      return text('That failed inside TeamHub. Nothing was written.');
    }
  };

  // ── Everyone with the grant ────────────────────────────────────────────────
  server.registerTool('whoami', {
    description: 'Who TeamHub thinks you are, and what you are allowed to do here.',
    inputSchema: {},
  }, async () => text({
    name: who.display_name,
    email: who.email,
    role: who.role,
    capabilities: [...who.capabilities].sort(),
    can_count_wine: can('wine.inventory'),
  }));

  // ── Reading inventory: wine.inventory ──────────────────────────────────────
  if (can('wine.inventory')) {
    server.registerTool('list_wine_locations', {
      description: 'Places wine inventory is counted, with whether each holds library stock.',
      inputSchema: {},
    }, guard('wine.inventory', async () => {
      const { rows } = await query(
        // deleted_at IS NULL, like every other list in the app. Without it a
        // retired location is still offered here, and counting into one writes a
        // figure nobody will ever see again.
        `SELECT id, name, allows_library, is_library_only
           FROM locations WHERE company_id = $1 AND deleted_at IS NULL
          ORDER BY name`,
        [who.company_id]
      );
      return text(rows);
    }));

    server.registerTool('find_wine', {
      description:
        'Find wines by name fragment. Returns each wine with its current count at every location, ' +
        'so you can confirm you have the right one before recording anything.',
      inputSchema: {
        query: z.string().describe('part of the wine name, e.g. "mama" or "into the mystic"'),
      },
    }, guard('wine.inventory', async ({ query: q }) => {
      const { rows } = await query(
        `SELECT p.id, p.name, p.vintage, p.varietal,
                COALESCE(json_agg(
                  json_build_object(
                    'location', l.name,
                    'location_id', l.id,
                    'bottles', pi.total_bottles,
                    'library_bottles', pi.library_bottles,
                    'last_counted_at', pi.last_counted_at,
                    'last_counted_by', cu.display_name
                  ) ORDER BY l.name
                ) FILTER (WHERE l.id IS NOT NULL), '[]') AS stock
           FROM product.products p
           LEFT JOIN product.product_inventory pi ON pi.product_id = p.id
           LEFT JOIN locations l ON l.id = pi.location_id
           LEFT JOIN teamtask_hub.users cu ON cu.id = pi.last_counted_by
          WHERE p.company_id = $1 AND p.is_archived = false AND p.name ILIKE $2
          GROUP BY p.id, p.name, p.vintage, p.varietal
          ORDER BY p.name LIMIT 25`,
        [who.company_id, `%${q}%`]
      );
      // Bottles are what the database stores; cases are what people count in.
      const shaped = rows.map((r) => ({
        ...r,
        stock: (r.stock || []).map((s) => ({
          ...s,
          ...(s.bottles == null ? { counted: false } : fromTotalBottles(s.bottles)),
        })),
      }));
      return text({ case_size: CASE_SIZE, wines: shaped });
    }));

    // ── Writing: the point of the exercise ───────────────────────────────────
    server.registerTool('record_wine_count', {
      description:
        'Record a physical count of one wine at one location. This REPLACES the current figure ' +
        'and is attributed to you. Confirm the wine, the location and the numbers with the person ' +
        'before calling it — find_wine shows what is on record now. ' +
        'DURING A COUNTING SESSION, KEEP THE RUNNING TALLY YOURSELF and call this once per wine, ' +
        'with the final figure only. If they add to a wine ("another two cases of that one") or ' +
        'correct themselves ("no, make it 14"), work out the new total and submit THAT — do not ' +
        'file each step and undo it. Every call replaces the figure and writes a log row the ABC ' +
        'filing reads, so a count that was typed three times reads as three counts.',
      inputSchema: {
        product_id:  z.string().describe('the wine id from find_wine'),
        location_id: z.string().describe('the location id from list_wine_locations or find_wine'),
        cases:       z.number().int().min(0).describe('full cases counted (12 bottles each)'),
        bottles:     z.number().int().min(0).describe('loose bottles beyond the full cases'),
        library_cases:   z.number().int().min(0).optional()
          .describe('library cases, only where the location holds library stock'),
        library_bottles: z.number().int().min(0).optional(),
      },
    }, guard('wine.inventory', async (args) => {
      const result = await recordCount({
        companyId: who.company_id,
        userId: who.user_id,
        ...args,
      });
      return text({
        recorded: true,
        ...result,
        counted_by: who.display_name,
        // Says undo exists without inviting it. Recording a corrected figure is
        // NOT the same thing: undo voids the bad rows and restores the previous
        // count, which is what keeps the ABC filing's as-of-date reconstruction
        // honest, while a fresh count layers another figure on top.
        note: 'This replaced the previous figure. If it was wrong, undo_wine_count '
            + 'takes it back (yours, today only) and puts the previous count back; '
            + 'for anything older, Undo on the Wine Inventory screen. Recording a '
            + 'corrected figure instead does not do the same thing.',
      });
    }));

    server.registerTool('undo_wine_count', {
      description:
        'LAST RESORT, for a count that has already been submitted. Takes back the last count you '
        + 'recorded for one wine at one location and puts the previous figure back. Only your own '
        + 'counts, and only ones entered today — anything else is refused and has to be undone with '
        + 'the Undo button on the Wine Inventory screen. Do NOT use this to adjust a count mid-session: '
        + 'keep the running tally and submit the final figure once. Use it when a figure was already '
        + 'filed and is wrong — the wrong wine, the wrong location, a mistyped number.',
      inputSchema: {
        product_id:  z.string().describe('the wine id from find_wine'),
        location_id: z.string().describe('the location id from list_wine_locations or find_wine'),
      },
    }, guard('wine.inventory', async ({ product_id, location_id }) => {
      // The transaction lives here because undoCount deliberately does not own
      // one: it runs SELECT ... FOR UPDATE on the client it is given, so the
      // lock has to be held by whoever opened the transaction.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await undoCount({
          client,
          companyId: who.company_id,
          userId: who.user_id,
          product_id,
          location_id,
          // The whole difference between this caller and the screen. See undoCount.
          ownTodayOnly: true,
          timezone: await dayBoundaryZone(who.company_id),
        });
        await client.query('COMMIT');
        return text({
          undone: true,
          product: result.product,
          location: result.location,
          discarded: result.undone,
          on_hand: result.on_hand,
          now_uncounted: result.now_uncounted,
          rows_voided: result.rows_voided,
          note: result.now_uncounted
            ? `${result.product} is back to never counted at ${result.location}, and is on the `
              + 'Uncompleted list to be counted.'
            : `${result.product} is back to ${result.on_hand.cases} cases and `
              + `${result.on_hand.bottles} bottles at ${result.location}, and is on the `
              + 'Uncompleted list to be counted again.',
        });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }));
  }

  // ── Area winery sales: wine.market (owners and managers) ───────────────────
  // Other wineries' public ISP ABC reports, loaded by
  // scripts/import-abc-market.mjs. Read-only. Same table and the same grant as
  // GET /api/abc/market.
  if (can('wine.market')) {
    const marketWhere = ({ winery, from_year, to_year }, params) => {
      const where = ['company_id = $1'];
      if (winery) { params.push(`%${winery}%`); where.push(`organization ILIKE $${params.length}`); }
      if (from_year) { params.push(`${from_year}-01-01`); where.push(`period_month >= $${params.length}::date`); }
      if (to_year) { params.push(`${to_year}-12-01`); where.push(`period_month <= $${params.length}::date`); }
      return where.join(' AND ');
    };
    const marketArgs = {
      winery: z.string().optional()
        .describe('part of a winery name, e.g. "koenig"; omit for every tracked winery'),
      from_year: z.number().int().optional().describe('first year to include, e.g. 2023'),
      to_year: z.number().int().optional().describe('last year to include'),
    };
    const marketNote =
      'Wine gallons self-reported to Idaho State Police ABC; not dollars. One 9-litre case is about '
      + '2.38 gallons. Fujishin files one combined report for Fujishin Estate and Free Dog Wines. '
      + 'Kindred files as Davis Family Winery (Kindred Vineyards, LLC). '
      + 'The current year is partial: see months_reported. '
      + 'wine_added = production + purchases (the "Purchases/In-State Production Transfer" line). '
      + 'Use wine_added, never production alone, for how much wine a winery brought in: wineries '
      + 'report bottled wine on either line, so a zero production does not mean no wine was made. '
      + 'It is wine added to inventory in that period, not that year\'s harvest, and the purchases '
      + 'line can include finished wine bought from others. Some wineries book a whole year in one '
      + 'month (Koenig in December). Figures are kept exactly as filed, typos included: Ste Chapelle '
      + 'filed March 2023 production as 11,554,378 (evidently 11,554.378) and reversed it in April 2023 '
      + 'as 11,542,823 of sales_retail, so ignore those two lines and its 2023 retail and wine_added totals.';

    server.registerTool('area_winery_sales', {
      description:
        'Competitor / area winery sales: yearly wine-gallon totals per winery from their public '
        + 'Idaho ABC monthly reports -- sales to consumers (direct/tasting room), to in-state and '
        + 'out-of-state wholesalers, and to Idaho retailers -- plus wine_added, the wine each one '
        + 'brought into inventory (production and purchases/transfers combined). Tracked: Huston, Parma Ridge, Koenig, '
        + 'Scoria, Famici, Fujishin, Dunning, Hells Canyon, Williamson (Williamson Orchards Inc), '
        + 'Ste Chapelle (Saint Chapelle; search "chapelle"), Sawtooth Winery, Veer, Vale Wine Co & Hat Ranch '
        + '(one combined report), Telaya, Split Rail, and Kindred itself (reported as '
        + '"Davis Family Winery (Kindred Vineyards, LLC)") for comparison.',
      inputSchema: marketArgs,
    }, guard('wine.market', async (args) => {
      const params = [who.company_id];
      const where = marketWhere(args, params);
      const { rows } = await query(
        `SELECT organization AS winery, license_ids, EXTRACT(YEAR FROM period_month)::int AS year,
                COUNT(*)::int AS months_reported,
                to_char(MAX(period_month), 'YYYY-MM') AS latest_month,
                SUM(sales_consumers)::float AS sales_consumers,
                SUM(sales_instate_wholesale)::float AS sales_instate_wholesale,
                SUM(sales_outofstate_wholesale)::float AS sales_outofstate_wholesale,
                SUM(sales_retail)::float AS sales_retail,
                SUM(production + purchases)::float AS wine_added,
                SUM(production)::float AS production,
                SUM(purchases)::float AS purchases
           FROM abc_market_reports WHERE ${where}
          GROUP BY organization, license_ids, year
          ORDER BY organization, year DESC`, params);
      return text({ note: marketNote, years: rows });
    }));

    server.registerTool('area_winery_monthly', {
      description:
        'Competitor / area winery sales month by month: every line of each winery\'s public Idaho '
        + 'ABC report (inventory, production, purchases/transfers, samples, each sales channel), plus '
        + 'wine_added (production and purchases combined), in wine gallons. Use '
        + 'area_winery_sales for yearly totals.',
      inputSchema: marketArgs,
    }, guard('wine.market', async (args) => {
      const params = [who.company_id];
      const where = marketWhere(args, params);
      const { rows } = await query(
        `SELECT organization AS winery, to_char(period_month, 'YYYY-MM') AS month,
                beginning_inventory::float, purchases::float, production::float,
                (production + purchases)::float AS wine_added,
                spoilage_samples::float, sales_instate_wholesale::float,
                sales_outofstate_wholesale::float, sales_retail::float, sales_consumers::float,
                returned_product::float, ending_inventory::float,
                'https://apps.isp.idaho.gov/AbcReporting/bwReport/' || isp_report_id AS source
           FROM abc_market_reports WHERE ${where}
          ORDER BY organization, period_month DESC`, params);
      return text({ note: marketNote, months: rows });
    }));
  }

  return server;
}

mcpConnectorRouter.post('/', async (req, res) => {
  const who = await callerFromBearer(req);
  // One answer for every reason — bad token, expired, revoked, no grant.
  // Telling them which would be telling them about tokens they do not hold.
  if (!who) {
    return res.status(401).json({ error: 'Not signed in, or not granted TeamHub access' });
  }
  try {
    const server = buildServer(who);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[mcp-connector] serve failed:', err);
    if (!res.headersSent) res.status(500).json({ error: 'MCP request failed' });
  }
});

// Stateless by design: there is no session to resume, so there is nothing for
// GET or DELETE to do. Saying so beats a 404 that looks like a wrong URL.
mcpConnectorRouter.get('/', (req, res) =>
  res.status(405).json({ error: 'POST only (stateless MCP)' }));
mcpConnectorRouter.delete('/', (req, res) =>
  res.status(405).json({ error: 'POST only (stateless MCP)' }));
