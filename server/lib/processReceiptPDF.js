/**
 * processReceiptPDF — shared receipt ingestion logic.
 *
 * Used by both the manual upload endpoint (POST /api/receipts/upload)
 * and the automated Amazon sync (lib/amazonSync.js).
 *
 * Takes a PDF buffer + company context, runs through:
 *   pdf-parse → Claude extraction → AI categorization → rules → DB upsert → disk write
 *
 * Returns the same shape as the per-file result in the upload endpoint:
 *   { filename, order_number, order_date, vendor, total, items, receipt_id }
 * or
 *   { filename, error }          — non-fatal, caller should log and continue
 *   { filename, skipped, ... }   — duplicate
 */

import { createRequire } from 'module';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { query } from '../db.js';
import { compressReceiptImage } from './receiptImage.js';
import { extractReceiptData, extractReceiptDataFromImage, detectImageRotation, categorizeLineItems } from '../aiClient.js';
import { applyRules, buildRulesPrompt } from '../rulesEngine.js';
import { getModelForProcess } from './aiModelSettings.js';

// Normalize vendor names that appear under multiple aliases.
const VENDOR_ALIASES = [
  { pattern: /cash\s*[&and]*\s*carry|chef.?s?\s*store/i, canonical: 'Chef Store' },
  { pattern: /sysco/i,  canonical: 'Sysco' },
  { pattern: /amazon/i, canonical: 'Amazon' },
];
function normalizeVendor(raw) {
  if (!raw) return raw;
  for (const { pattern, canonical } of VENDOR_ALIASES) {
    if (pattern.test(raw)) return canonical;
  }
  return raw;
}

const require    = createRequire(import.meta.url);
const pdfParse   = require('pdf-parse');
const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'receipts');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/**
 * Extract the delivery/ship-to address from a Sysco invoice.
 * Sysco PDFs list the ship-to address first (before the bill-to), so the first
 * street-number line in the text identifies which location the order went to.
 * Returns a normalized short form like "616 MAIN ST" or "14253 FROST RD", or null.
 */
