/**
 * Product MDS routes — /api/products
 *
 * Phase 1: read-only list + detail (C7 data).
 * Phase 2+: create, update, sync to C7/Square.
 */

import express from 'express';
import multer from 'multer';
import path from 'path';
import { pool, query } from '../db.js';
import { requireAuth, requireCapability } from '../middleware/auth.js';
import { runCatalogSync, getLastSyncJob } from '../lib/squareCatalogSync.js';
import { defaultVariantSku, isGlassVolume } from '../lib/skuNomenclature.js';
import { MEDIA_DIR, generateVariants, safeBase } from '../lib/mediaVariants.js';

const router = express.Router();
const appSchema = process.env.DB_SCHEMA || 'teamtask_hub';

// Every handler uses pool.connect() so we can set search_path across both schemas.
async function withConn(fn) {
  const client = await pool.connect();
  try {
    await client.query(`SET search_path TO product, ${appSchema}`);
    return await fn(client);
  } finally {
    client.release();
  }
}

function cid(req) { return req.companyId; }

// ── GET /api/products ─────────────────────────────────────────────────────────
// Query params: vintage, varietal, wine_style, available (true/false),
//               archived (true/false, default false), search, limit, offset
router.get('/', requireAuth, async (req, res) => {
  try {
    const {
      vintage, varietal, wine_style, available, active, product_type,
      archived = 'false', search,
      limit = 50, offset = 0,
    } = req.query;

    const conditions = ['p.company_id = $1'];
    const params = [cid(req)];
    const add = (sql, val) => { params.push(val); conditions.push(`${sql} $${params.length}`); };

    if (archived !== 'true') conditions.push('p.is_archived = false');
    if (vintage)      add('p.vintage =',       parseInt(vintage, 10));
    if (varietal)     add('p.varietal ILIKE',  `%${varietal}%`);
    if (wine_style)   add('p.wine_style =',    wine_style);
    if (product_type) add('p.product_type =',  product_type);
    if (available !== undefined) add('p.is_available =', available === 'true');
    if (active !== undefined)    add('p.is_active =',    active === 'true');
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(p.name ILIKE $${params.length} OR p.varietal ILIKE $${params.length})`);
    }

    const where = conditions.join(' AND ');
    params.push(parseInt(limit, 10), parseInt(offset, 10));
    const limitPh  = `$${params.length - 1}`;
    const offsetPh = `$${params.length}`;

    const result = await withConn((client) => client.query(
      `SELECT
         p.id, p.name, p.vintage, p.varietal, p.wine_style, p.appellation,
         p.region, p.alcohol_pct, p.is_active, p.is_library, p.is_available, p.is_web_available, p.is_archived, p.product_type,
         p.display_order, p.images, p.created_at, p.updated_at,
         c7.c7_product_id, c7.c7_handle, c7.teaser,
         -- variant summary
         (SELECT COUNT(*) FROM product.product_variants v WHERE v.product_id = p.id) AS variant_count,
         -- The bottle, not the cheapest variant. MIN() alone returned the 5oz
         -- glass pour on every wine that has one, which is not the price
         -- anyone means when they look at a product.
         (SELECT v.price_cents FROM product.product_variants v
           WHERE v.product_id = p.id AND v.is_available = true AND NOT v.is_glass
           ORDER BY v.is_default DESC, v.ordinal, v.price_cents DESC
           LIMIT 1) AS bottle_price_cents,
         (SELECT MIN(v.price_cents) FROM product.product_variants v
           WHERE v.product_id = p.id AND v.is_available = true AND v.is_glass) AS glass_price_cents,
         -- kept as a fallback for a product that is somehow glass-only
         (SELECT MIN(v.price_cents) FROM product.product_variants v WHERE v.product_id = p.id AND v.is_available = true) AS min_price_cents,
         -- sync status
         (SELECT s.needs_push FROM product.sync_status s WHERE s.product_id = p.id AND s.system = 'commerce7') AS c7_needs_push,
         (SELECT s.sync_error FROM product.sync_status s WHERE s.product_id = p.id AND s.system = 'commerce7') AS c7_sync_error,
         (SELECT s.last_synced_at FROM product.sync_status s WHERE s.product_id = p.id AND s.system = 'commerce7') AS c7_last_synced_at,
         (SELECT s.needs_push FROM product.sync_status s WHERE s.product_id = p.id AND s.system = 'square') AS sq_needs_push,
         (SELECT s.sync_error FROM product.sync_status s WHERE s.product_id = p.id AND s.system = 'square') AS sq_sync_error
       FROM product.products p
       LEFT JOIN product.c7_products c7 ON c7.product_id = p.id
       WHERE ${where}
       ORDER BY p.display_order ASC, p.vintage DESC, p.name ASC
       LIMIT ${limitPh} OFFSET ${offsetPh}`,
      params
    ));

    // Total count (without limit/offset)
    const countParams = params.slice(0, -2);
    const countRes = await withConn((client) => client.query(
      `SELECT COUNT(*) FROM product.products p WHERE ${where}`,
      countParams
    ));

    res.json({
      products: result.rows,
      total: parseInt(countRes.rows[0].count, 10),
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
    });
  } catch (err) {
    console.error('[products] GET / error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/filters ─────────────────────────────────────────────────
// Returns distinct vintages, varietals, wine_styles for filter dropdowns
router.get('/filters', requireAuth, async (req, res) => {
  try {
    const result = await withConn((client) => client.query(
      `SELECT
         array_agg(DISTINCT p.vintage ORDER BY p.vintage DESC) FILTER (WHERE p.vintage IS NOT NULL) AS vintages,
         array_agg(DISTINCT p.varietal ORDER BY p.varietal)    FILTER (WHERE p.varietal IS NOT NULL) AS varietals,
         array_agg(DISTINCT p.wine_style ORDER BY p.wine_style) FILTER (WHERE p.wine_style IS NOT NULL) AS wine_styles,
         array_agg(DISTINCT p.product_type ORDER BY p.product_type) FILTER (WHERE p.product_type IS NOT NULL) AS product_types
       FROM product.products p
       WHERE p.company_id = $1 AND p.is_archived = false`,
      [cid(req)]
    ));
    res.json(result.rows[0] || { vintages: [], varietals: [], wine_styles: [], product_types: [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/square-items ───────────────────────────────────────────
// Must be before /:id to avoid Express treating "square-items" as an id param.
router.get('/square-items', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const r = await query(
      `SELECT
         ci.name,
         cc.name AS category_name
       FROM team_square.catalog_item ci
       LEFT JOIN team_square.catalog_category cc ON cc.id = ci.category_id
       JOIN team_square.catalog_item_variation v
            ON v.item_id = ci.id AND v.is_deleted = false AND v.price_money_amount > 0
       WHERE ci.is_deleted = false
         AND (ci.tax_ids IS NULL OR array_length(ci.tax_ids, 1) IS NULL)
       GROUP BY ci.name, cc.name
       ORDER BY cc.name NULLS LAST, ci.name`
    );
    res.json({ items: r.rows }); // [{ name, category_name }]
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/tax-exempt ─────────────────────────────────────────────
router.get('/tax-exempt', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const r = await query(
      `SELECT id, item_name, created_at FROM tax_exempt_square_items
       WHERE company_id = $1 ORDER BY item_name`,
      [cid(req)]
    );
    res.json({ items: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/tax-gap ─────────────────────────────────────────────────
// Catalog-based check: items with NO tax configured in Square that are not on
// the company's tax-exempt list. These items will never charge tax at the POS
// regardless of how they're sold. Betty calls this endpoint.
router.get('/tax-gap', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const r = await query(
      `SELECT
         ci.id,
         ci.name,
         cc.name                    AS category_name,
         NOT ci.is_deleted          AS is_active,
         MIN(v.price_money_amount)  AS min_price,
         MAX(v.price_money_amount)  AS max_price
       FROM team_square.catalog_item ci
       LEFT JOIN team_square.catalog_category cc ON cc.id = ci.category_id
       JOIN team_square.catalog_item_variation v
            ON v.item_id = ci.id AND v.price_money_amount > 0
       LEFT JOIN ${appSchema}.tax_exempt_square_items te
            ON te.item_name = ci.name AND te.company_id = $1
       WHERE (ci.tax_ids IS NULL OR array_length(ci.tax_ids, 1) IS NULL)
         AND te.id IS NULL
       GROUP BY ci.id, ci.name, cc.name, ci.is_deleted
       ORDER BY ci.is_deleted ASC, cc.name NULLS LAST, ci.name`,
      [cid(req)]
    );
    res.json({ items: r.rows, total: r.rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/catalog-tax-gaps ───────────────────────────────────────
// Items in the Square catalog that have NO taxes configured (tax_ids is null/empty).
// These were likely entered incorrectly and will never charge tax at sale time.
router.get('/catalog-tax-gaps', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const r = await query(
      `SELECT
         ci.id,
         ci.name,
         ci.product_type,
         cc.name                    AS category_name,
         NOT ci.is_deleted          AS is_active,
         MIN(v.price_money_amount)  AS min_price,
         MAX(v.price_money_amount)  AS max_price
       FROM team_square.catalog_item ci
       LEFT JOIN team_square.catalog_category cc ON cc.id = ci.category_id
       JOIN team_square.catalog_item_variation v
            ON v.item_id = ci.id AND v.price_money_amount > 0
       LEFT JOIN ${appSchema}.tax_exempt_square_items te
            ON te.item_name = ci.name AND te.company_id = $1
       WHERE (ci.tax_ids IS NULL OR array_length(ci.tax_ids, 1) IS NULL)
         AND te.id IS NULL
       GROUP BY ci.id, ci.name, ci.product_type, cc.name, ci.is_deleted
       ORDER BY ci.is_deleted ASC, cc.name NULLS LAST, ci.name`,
      [cid(req)]
    );
    res.json({ items: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/products/catalog-sync ──────────────────────────────────────────
// Trigger an immediate Square catalog sync for this company.
router.post('/catalog-sync', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const result = await runCatalogSync(cid(req));
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/catalog-sync/status ────────────────────────────────────
router.get('/catalog-sync/status', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const job = await getLastSyncJob(cid(req));
    res.json({ job: job || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/products/:id ─────────────────────────────────────────────────────
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const result = await withConn(async (client) => {
      const [prod, c7, variants, syncRows, line] = await Promise.all([
        client.query(
          `SELECT * FROM product.products WHERE id = $1 AND company_id = $2`,
          [req.params.id, cid(req)]
        ),
        client.query(
          `SELECT * FROM product.c7_products WHERE product_id = $1`,
          [req.params.id]
        ),
        client.query(
          `SELECT v.*, cd.c7_variant_id, cd.member_price_cents, cd.inventory_on_hand
           FROM product.product_variants v
           LEFT JOIN product.c7_variant_data cd ON cd.variant_id = v.id
           WHERE v.product_id = $1
           ORDER BY v.ordinal ASC`,
          [req.params.id]
        ),
        client.query(
          `SELECT system, needs_push, last_synced_at, sync_error, retry_count
           FROM product.sync_status WHERE product_id = $1`,
          [req.params.id]
        ),
        // The line this vintage belongs to. Its fields render read-only on the
        // product screen — they are edited once on the line, not per vintage.
        client.query(
          `SELECT l.* FROM product.product_lines l
             JOIN product.products p ON p.product_line_id = l.id
            WHERE p.id = $1`,
          [req.params.id]
        ),
      ]);
      return { prod, c7, variants, syncRows, line };
    });

    if (!result.prod.rows.length) return res.status(404).json({ error: 'Product not found' });

    const syncStatus = {};
    for (const s of result.syncRows.rows) syncStatus[s.system] = s;

    res.json({
      ...result.prod.rows[0],
      c7: result.c7.rows[0] || null,
      variants: result.variants.rows,
      sync: syncStatus,
      line: result.line.rows[0] || null,
    });
  } catch (err) {
    console.error('[products] GET /:id error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/products/import/c7 ─────────────────────────────────────────────
// Trigger a C7 product import for this company from the UI.
// Runs inline (synchronous) — suitable for < a few hundred products.
router.post('/import/c7', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const companyId = cid(req);
    // Load credentials
    const credsRes = await query(
      `SELECT c7_tenant_slug, c7_tenant_id, c7_api_base_url, c7_api_key
       FROM ${appSchema}.company_integrations WHERE company_id = $1`,
      [companyId]
    );
    const integration = credsRes.rows[0];
    if (!integration?.c7_api_key) {
      return res.status(400).json({ error: 'Commerce7 not configured. Set credentials in Settings → Commerce7.' });
    }

    const { c7FetchAll } = await import('../lib/commerce7Client.js');
    console.log(`[products/import-c7] Starting import for company ${companyId}`);
    const c7Products = await c7FetchAll(integration, '/product', 'products', 50);
    console.log(`[products/import-c7] Fetched ${c7Products.length} products`);

    const client = await pool.connect();
    let imported = 0, updated = 0, variantsImported = 0;
    const failed = [];

    try {
      await client.query(`SET search_path TO product, ${appSchema}`);

      for (const p of c7Products) {
       try {
        // C7 nests wine attributes under p.wine
        const wine = p.wine || {};

        // Images: C7 uses { src, formats, sortOrder } — map to { url, alt, position }
        const images = (p.images || []).map((img, i) => ({
          url: img.src || img.formats?.medium?.src || img.formats?.large?.src || '',
          alt: p.title || '',
          position: img.sortOrder ?? i,
        }));

        const vintage = (() => {
          const n = parseInt(wine.vintage ?? p.vintage, 10);
          return (n >= 1900 && n <= 2100) ? n : null;
        })();

        // wine.type is the wine style (Red/White/Rosé/etc). p.type is a different,
        // top-level Commerce7 field (Wine vs Non-Wine) — captured separately below
        // as product_type. These used to be incorrectly conflated here.
        const wineStyle = (() => {
          const t = String(wine.type || '').toLowerCase();
          if (t.includes('red')) return 'Red';
          if (t.includes('white')) return 'White';
          if (t.includes('ros')) return 'Rosé';
          if (t.includes('sparkling') || t.includes('bubble')) return 'Sparkling';
          if (t.includes('dessert') || t.includes('sweet')) return 'Dessert';
          if (t.includes('fortif')) return 'Fortified';
          return wine.type || null;
        })();
        const productType = p.type || null;

        // C7 uses webStatus / adminStatus, not isAvailable
        const isAvailable = p.webStatus === 'Available' || p.adminStatus === 'Available';

        // Check if already imported (by c7_product_id)
        const existing = await client.query(
          `SELECT p.id FROM product.products p
           JOIN product.c7_products c ON c.product_id = p.id
           WHERE c.c7_product_id = $1 AND p.company_id = $2`,
          [String(p.id), companyId]
        );

        let productId;
        if (existing.rows.length > 0) {
          productId = existing.rows[0].id;
          // Update master fields
          await client.query(
            `UPDATE product.products SET
               name = $1, description = $2, vintage = $3, varietal = $4,
               wine_style = $5, appellation = $6, region = $7, country = $8,
               alcohol_pct = $9, is_available = $10, product_type = $12, updated_at = NOW(),
               -- A picture uploaded in TeamHub wins. C7's only fills an empty
               -- slot, so re-importing can never wipe one somebody chose here.
               -- The unqualified images on the right is this row's current
               -- value, which is what makes this a keep rather than a write.
               images = CASE
                 WHEN jsonb_typeof(images) = 'array'
                  AND EXISTS (SELECT 1 FROM jsonb_array_elements(images) e
                               WHERE e->>'source' = 'local')
                 THEN images
                 ELSE $11::jsonb
               END
             WHERE id = $13`,
            [
              p.title || 'Unnamed Product',
              p.content || null,
              vintage,
              wine.varietal || p.subTitle || null,
              wineStyle,
              wine.appellation || null,
              wine.region || null,
              wine.countryCode || 'USA',
              null, // alcohol is per-variant in C7
              isAvailable,
              JSON.stringify(images),
              productType,
              productId,
            ]
          );
          updated++;
        } else {
          const ins = await client.query(
            `INSERT INTO product.products
               (company_id, name, description, vintage, varietal, wine_style,
                appellation, region, country, alcohol_pct, is_available, display_order, images, product_type)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
             RETURNING id`,
            [
              companyId,
              p.title || 'Unnamed Product',
              p.content || null,
              vintage,
              wine.varietal || p.subTitle || null,
              wineStyle,
              wine.appellation || null,
              wine.region || null,
              wine.countryCode || 'USA',
              null, // alcohol is per-variant in C7
              isAvailable,
              p.sortOrder ?? 0,
              JSON.stringify(images),
              productType,
            ]
          );
          productId = ins.rows[0].id;
          imported++;
        }

        // C7 overlay upsert
        await client.query(
          `INSERT INTO product.c7_products
             (product_id, company_id, c7_product_id, c7_handle, teaser, winemaker_notes,
              residual_sugar, food_pairings, awards, club_eligible, available_channels,
              seo_title, seo_description, tags, sort_position, c7_created_at, c7_updated_at,
              label_story, tasting_notes, pairing_notes, testimonials, release_date,
              origin_vineyard, cases_produced)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
                   $18,$19,$20,$21,$22,$23,$24)
           ON CONFLICT (product_id) DO UPDATE SET
             c7_product_id = EXCLUDED.c7_product_id, c7_handle = EXCLUDED.c7_handle,
             teaser = EXCLUDED.teaser, winemaker_notes = EXCLUDED.winemaker_notes,
             food_pairings = EXCLUDED.food_pairings, awards = EXCLUDED.awards,
             club_eligible = EXCLUDED.club_eligible, available_channels = EXCLUDED.available_channels,
             tags = EXCLUDED.tags, c7_updated_at = EXCLUDED.c7_updated_at,
             label_story = EXCLUDED.label_story, tasting_notes = EXCLUDED.tasting_notes,
             pairing_notes = EXCLUDED.pairing_notes, testimonials = EXCLUDED.testimonials,
             release_date = EXCLUDED.release_date, origin_vineyard = EXCLUDED.origin_vineyard,
             cases_produced = EXCLUDED.cases_produced`,
          [
            productId, companyId, String(p.id),
            p.slug || null,          // C7 uses slug not handle
            p.teaser || null,
            p.wine?.winemakerNotes || null,
            p.wine?.residualSugar || null,
            p.wine?.foodPairings || [],
            JSON.stringify(p.metaData?.awards || []),
            false,                   // clubEligible not in list API
            [],                      // availableChannels not in list API
            p.seo?.title || null,
            p.seo?.description || null,
            p.metaData?.tags || [],
            p.sortOrder ?? 0,
            p.createdAt || null,
            p.updatedAt || null,
            // C7 metaData keys, stored so the form can round-trip them instead of
            // loading blank and clearing them on save.
            p.metaData?.['label-story'] ?? null,
            p.metaData?.['tasting-notes'] ?? null,
            p.metaData?.['pairing-notes'] ?? null,
            p.metaData?.testimonials ?? null,
            p.metaData?.['release-date'] ?? null,
            p.metaData?.['origin-vineyard'] ?? null,
            (() => { const n = parseInt(p.metaData?.['cases-produced'], 10); return Number.isFinite(n) ? n : null; })(),
          ]
        );

        // Sync status
        await client.query(
          `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, last_synced_at)
           VALUES ($1,$2,'commerce7',false,NOW())
           ON CONFLICT (product_id, system) DO UPDATE SET last_synced_at = NOW(), needs_push = false`,
          [companyId, productId]
        );

        // Variants — C7 prices are already in cents; volumeInML → human label
        const variants = p.variants || [];
        for (let ord = 0; ord < variants.length; ord++) {
          const v = variants[ord];
          if (!v?.id) continue;

          // Convert mL to a human-readable format label
          const volumeLabel = (() => {
            const ml = parseInt(v.volumeInML, 10);
            if (!ml) return '750ml';
            if (ml === 187) return '187ml';
            if (ml === 375) return '375ml';
            if (ml === 500) return '500ml';
            if (ml === 750) return '750ml';
            if (ml === 1000) return '1L';
            if (ml === 1500) return '1.5L';
            if (ml === 3000) return '3L';
            if (ml === 6000) return '6L';
            return `${ml}ml`;
          })();

          // C7 price is in cents already (7000 = $70.00)
          const priceCents = v.price != null ? Math.round(parseFloat(v.price)) : null;

          const varRes = await client.query(
            `INSERT INTO product.product_variants
               (product_id, company_id, volume_format, sku, price_cents,
                is_default, is_available, taxable, weight_oz, ordinal)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (product_id, volume_format) DO UPDATE SET
               sku = EXCLUDED.sku, price_cents = EXCLUDED.price_cents,
               is_available = EXCLUDED.is_available, updated_at = NOW()
             RETURNING id`,
            [
              productId, companyId, volumeLabel, v.sku || null,
              priceCents,
              ord === 0,
              true,   // C7 doesn't surface isAvailable per-variant in list API
              true,   // assume taxable
              v.weight ? Math.round(parseFloat(v.weight) * 16) : null, // lbs → oz
              ord,
            ]
          );
          const variantId = varRes.rows[0]?.id;
          if (!variantId) continue;

          await client.query(
            `INSERT INTO product.c7_variant_data
               (variant_id, company_id, c7_variant_id, member_price_cents, inventory_on_hand)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (variant_id) DO UPDATE SET
               c7_variant_id = EXCLUDED.c7_variant_id,
               member_price_cents = EXCLUDED.member_price_cents,
               inventory_on_hand = EXCLUDED.inventory_on_hand`,
            [
              variantId, companyId, String(v.id),
              null,   // member price not in list API
              v.inventory?.quantity ?? null,
            ]
          );
          variantsImported++;
        }
       } catch (itemErr) {
         // One bad product shouldn't abort the whole import — log it and
         // keep going so the rest of the catalog still gets synced.
         console.error(`[products/import-c7] Failed on "${p.title || p.id}":`, itemErr.message);
         failed.push({ title: p.title || null, c7_id: String(p.id), error: itemErr.message });
       }
      }
    } finally {
      client.release();
    }

    console.log(`[products/import-c7] Done: ${imported} new, ${updated} updated, ${variantsImported} variants, ${failed.length} failed`);
    res.json({ ok: true, imported, updated, variants: variantsImported, total: c7Products.length, failed });
  } catch (err) {
    console.error('[products/import-c7]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Helper: build C7 API payload from our internal field names ────────────────
function buildC7Payload(body, current = {}) {
  const p = {};
  if (body.name !== undefined)        p.title = body.name;
  if (body.description !== undefined) p.content = body.description ?? null;
  if (body.teaser !== undefined)      p.teaser = body.teaser ?? null;
  if (body.slug !== undefined)        p.slug = body.slug || undefined;

  // The two Commerce7 statuses, mapped one-to-one:
  //
  //   is_available     -> adminStatus  (UI: "Admin available")
  //   is_web_available -> webStatus    (UI: "Web available")
  //
  // Admin on / Web off is the club-release state: staff can sell it for club
  // fulfilment, phone and internal orders, but it is off the storefront and
  // archived in Square, so it also leaves the tasting-room POS grid. That last
  // part is deliberate -- see squareCatalogPush.js.
  //
  // Web can never outrank Admin: nothing should be on the storefront that staff
  // are not allowed to sell, so webStatus is the AND of the two flags.
  // `current` carries the saved row, because the two flags have to be resolved
  // together: a request that changes only one of them still needs the other's
  // value to decide webStatus, and the body may not contain it.
  if (body.is_available !== undefined || body.is_web_available !== undefined) {
    const pick = (key) => (body[key] !== undefined ? Boolean(body[key]) : Boolean(current[key]));
    const available    = pick('is_available');
    const webAvailable = pick('is_web_available');

    p.adminStatus = available ? 'Available' : 'Not Available';
    p.webStatus   = available && webAvailable ? 'Available' : 'Not Available';
  }

  const wine = {};
  if (body.wine_style !== undefined)  wine.type = body.wine_style ?? null;
  if (body.vintage !== undefined)     wine.vintage = body.vintage || null;
  if (body.varietal !== undefined)    wine.varietal = body.varietal ?? null;
  if (body.appellation !== undefined) wine.appellation = body.appellation ?? null;
  if (body.region !== undefined)      wine.region = body.region ?? null;
  if (body.country !== undefined)     wine.countryCode = body.country || 'US';
  if (Object.keys(wine).length)       p.wine = wine;

  const seo = {};
  if (body.seo_title !== undefined)       seo.title = body.seo_title ?? null;
  if (body.seo_description !== undefined) seo.description = body.seo_description ?? null;
  if (Object.keys(seo).length)            p.seo = seo;

  const meta = {};
  if (body.tasting_notes !== undefined)   meta['tasting-notes'] = body.tasting_notes ?? null;
  if (body.winemaker_notes !== undefined) meta['wine-maker-s-notes'] = body.winemaker_notes ?? null;
  if (body.pairing_notes !== undefined)   meta['pairing-notes'] = body.pairing_notes ?? null;
  if (body.release_date !== undefined)    meta['release-date'] = body.release_date ?? null;
  if (body.cases_produced !== undefined)  meta['cases-produced'] = body.cases_produced ?? null;
  if (body.origin_vineyard !== undefined) meta['origin-vineyard'] = body.origin_vineyard ?? null;
  if (body.label_story !== undefined)     meta['label-story'] = body.label_story ?? null;
  if (body.awards !== undefined)          meta.awards = body.awards ?? null;
  // Deliberately NOT sending tags. Commerce7's metaData accepts only the keys
  // configured for the tenant — awards, label-story, release-date, testimonials,
  // pairing-notes, tasting-notes, cases-produced, origin-vineyard,
  // wine-maker-s-notes — and every value must be a scalar. "tags" is neither a
  // configured key nor a scalar, so including it 422s the whole PUT and no other
  // field saves either. C7 products have no top-level tags field, so tags stay a
  // TeamHub-side concept.
  if (Object.keys(meta).length)           p.metaData = meta;

  return p;
}

// ── Commerce7 variant payloads ───────────────────────────────────────────────
const ML_BY_FORMAT = {
  '187ml': 187, '375ml': 375, '500ml': 500, '750ml': 750,
  '1L': 1000, '1.5L': 1500, '3L': 3000, '6L': 6000,
};

function volumeToML(format) {
  const fmt = String(format || '').trim();
  if (ML_BY_FORMAT[fmt]) return ML_BY_FORMAT[fmt];
  const ml = fmt.match(/^(\d+)\s*ml$/i);
  if (ml) return parseInt(ml[1], 10);
  const oz = fmt.match(/^([\d.]+)\s*oz$/i);
  if (oz) return Math.round(parseFloat(oz[1]) * 29.5735);
  return undefined;
}

// The house default. Commerce7 wants a shipping weight on every variant and
// our bottles all sit within a rounding error of each other, so there is no
// per-wine value worth carrying -- the live catalogue reads 1.2, 1.25 and 1.3.
const C7_DEFAULT_WEIGHT = 1.3;

/**
 * A whole Commerce7 variant, built from one of ours.
 *
 * Commerce7 rejects a partial variant with "required" on title, sku, sortOrder,
 * costOfGood and hasShipping, so every one of those is sent even when it is
 * just the default. `comparePrice` is set equal to `price` because Commerce7
 * enforces comparePrice >= price and a null there reads as "no was-price".
 */
function buildC7Variant(v, ordinal) {
  const price = v.price_cents != null ? parseInt(v.price_cents, 10) : 0;
  const out = {
    title: v.volume_format || '750ml',
    sku: v.sku,
    price,
    comparePrice: price,
    volumeInML: volumeToML(v.volume_format) ?? 750,
    sortOrder: ordinal + 1,
    costOfGood: 0,
    hasShipping: true,
    taxType: 'Wine',
    weight: C7_DEFAULT_WEIGHT,
    // Required on create, and rejected as a derived field on update -- the
    // nested-variant PUT below strips both back out again. Commerce7 is not
    // symmetric here, so don't "tidy" these away. We don't run stock through
    // Commerce7 (its on_hand_count is null for every variant; TeamHub is the
    // inventory master), so the wine stays orderable rather than showing sold
    // out against a count nobody maintains.
    hasInventory: false,
    inventoryPolicy: 'Back Order',
  };
  // Only when we actually know it -- sending 0 would publish a wrong ABV.
  if (v.alcohol_pct != null && v.alcohol_pct !== '') {
    out.alcoholPercentage = Number(v.alcohol_pct);
  }
  return out;
}

/**
 * Glass pours are a tasting-room concept and have never existed in Commerce7 --
 * every live wine there carries the bottle alone, while TeamHub and Square also
 * carry the 5oz. Pushing them would invent products on the storefront that
 * nobody can buy.
 */
function c7EligibleVariants(variants) {
  return variants.filter((v) => !v.is_glass && v.sku);
}

/**
 * Create the product in Commerce7 and record the link.
 *
 * This is the path for a wine that exists in TeamHub but has never been pushed
 * -- the product detail page shows it as "C7 Not Linked". Until now saving such
 * a product did nothing at all upstream: the push was gated on already having a
 * c7_product_id, so the one case that needed creating was the one case that was
 * skipped, silently and forever.
 *
 * Returns the new Commerce7 product id.
 */
export async function createInCommerce7({ client, c7, companyId, productId, body }) {
  const prod = (await client.query(
    `SELECT name, description, vintage, varietal, wine_style, appellation, region,
            country, sku, product_type, alcohol_pct, is_available, is_web_available
       FROM product.products WHERE id = $1`,
    [productId]
  )).rows[0];

  const c7Saved = (await client.query(
    `SELECT teaser, seo_title, seo_description, winemaker_notes, tasting_notes,
            pairing_notes, label_story, release_date, cases_produced, origin_vineyard, awards
       FROM product.c7_products WHERE product_id = $1`,
    [productId]
  )).rows[0] || {};

  const variants = (await client.query(
    `SELECT id, sku, price_cents, volume_format, is_glass, ordinal
       FROM product.product_variants WHERE product_id = $1 ORDER BY ordinal ASC`,
    [productId]
  )).rows;

  const eligible = c7EligibleVariants(variants);
  if (!eligible.length) {
    throw new Error(
      'Nothing to create in Commerce7 yet: add a bottle variant with a SKU and a price first.'
    );
  }

  // Refuse to publish a wine nobody has priced. adminStatus is derived from
  // is_available, so a product created with a 0 variant is one staff can ring
  // up for nothing -- the same shape as the $0 receipts that corrupted the QBO
  // export. Better to fail the push and say why than to invent a number.
  const unpriced = eligible.filter((v) => !(v.price_cents > 0));
  if (unpriced.length) {
    throw new Error(
      `set a price first — ${unpriced.map((v) => v.sku).join(', ')} `
      + `${unpriced.length === 1 ? 'has' : 'have'} no price, and publishing at $0 would make `
      + 'the wine sellable for nothing.'
    );
  }

  // buildC7Payload only emits fields the request actually carried -- correct
  // for a PATCH-shaped update, wrong for a create, which has to describe the
  // whole product. Sending the body alone published the 24 Into the Mystic
  // with an entirely null `wine` block: no varietal, no vintage, no
  // appellation. So the saved row is the base and the request overrides it.
  const payload = buildC7Payload({ ...prod, ...c7Saved, ...body }, prod);
  payload.title ??= prod.name;
  payload.type = prod.product_type || 'Wine';
  payload.adminStatus ??= prod.is_available ? 'Available' : 'Not Available';
  payload.webStatus ??= prod.is_available && prod.is_web_available ? 'Available' : 'Not Available';

  // Slug is deliberately not sent. Commerce7 derives one from the title, and
  // the existing catalogue shows no convention worth imitating (`11-sails`,
  // `gypsy-soul`, `25-love-letter`); an invented slug that collides is a 422.

  // Put it in the same department as the rest of the wines. Looked up by name
  // rather than hardcoded, so a re-pointed tenant does not silently file
  // everything under the wrong one.
  try {
    const depts = await c7.get('/department');
    const want = (prod.product_type || 'Wine').toLowerCase();
    const match = (depts.departments || depts || []).find(
      (d) => String(d.title || '').toLowerCase() === want
    );
    if (match?.id) payload.departmentId = match.id;
  } catch {
    // Not fatal -- 26 of the existing wines have no department either.
  }

  payload.variants = eligible.map((v, i) => buildC7Variant({ ...v, alcohol_pct: prod.alcohol_pct }, i));

  const created = await c7.post('/product', payload);
  const c7ProductId = created?.id ? String(created.id) : null;
  if (!c7ProductId) throw new Error('Commerce7 create returned no product id');

  await client.query(
    `INSERT INTO product.c7_products (product_id, company_id, c7_product_id, c7_handle)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (product_id) DO UPDATE
       SET c7_product_id = EXCLUDED.c7_product_id,
           c7_handle = COALESCE(product.c7_products.c7_handle, EXCLUDED.c7_handle)`,
    [productId, companyId, c7ProductId, created.slug ?? null]
  );

  // Map the variants Commerce7 just minted back onto ours, by SKU. Without
  // this every later edit would look like an unlinked variant and be dropped.
  const bySku = new Map((created.variants || []).map((cv) => [cv.sku, cv.id]));
  for (const v of eligible) {
    const c7VariantId = bySku.get(v.sku);
    if (!c7VariantId) continue;
    await client.query(
      `INSERT INTO product.c7_variant_data (variant_id, company_id, c7_variant_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (variant_id) DO UPDATE SET c7_variant_id = EXCLUDED.c7_variant_id`,
      [v.id, companyId, String(c7VariantId)]
    );
  }

  return c7ProductId;
}

// Helper: load full product by id (same shape as GET /:id)
async function loadFullProduct(client, productId, companyId) {
  const [prod, c7, variants, syncRows] = await Promise.all([
    client.query(
      `SELECT * FROM product.products WHERE id = $1 AND company_id = $2`,
      [productId, companyId]
    ),
    client.query(
      `SELECT * FROM product.c7_products WHERE product_id = $1`,
      [productId]
    ),
    client.query(
      `SELECT v.*, cd.c7_variant_id, cd.member_price_cents, cd.inventory_on_hand
       FROM product.product_variants v
       LEFT JOIN product.c7_variant_data cd ON cd.variant_id = v.id
       WHERE v.product_id = $1
       ORDER BY v.ordinal ASC`,
      [productId]
    ),
    client.query(
      `SELECT system, needs_push, last_synced_at, sync_error, retry_count
       FROM product.sync_status WHERE product_id = $1`,
      [productId]
    ),
  ]);

  const syncStatus = {};
  for (const s of syncRows.rows) syncStatus[s.system] = s;

  return {
    ...prod.rows[0],
    c7: c7.rows[0] || null,
    variants: variants.rows,
    sync: syncStatus,
  };
}

// ── PUT /api/products/:id ─────────────────────────────────────────────────────
router.put('/:id', requireAuth, requireCapability('wine.products'), async (req, res) => {
  const companyId = cid(req);
  const productId = req.params.id;

  try {
    const client = await pool.connect();
    let c7Error = null;

    try {
      await client.query(`SET search_path TO product, ${appSchema}`);

      // Verify ownership
      const check = await client.query(
        `SELECT id FROM product.products WHERE id = $1 AND company_id = $2`,
        [productId, companyId]
      );
      if (!check.rows.length) {
        return res.status(404).json({ error: 'Product not found' });
      }

      const b = req.body;

      // Update products table
      const prodFields = [];
      const prodVals = [];
      const addProd = (col, val) => { prodVals.push(val); prodFields.push(`${col} = $${prodVals.length}`); };

      if (b.name !== undefined)         addProd('name', b.name);
      if (b.description !== undefined)  addProd('description', b.description ?? null);
      if (b.vintage !== undefined)      addProd('vintage', b.vintage ? parseInt(b.vintage, 10) : null);
      if (b.varietal !== undefined)     addProd('varietal', b.varietal ?? null);
      if (b.wine_style !== undefined)   addProd('wine_style', b.wine_style ?? null);
      if (b.product_type !== undefined) addProd('product_type', b.product_type ?? null);
      if (b.appellation !== undefined)  addProd('appellation', b.appellation ?? null);
      if (b.region !== undefined)       addProd('region', b.region ?? null);
      if (b.country !== undefined)      addProd('country', b.country ?? null);
      if (b.is_active !== undefined) addProd('is_active', Boolean(b.is_active));
      // Independent of is_active on purpose, with no precedence rule between them
      // like the is_available chain above: a library wine pulled out for a special
      // event is for sale AND still in the library, so neither one may override
      // the other. See productInventory.js for how the Cellar list uses it.
      if (b.is_library !== undefined) addProd('is_library', Boolean(b.is_library));
      if (b.is_available !== undefined) {
        // Available requires Active. Rather than 400 on a combination the UI
        // already prevents, treat "not active" as decisive — a wine that does not
        // physically exist cannot be for sale.
        const avail = Boolean(b.is_available) && (b.is_active === undefined || Boolean(b.is_active));
        addProd('is_available', avail);
      }
      if (b.is_web_available !== undefined) {
        // Web availability cannot outrank availability, the same way
        // availability cannot outrank active. Something staff cannot sell must
        // not be listed on the public site.
        const web = Boolean(b.is_web_available) && (b.is_available === undefined || Boolean(b.is_available));
        addProd('is_web_available', web);
      }
      if (b.is_archived !== undefined)  addProd('is_archived', Boolean(b.is_archived));

      if (prodFields.length) {
        prodVals.push(productId);
        await client.query(
          `UPDATE product.products SET ${prodFields.join(', ')}, updated_at = NOW() WHERE id = $${prodVals.length}`,
          prodVals
        );
      }

      // Upsert c7_products overlay
      const c7Fields = ['product_id', 'company_id'];
      const c7Vals = [productId, companyId];
      const c7Updates = [];
      const addC7 = (col, val) => {
        c7Vals.push(val);
        c7Fields.push(col);
        c7Updates.push(`${col} = EXCLUDED.${col}`);
      };

      if (b.slug !== undefined)            addC7('c7_handle', b.slug ?? null);
      if (b.teaser !== undefined)          addC7('teaser', b.teaser ?? null);
      if (b.winemaker_notes !== undefined) addC7('winemaker_notes', b.winemaker_notes ?? null);
      if (b.seo_title !== undefined)       addC7('seo_title', b.seo_title ?? null);
      if (b.seo_description !== undefined) addC7('seo_description', b.seo_description ?? null);
      // c7_products.tags is text[], not jsonb — pass the array and let pg build the
      // literal. JSON.stringify produces "[]", which Postgres rejects as malformed.
      if (b.tags !== undefined)            addC7('tags', Array.isArray(b.tags) ? b.tags : []);

      if (c7Fields.length > 2) {
        const placeholders = c7Vals.map((_, i) => `$${i + 1}`).join(', ');
        await client.query(
          `INSERT INTO product.c7_products (${c7Fields.join(', ')})
           VALUES (${placeholders})
           ON CONFLICT (product_id) DO UPDATE SET ${c7Updates.join(', ')}`,
          c7Vals
        );
      }

      // Push to C7 if credentials + c7_product_id exist
      const credsRes = await query(
        `SELECT c7_tenant_slug, c7_tenant_id, c7_api_base_url, c7_api_key
         FROM ${appSchema}.company_integrations WHERE company_id = $1`,
        [companyId]
      );
      const integration = credsRes.rows[0];

      const c7Row = await client.query(
        `SELECT c7_product_id FROM product.c7_products WHERE product_id = $1`,
        [productId]
      );
      let c7ProductId = c7Row.rows[0]?.c7_product_id;

      // ── Local variant edits ────────────────────────────────────────────
      // Applied before Commerce7 is touched, and outside its try: a failed
      // push must not silently discard changes the user was told were saved
      // locally.
      const c7VariantPatches = new Map(); // c7 variant id -> fields to change
      // Apply the edits locally and note what Commerce7 needs told.
      if (Array.isArray(b.variants)) {
        // For defaulting the SKU of anything added in this request.
        const prodForSku = (await client.query(
          `SELECT name, vintage, sku FROM product.products WHERE id = $1`,
          [productId]
        )).rows[0] || {};

        for (const v of b.variants) {
          // ── A variant added in the browser ──────────────────────────────
          // It arrives with id === null. This used to `continue`, so "+ Add
          // variant" looked like it worked, saved cleanly, and lost the row --
          // which also made it impossible to give a variant-less product the
          // bottle it needs before it can exist in Commerce7 at all.
          if (!v.id) {
            // Upserted on (product_id, volume_format), which is a unique key.
            // Saving twice used to hit that constraint and 500 the whole
            // request: the browser did not learn the new row's id after the
            // first save, so the second save re-sent the same variant as new.
            // The browser side is fixed too, but a product can only have one
            // variant per volume anyway, so treating a repeat as an edit of
            // that variant is the right behaviour regardless of who asks.
            const volumeFormat = v.volume_format || '750ml';
            const glass = isGlassVolume(volumeFormat);
            // An explicit SKU wins; otherwise apply the house nomenclature.
            const sku = (v.sku && String(v.sku).trim())
              ? String(v.sku).trim()
              : defaultVariantSku(prodForSku, { volume_format: volumeFormat });

            await client.query(
              `INSERT INTO product.product_variants
                 (product_id, company_id, sku, price_cents, volume_format,
                  is_glass, is_available, is_default, taxable, ordinal)
               VALUES ($1, $2, $3, $4, $5, $6, $7,
                       NOT EXISTS (SELECT 1 FROM product.product_variants
                                    WHERE product_id = $1 AND is_default),
                       true,
                       COALESCE((SELECT MAX(ordinal) + 1 FROM product.product_variants
                                  WHERE product_id = $1), 0))
               ON CONFLICT (product_id, volume_format) DO UPDATE SET
                 sku = EXCLUDED.sku,
                 -- Never let a re-send blank out a price that is already set.
                 price_cents = COALESCE(EXCLUDED.price_cents, product.product_variants.price_cents),
                 is_available = EXCLUDED.is_available,
                 updated_at = NOW()`,
              [
                productId,
                companyId,
                sku,
                v.price_cents != null ? parseInt(v.price_cents, 10) : null,
                volumeFormat,
                glass,
                v.is_available !== undefined ? Boolean(v.is_available) : true,
              ]
            );
            continue;
          }
          // Get c7_variant_id
          const cvRow = await client.query(
            `SELECT cd.c7_variant_id FROM product.product_variants pv
             JOIN product.c7_variant_data cd ON cd.variant_id = pv.id
             WHERE pv.id = $1 AND pv.product_id = $2`,
            [v.id, productId]
          );
          const c7VariantId = cvRow.rows[0]?.c7_variant_id;

          // Update local variant
          const vFields = [];
          const vVals = [];
          const addV = (col, val) => { vVals.push(val); vFields.push(`${col} = $${vVals.length}`); };
          if (v.sku !== undefined)           addV('sku', v.sku ?? null);
          if (v.price_cents !== undefined)   addV('price_cents', v.price_cents != null ? parseInt(v.price_cents, 10) : null);
          if (v.volume_format !== undefined)  addV('volume_format', v.volume_format ?? null);
          if (v.is_available !== undefined)  addV('is_available', Boolean(v.is_available));
          if (vFields.length) {
            vVals.push(v.id, productId);
            await client.query(
              `UPDATE product.product_variants SET ${vFields.join(', ')}, updated_at = NOW()
               WHERE id = $${vVals.length - 1} AND product_id = $${vVals.length}`,
              vVals
            );
          }

          // Collect the change; the push happens once, further down.
          if (c7VariantId) {
            const volumeML = volumeToML(v.volume_format);
            const patch = {};
            if (v.sku !== undefined) patch.sku = v.sku;
            if (v.price_cents !== undefined) patch.price = v.price_cents != null ? parseInt(v.price_cents, 10) : null;
            if (volumeML !== undefined) patch.volumeInML = volumeML;
            if (v.alcohol_pct !== undefined) patch.alcoholPercentage = v.alcohol_pct;
            if (Object.keys(patch).length) c7VariantPatches.set(c7VariantId, patch);
          }
        }
      }

      // ── Create in Commerce7 when it isn't there yet ────────────────────
      // The product page shows these as "C7 Not Linked". Saving one used to be
      // a no-op upstream, because every push below is gated on already having a
      // c7_product_id. Creating it here is what makes that badge reachable --
      // and it runs after the local variant work above, so a variant added in
      // the same save is part of the product Commerce7 receives.
      let justCreated = false;
      if (integration?.c7_api_key && !c7ProductId) {
        try {
          const { makeC7Client } = await import('../lib/commerce7Client.js');
          const c7 = makeC7Client(integration);
          c7ProductId = await createInCommerce7({ client, c7, companyId, productId, body: b });
          justCreated = true;
          console.log(`[products] created ${productId} in Commerce7 as ${c7ProductId}`);
          await client.query(
            `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, last_synced_at, sync_error)
             VALUES ($1, $2, 'commerce7', false, NOW(), NULL)
             ON CONFLICT (product_id, system) DO UPDATE SET needs_push = false, last_synced_at = NOW(), sync_error = NULL`,
            [companyId, productId]
          );
        } catch (err) {
          const message = `Commerce7 create failed: ${err.message}`;
          console.error('[products] PUT C7 create failed:', message);
          c7Error = message;
          await client.query(
            `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, sync_error)
             VALUES ($1, $2, 'commerce7', true, $3)
             ON CONFLICT (product_id, system) DO UPDATE SET needs_push = true, sync_error = $3`,
            [companyId, productId, message]
          );
        }
      }

      // A create already carried the full product and its variants, so there is
      // nothing left to push for one.
      if (integration?.c7_api_key && c7ProductId && !justCreated) {
        // Which push is in flight, so a failure can say which one broke.
        let stage = 'product';
        try {
          const { makeC7Client } = await import('../lib/commerce7Client.js');
          const c7 = makeC7Client(integration);
          // Read back the saved availability flags. adminStatus and webStatus
          // are derived from both together, and a request that toggles only one
          // of them does not carry the other.
          const cur = await client.query(
            `SELECT is_available, is_web_available FROM product.products WHERE id = $1`,
            [productId]
          );
          const payload = buildC7Payload(b, cur.rows[0] || {});
          await c7.put(`/product/${c7ProductId}`, payload);

          stage = 'variant';
          // ── Push variant changes ────────────────────────────────────────
          // Commerce7 has no variant resource: /product-variant/{id} and
          // /product/{id}/variant/{id} both 404. Variants are nested in the
          // product and are written by PUTting the product with a full
          // `variants` array — every variant, not just the changed one, since
          // omitting the others would drop them.
          //
          // The array must carry each variant whole. Commerce7 rejects a
          // partial variant with "required" on title, sku, sortOrder,
          // costOfGood and hasShipping, and rejects its own derived fields
          // with "invalid additional property" — so the current values are
          // re-read and merged rather than sent back verbatim.
          if (c7VariantPatches.size) {
            const current = await c7.get(`/product/${c7ProductId}`);
            const DERIVED = new Set(['productId', 'hasInventory', 'inventoryPolicy', 'inventory']);
            const variants = (current.variants || []).map((cv) => {
              const base = Object.fromEntries(
                Object.entries(cv).filter(([k]) => !DERIVED.has(k))
              );
              const patch = c7VariantPatches.get(cv.id) || {};

              // comparePrice is Commerce7's "was" price, and it is what the
              // storefront strikes through. Correcting a price while leaving it
              // behind advertises a sale nobody agreed to -- drop $45 to $36 and
              // the site reads "was $45, now $36".
              //
              // So it follows the price only when it was tracking it. If the two
              // differ, someone has set a genuine sale and it is theirs to keep.
              if (patch.price != null && cv.comparePrice === cv.price) {
                patch.comparePrice = patch.price;
              }

              return { ...base, ...patch };
            });
            await c7.put(`/product/${c7ProductId}`, { variants });
          }

          // Mark synced
          await client.query(
            `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, last_synced_at, sync_error)
             VALUES ($1, $2, 'commerce7', false, NOW(), NULL)
             ON CONFLICT (product_id, system) DO UPDATE SET needs_push = false, last_synced_at = NOW(), sync_error = NULL`,
            [companyId, productId]
          );
        } catch (err) {
          // A variant failure still leaves the product itself published, so
          // don't report it as the whole sync failing — that sent Craig
          // looking for a problem that wasn't there.
          const message = stage === 'variant'
            ? `Product saved to Commerce7, but variant details did not: ${err.message}`
            : `Commerce7 product push failed: ${err.message}`;
          console.error('[products] PUT C7 push failed:', message);
          c7Error = message;
          await client.query(
            `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, sync_error)
             VALUES ($1, $2, 'commerce7', true, $3)
             ON CONFLICT (product_id, system) DO UPDATE SET needs_push = true, sync_error = $3`,
            [companyId, productId, message]
          );
        }
      } else if (c7ProductId) {
        // Has C7 product but no credentials — mark pending
        await client.query(
          `INSERT INTO product.sync_status (company_id, product_id, system, needs_push)
           VALUES ($1, $2, 'commerce7', true)
           ON CONFLICT (product_id, system) DO UPDATE SET needs_push = true`,
          [companyId, productId]
        );
      }

      // ── Square ─────────────────────────────────────────────────────────
      // Driven by is_web_available: web-available means present and
      // unarchived in Square, web-off means archived there. Runs after the
      // local write so it pushes what was actually saved, and its failures are
      // reported separately from Commerce7's -- the two systems fail
      // independently and a Square problem says nothing about the storefront.
      let sqError = null;
      try {
        const { pushProductToSquare } = await import('../lib/squareCatalogPush.js');
        const { actions } = await pushProductToSquare(companyId, productId);
        console.log('[products] Square push:', actions.join(' | ') || 'nothing to push');
        await client.query(
          `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, last_synced_at, sync_error)
           VALUES ($1, $2, 'square', false, NOW(), NULL)
           ON CONFLICT (product_id, system) DO UPDATE SET needs_push = false, last_synced_at = NOW(), sync_error = NULL`,
          [companyId, productId]
        );
      } catch (err) {
        console.error('[products] Square push failed:', err.message);
        sqError = err.message;
        await client.query(
          `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, sync_error)
           VALUES ($1, $2, 'square', true, $3)
           ON CONFLICT (product_id, system) DO UPDATE SET needs_push = true, sync_error = $3`,
          [companyId, productId, err.message]
        );
      }

      const full = await loadFullProduct(client, productId, companyId);
      const response = { ok: true, product: full };
      if (c7Error) response.c7Error = c7Error;
      if (sqError) response.sqError = sqError;
      res.json(response);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[products] PUT /:id error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/products ────────────────────────────────────────────────────────
router.post('/', requireAuth, requireCapability('wine.products'), async (req, res) => {
  const companyId = cid(req);
  const b = req.body;

  if (!b.name) return res.status(400).json({ error: 'name is required' });

  try {
    const client = await pool.connect();
    let c7Error = null;

    try {
      await client.query(`SET search_path TO product, ${appSchema}`);

      // Load C7 credentials
      const credsRes = await query(
        `SELECT c7_tenant_slug, c7_tenant_id, c7_api_base_url, c7_api_key
         FROM ${appSchema}.company_integrations WHERE company_id = $1`,
        [companyId]
      );
      const integration = credsRes.rows[0];

      let c7ProductId = null;

      // Create in C7 first if credentials exist
      if (integration?.c7_api_key) {
        try {
          const { makeC7Client } = await import('../lib/commerce7Client.js');
          const c7 = makeC7Client(integration);
          // No saved row yet, so `current` is the column defaults.
          const c7Payload = buildC7Payload(b, { is_available: true, is_web_available: true });
          c7Payload.type = 'Wine'; // required for C7 create

          const c7NewProduct = await c7.post('/product', c7Payload);
          c7ProductId = c7NewProduct?.id ? String(c7NewProduct.id) : null;
        } catch (err) {
          console.error('[products] POST C7 create failed:', err.message);
          c7Error = err.message;
        }
      }

      // Insert into products
      const vintage = b.vintage ? parseInt(b.vintage, 10) : null;
      const prodRes = await client.query(
        `INSERT INTO product.products
           (company_id, name, description, vintage, varietal, wine_style,
            appellation, region, country, is_available, is_web_available, is_archived, display_order, images, product_type)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id`,
        [
          companyId,
          b.name,
          b.description ?? null,
          vintage,
          b.varietal ?? null,
          b.wine_style ?? null,
          b.appellation ?? null,
          b.region ?? null,
          b.country ?? 'USA',
          b.is_available !== undefined ? Boolean(b.is_available) : true,
          b.is_web_available !== undefined ? Boolean(b.is_web_available) : true,
          false,
          0,
          JSON.stringify([]),
          b.product_type ?? 'Wine',
        ]
      );
      const productId = prodRes.rows[0].id;

      // Insert c7_products row if we have any c7 data
      if (c7ProductId || b.slug || b.teaser || b.seo_title || b.seo_description || b.tags || b.winemaker_notes) {
        await client.query(
          `INSERT INTO product.c7_products
             (product_id, company_id, c7_product_id, c7_handle, teaser, winemaker_notes,
              seo_title, seo_description, tags)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (product_id) DO NOTHING`,
          [
            productId,
            companyId,
            c7ProductId,
            b.slug ?? null,
            b.teaser ?? null,
            b.winemaker_notes ?? null,
            b.seo_title ?? null,
            b.seo_description ?? null,
            Array.isArray(b.tags) ? b.tags : [],   // text[], not jsonb
          ]
        );
      }

      // Sync status
      const needsPush = !c7ProductId && !!integration?.c7_api_key;
      await client.query(
        `INSERT INTO product.sync_status (company_id, product_id, system, needs_push, last_synced_at, sync_error)
         VALUES ($1,$2,'commerce7',$3,$4,$5)
         ON CONFLICT (product_id, system) DO NOTHING`,
        [
          companyId,
          productId,
          needsPush,
          c7ProductId ? new Date() : null,
          c7Error,
        ]
      );

      const full = await loadFullProduct(client, productId, companyId);
      const response = { ok: true, product: full };
      if (c7Error) response.c7Error = c7Error;
      res.status(201).json(response);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[products] POST / error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/products/tax-exempt ────────────────────────────────────────────
router.post('/tax-exempt', requireAuth, requireCapability('wine.products'), async (req, res) => {
  const { item_name } = req.body;
  if (!item_name?.trim()) return res.status(400).json({ error: 'item_name required' });
  try {
    const r = await query(
      `INSERT INTO tax_exempt_square_items (company_id, item_name, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (company_id, item_name) DO NOTHING
       RETURNING id, item_name, created_at`,
      [cid(req), item_name.trim(), req.userId]
    );
    res.json({ item: r.rows[0] || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/products/tax-exempt/:id ──────────────────────────────────────
router.delete('/tax-exempt/:id', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    await query(
      `DELETE FROM tax_exempt_square_items WHERE id = $1 AND company_id = $2`,
      [req.params.id, cid(req)]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ── PUT /api/products/:id/glass ──────────────────────────────────────────────
// By-the-glass price and availability.
//
// Stored on the existing product_variants.is_glass row rather than as columns
// on the product. A glass is a way of selling the bottle, not a separate thing
// to stock — the variant carries its own price and availability, and
// product_inventory stays keyed by product so nothing here touches the count.
router.put('/:id/glass', requireCapability('wine.products'), async (req, res) => {
  const { price_cents, is_available } = req.body ?? {};
  if (price_cents !== null && price_cents !== undefined
      && (!Number.isFinite(Number(price_cents)) || Number(price_cents) < 0)) {
    return res.status(400).json({ error: 'price_cents must be a non-negative number' });
  }
  try {
    const owns = await query(
      `SELECT id FROM product.products WHERE id = $1 AND company_id = $2`,
      [req.params.id, req.companyId]
    );
    if (!owns.rows.length) return res.status(404).json({ error: 'Product not found' });

    const existing = await query(
      `SELECT id FROM product.product_variants
        WHERE product_id = $1 AND is_glass = true LIMIT 1`,
      [req.params.id]
    );

    if (existing.rows.length) {
      await query(
        `UPDATE product.product_variants
            SET price_cents = COALESCE($2, price_cents),
                is_available = COALESCE($3, is_available),
                updated_at = NOW()
          WHERE id = $1`,
        [existing.rows[0].id, price_cents ?? null,
         typeof is_available === 'boolean' ? is_available : null]
      );
    } else {
      // Ordinal after every bottle variant so the glass never displaces the
      // default the rest of the app reads.
      await query(
        `INSERT INTO product.product_variants
           (product_id, company_id, volume_format, price_cents, is_glass,
            is_default, is_available, taxable, ordinal)
         VALUES ($1, $2, 'Glass', $3, true, false, $4, true,
                 COALESCE((SELECT MAX(ordinal) + 1 FROM product.product_variants
                            WHERE product_id = $1), 0))`,
        [req.params.id, req.companyId, price_cents ?? 0,
         typeof is_available === 'boolean' ? is_available : true]
      );
    }

    const r = await query(
      `SELECT id, price_cents, is_available FROM product.product_variants
        WHERE product_id = $1 AND is_glass = true LIMIT 1`,
      [req.params.id]
    );
    res.json({ ok: true, glass: r.rows[0] || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Product image ─────────────────────────────────────────────────────────────
//
// products.images is a jsonb array of { url, alt, position }. Until now the only
// thing that ever wrote it was the Commerce7 import, so a wine without a picture
// in C7 had no way to get one: the detail page had no image control at all and
// PUT /:id never touched the column.
//
// An image uploaded here carries source: 'local', and that flag is the whole
// contract with the C7 import -- see keepLocalImages(). A local picture wins;
// C7's only fills an empty slot. Craig asked for it that way on 2026-12-10, and
// it is the right way round: this is where somebody chooses the photo, so an
// import must not be able to take it back.
const imageUpload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) =>
      cb(null, `product-${safeBase(file.originalname)}-${Date.now()}${path.extname(file.originalname).toLowerCase() || '.jpg'}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    file.mimetype.startsWith('image/') ? cb(null, true) : cb(new Error('Only image files are allowed')),
});

/**
 * POST /api/products/:id/image  (field: "file")
 * Replaces whatever picture the product had with an uploaded one.
 */
router.post('/:id/image', requireAuth, requireCapability('wine.products'),
  imageUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const companyId = cid(req);

    const owns = await query(
      `SELECT name FROM product.products WHERE id = $1 AND company_id = $2`,
      [req.params.id, companyId]
    );
    if (!owns.rows.length) return res.status(404).json({ error: 'Product not found' });

    const { filename, originalname, mimetype, size } = req.file;
    const { original, variants, width, height } =
      await generateVariants(path.join(MEDIA_DIR, filename), filename);

    // Into the media library like every other upload, so it is reachable from
    // Media rather than being a file only this one page knows about.
    await query(
      `INSERT INTO kindred_web.media
         (filename, original_name, url, mime, width, height, size_bytes, alt_text,
          folder, variants, source, company_id, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'products',$9,'upload',$10,$11)`,
      [filename, originalname, original.url, mimetype, width, height, size,
       owns.rows[0].name || null, variants ? JSON.stringify(variants) : null,
       companyId, req.userId]
    );

    const images = [{
      url: original.url,
      alt: owns.rows[0].name || '',
      position: 0,
      source: 'local',
      uploaded_at: new Date().toISOString(),
    }];

    await query(
      `UPDATE product.products SET images = $1::jsonb, updated_at = NOW(), updated_by = $2
        WHERE id = $3 AND company_id = $4`,
      [JSON.stringify(images), req.userId, req.params.id, companyId]
    );

    res.status(201).json({ ok: true, images });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/products/:id/image — drop the picture.
 *
 * Clears the column rather than falling back to C7's: re-importing is how you
 * ask for C7's picture back, and silently resurrecting one you just deleted
 * would be indistinguishable from the delete having failed. The media row and
 * the file are kept, so the image is still in the library.
 */
router.delete('/:id/image', requireAuth, requireCapability('wine.products'), async (req, res) => {
  try {
    const r = await query(
      `UPDATE product.products SET images = '[]'::jsonb, updated_at = NOW(), updated_by = $1
        WHERE id = $2 AND company_id = $3 RETURNING id`,
      [req.userId, req.params.id, cid(req)]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Product not found' });
    res.json({ ok: true, images: [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export { router as productsRouter };