function extractDeliveryAddress(pdfText) {
  const lines = pdfText.split('\n').map((l) => l.trim()).filter((l) => l);
  for (const line of lines) {
    // Match lines that start with a street number followed by a street name
    // Skip PO Box lines (those are Sysco's own remit-to address)
    if (/^\d{2,5}\s+[A-Z]/.test(line) && !/^P[\s.]?O[\s.]?\s*BOX/i.test(line)) {
      return line.replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

/**
 * Detect Amazon shipping notification emails masquerading as receipts.
 * These have order numbers and grand totals but no itemized prices.
 * Signals: delivery status tracker language + arrival estimates.
 */
function isShippingNotification(text) {
  const lower = text.toLowerCase();
  // Amazon shipping tracker phrases — specific enough to only appear in status emails.
  // (Dropped the old "ordered"+"shipped"+"delivered" combo check — current order
  // confirmation emails include a status-tracker widget with all three words,
  // causing every real order confirmation to false-positive as a shipping notice.)
  return lower.includes('out for delivery') || lower.includes('arriving tomorrow') || lower.includes('arriving today');
}

/**
 * Load the QBO reference data needed for categorization once per batch.
 * Pass the result into processReceiptPDF to avoid repeated DB queries.
 */
export async function loadReceiptContext(companyId) {
  const [accountsRes, classesRes, memoryRes, rulesRes, integRes] = await Promise.all([
    query(`SELECT qbo_id, name, fully_qualified_name, account_type, account_sub_type, classification, active
           FROM qbo_accounts WHERE company_id = $1`, [companyId]),
    query(`SELECT qbo_id, name, fully_qualified_name, active
           FROM qbo_classes WHERE company_id = $1`, [companyId]),
    query(`SELECT product_pattern, qbo_account_id, qbo_class_id
           FROM product_memory WHERE company_id = $1`, [companyId]),
    query(`SELECT * FROM categorization_rules WHERE company_id = $1 AND active = true ORDER BY priority ASC`, [companyId]),
    query(`SELECT anthropic_api_key FROM company_integrations WHERE company_id = $1`, [companyId]),
  ]);

  // Reading a photographed receipt is a vision problem, not a parsing one, and
  // Haiku was misreading tax-exemption blocks as tax and getting years wrong.
  // PDFs stay on the cheap model — that path parses extracted text, which Haiku
  // handles fine.
  const [modelExtraction, modelExtractionImage, modelCategorization, modelAiRules] = await Promise.all([
    getModelForProcess(companyId, 'receipt_extraction', 'claude-haiku-4-5'),
    getModelForProcess(companyId, 'receipt_extraction_image', 'claude-sonnet-5'),
    getModelForProcess(companyId, 'receipt_categorization', 'claude-haiku-4-5'),
    getModelForProcess(companyId, 'ai_rules', 'claude-haiku-4-5'),
  ]);

  return {
    accounts:        accountsRes.rows,
    classes:         classesRes.rows,
    memory:          memoryRes.rows,
    rules:           rulesRes.rows,
    rulesPrompt:     buildRulesPrompt(rulesRes.rows),
    anthropicApiKey: integRes.rows[0]?.anthropic_api_key || process.env.ANTHROPIC_API_KEY || null,
    model_extraction:    modelExtraction,
    model_extraction_image: modelExtractionImage,
    model_categorization: modelCategorization,
    model_ai_rules:      modelAiRules,
  };
}

/**
 * Process a single receipt buffer (PDF or image) through the full ingestion pipeline.
 *
 * @param {string}  companyId
 * @param {Buffer}  buffer       — raw file bytes (PDF or image)
 * @param {string}  filename     — used for display + stored as pdf_filename
 * @param {object}  ctx          — result of loadReceiptContext()
 * @param {object}  [opts]       — optional: { contentType, qboPurchaseId }
 * @returns {Array}              — array of result objects (see module docblock)
 */
export async function processReceiptPDF(companyId, buffer, filename, ctx, opts = {}) {
  const { accounts, classes, memory, rules, rulesPrompt, anthropicApiKey,
          model_extraction, model_extraction_image, model_categorization } = ctx;
  let { contentType = 'application/pdf' } = opts;
  const { qboPurchaseId = null, source = 'upload', externalId = null } = opts;
  let receiptSource = source;  // may be refined below (e.g. Instacart auto-detected)
  const isImage = contentType.startsWith('image/');

  // Shrink photographed receipts before anything else touches them, so the
  // smaller image is what gets read AND what gets stored. See receiptImage.js.
  if (isImage) {
    const shrunk = await compressReceiptImage(buffer, contentType);
    console.log(`[receipt] ${filename}: ${shrunk.note}`);
    buffer = shrunk.buffer;
    contentType = shrunk.contentType;

    // Set it upright before anything tries to read it. A receipt photographed
    // on a counter often carries no EXIF orientation, so nothing upstream can
    // correct it — and sideways text does not fail loudly, it extracts as
    // nulls and a line item called "Item 1".
    try {
      const deg = await detectImageRotation(buffer, contentType, anthropicApiKey);
      if (deg) {
        buffer = await (await import('sharp')).default(buffer).rotate(deg).jpeg({ quality: 80 }).toBuffer();
        contentType = 'image/jpeg';
        console.log(`[receipt] ${filename}: rotated ${deg}° to upright`);
      }
    } catch (e) {
      console.warn(`[receipt] ${filename}: rotation check failed, using as-is — ${e.message}`);
    }
  }

  try {
    let pdfText = null;
    let deliveryAddress = null;

    if (isImage) {
      // Image mode — skip pdf-parse, use Claude vision for extraction
    } else {
      // 1. Extract text from PDF
      const parsed = await pdfParse(buffer);
      pdfText = parsed.text;
      deliveryAddress = extractDeliveryAddress(pdfText);

      // 1b. Reject shipping notifications — skipped for automated email_amazon
      // ingestion, since the Gmail search is already scoped to
      // from:auto-confirm@amazon.com (order confirmations only, not shipping
      // status emails), and this heuristic false-positives on the delivery
      // estimate text present in normal order confirmations.
      if (source !== 'email_amazon' && isShippingNotification(pdfText)) {
        return [{ filename, skipped: true, reason: 'shipping_notification',
                  message: 'PDF appears to be a shipping notification, not an order receipt.' }];
      }
    }

    // 2. Claude extracts structured receipt data — always returns an array of orders
    let orders;
    try {
      orders = isImage
        ? await extractReceiptDataFromImage(buffer, contentType, anthropicApiKey, model_extraction_image)
        : await extractReceiptData(pdfText, anthropicApiKey, model_extraction);
    } catch (aiErr) {
      return [{ filename, error: `AI extraction failed: ${aiErr.message}` }];
    }

    // Apply QBO purchase ID as order_number fallback (prevents re-importing same QBO purchase)
    if (qboPurchaseId) {
      for (const order of orders) {
        if (!order.order_number) order.order_number = `QBO-${qboPurchaseId}`;
      }
    }

    // Instacart receipts have no printed "Order #" — the order number is the id
    // in the rating URL (…/ratings/<orderNumber>), with the short link
    // (inst.cr/t/<token>) as a fallback.
    if (pdfText && /instacart/i.test(pdfText)) {
      // Tag as Instacart (drives the order-link in the UI) but KEEP the store
      // the AI extracted as the vendor (Costco, Sysco, etc.).
      receiptSource = 'instacart';
      const m = pdfText.match(/\/ratings\/(\d+)/) || pdfText.match(/inst\.cr\/t\/([A-Za-z0-9]+)/);
      if (m) {
        orders.forEach((order, i) => {
          if (!order.order_number) {
            order.order_number = orders.length > 1 ? `${m[1]}-${i + 1}` : m[1];
          }
        });
      }
    }

    // Photographed store receipts (WinCo, ChefStore, etc.) have no order number.
    // Fall back to the caller-supplied stable externalId so duplicate detection
    // still works on re-runs and the receipt isn't rejected below. When multiple
    // orders come out of one image, suffix by index to keep each key unique.
    if (externalId) {
      orders.forEach((order, i) => {
        if (!order.order_number) {
          order.order_number = orders.length > 1 ? `${externalId}-${i + 1}` : externalId;
        }
      });
    }

    // Final fallback: a photographed store receipt (the "Scan Receipt" flow)
    // often has no printed order number and no caller-supplied externalId. Rather
    // than reject it, synthesize a stable key from the receipt's OWN extracted
    // fields (vendor + date + total + subtotal) so it imports and still dedups if
    // the same receipt is scanned again. Only fails if the AI got nothing usable.
    orders.forEach((order, i) => {
      if (order.order_number) return;
      const key = [normalizeVendor(order.vendor), order.order_date, order.total, order.subtotal]
        .map((x) => String(x ?? '').trim()).join('|');
      if (key.replace(/[|]/g, '').trim()) {
        const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
        order.order_number = orders.length > 1 ? `SCAN-${hash}-${i + 1}` : `SCAN-${hash}`;
      }
    });

    if (!orders.length) {
      return [{ filename, error: 'Could not extract any order data from PDF.' }];
    }

    // 3–9. Process each order in the PDF as a separate receipt record
    const orderResults = [];
    for (const receiptData of orders) {
      const { order_number, order_date, subtotal, tax, total, items,
              payment_instrument } = receiptData;
      // Normalize the card to a clean last-4 (strip Excel `="1234"` escaping,
      // "ending in", spaces, etc.) so it matches card_account_mappings for
      // personal-card exclusion + card→account mapping, regardless of source.
      const card_last4 = (() => {
        const d = String(receiptData.card_last4 ?? '').replace(/\D/g, '');
        return d ? d.slice(-4) : null;
      })();
      const vendor = normalizeVendor(receiptData.vendor);

      if (!order_number) {
        orderResults.push({ filename, error: 'Could not extract order number from PDF.' });
        continue;
      }

      // 3. Duplicate check
      const dupCheck = await query(
        `SELECT id, status FROM receipts WHERE company_id = $1 AND order_number = $2`,
        [companyId, order_number]
      );
      if (dupCheck.rows.length) {
        orderResults.push({
          filename, order_number,
          skipped: true, reason: 'duplicate',
          existing_status: dupCheck.rows[0].status,
        });
        continue;
      }

      // 4. AI categorization
      let categorized = [];
      if (items?.length && accounts.length) {
        try {
          categorized = await categorizeLineItems(items, accounts, classes, memory, rulesPrompt, anthropicApiKey, model_categorization, vendor);
        } catch (catErr) {
          console.error('[receipt] categorization failed:', catErr.message);
          categorized = (items || []).map((it) => ({
            ...it, qbo_account_id: null, qbo_class_id: null, confidence: 0, reasoning: '',
          }));
        }
      } else {
        categorized = (items || []).map((it) => ({
          ...it, qbo_account_id: null, qbo_class_id: null, confidence: 0, reasoning: '',
        }));
      }

      // 5. Apply categorization rules (post-AI override)
      if (rules.length) {
        categorized = categorized.map((item) => {
          const override = applyRules(item, vendor, rules, accounts);
          return { ...item, ...override };
        });
      }

      // 6. Save receipt record — PDF bytes stored in the DB (pdf_data)
      const receiptRes = await query(
        `INSERT INTO receipts
           (company_id, order_number, order_date, vendor, subtotal, tax, total,
            pdf_filename, card_last4, payment_instrument, pdf_data, delivery_address, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING id`,
        [companyId, order_number, order_date || null, vendor || 'Unknown',
         subtotal || null, tax || null, total || null,
         filename, card_last4 || null, payment_instrument || null, buffer,
         deliveryAddress || null, receiptSource]
      );
      const receiptId = receiptRes.rows[0].id;

      // Link to the originating QBO purchase (separate UPDATE so regular uploads
      // still work even before the qbo_purchase_id column migration has run)
      if (qboPurchaseId) {
        await query(
          `UPDATE receipts SET qbo_purchase_id = $1 WHERE id = $2`,
          [qboPurchaseId, receiptId]
        ).catch(() => {}); // no-op if column doesn't exist yet
      }

      // 7. Also write PDF to disk as a fallback (legacy path / QBO attach)
      try {
        await fs.promises.writeFile(path.join(UPLOAD_DIR, `${receiptId}.pdf`), buffer);
      } catch (fsErr) {
        console.error('[receipt] failed to save PDF to disk:', fsErr.message);
      }

      // 8 + 9. Save line items and upsert catalog in one pass so each receipt_item
      //        can be linked back to its shopping_item_raw row via raw_item_id.
      const receiptStatusRes = await query(`SELECT status FROM receipts WHERE id = $1`, [receiptId]);
      const receiptStatus = receiptStatusRes.rows[0]?.status;
      const purchaseDate = order_date || null;
      const vendorName = vendor || 'Unknown';

      for (const item of categorized) {
        // Insert receipt line item — capture id so we can link it below
        const riRes = await query(
          `INSERT INTO receipt_items
             (receipt_id, description, quantity, quantity_unit, unit_price, total,
              qbo_account_id, qbo_class_id, ai_confidence, pack)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING id`,
          [receiptId, item.description, item.quantity ?? 1, item.quantity_unit || 'each',
           item.unit_price ?? null, item.total ?? null,
           item.qbo_account_id || null, item.qbo_class_id || null,
           item.confidence ?? null, item.pack ?? null]
        );
        const receiptItemId = riRes.rows[0]?.id;

        if (!item.description?.trim() || receiptStatus === 'excluded') continue;
        const desc = item.description.trim();

        const upsertRes = await query(
          `INSERT INTO shopping_item_raw
             (company_id, description_raw, vendor, last_price, last_purchase_date, purchase_count)
           VALUES ($1, lower(trim($2)), $3, $4, $5, 1)
           ON CONFLICT (company_id, description_raw, vendor) DO UPDATE SET
             last_price         = CASE WHEN EXCLUDED.last_purchase_date >= COALESCE(shopping_item_raw.last_purchase_date, '1900-01-01') THEN EXCLUDED.last_price ELSE shopping_item_raw.last_price END,
             last_purchase_date = GREATEST(shopping_item_raw.last_purchase_date, EXCLUDED.last_purchase_date),
             purchase_count     = shopping_item_raw.purchase_count + 1,
             updated_at         = NOW()
           RETURNING id, (xmax = 0) AS is_new`,
          [companyId, desc, vendorName, item.total ?? null, purchaseDate]
        );

        const rawId = upsertRes.rows[0]?.id;

        // Link the receipt line item to its catalog entry
        if (rawId && receiptItemId) {
          await query(
            `UPDATE receipt_items SET raw_item_id = $1 WHERE id = $2`,
            [rawId, receiptItemId]
          );
        }
        // (Former shopping_items fuzzy-match step removed — that legacy catalog
        //  was retired; canonical items now live in `ingredients`.)
      }

      orderResults.push({
        filename, order_number, order_date,
        vendor: vendor || 'Unknown', total,
        items: categorized.length, receipt_id: receiptId,
      });
    }

    return orderResults;
  } catch (err) {
    console.error('[receipt] error processing', filename, err);
    return [{ filename, error: err.message }];
  }
}
