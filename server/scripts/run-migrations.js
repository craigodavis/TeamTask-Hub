/**
 * Run migrations so company_integrations exists in the same schema as the app (DB_SCHEMA).
 * Usage: from server folder: node scripts/run-migrations.js
 */
import { query } from '../db.js';

const MIGRATIONS = [
  // 002: company_integrations table
  `CREATE TABLE IF NOT EXISTS company_integrations (
    company_id     UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    square_access_token VARCHAR(500),
    square_env         VARCHAR(50),
    twilio_account_sid VARCHAR(100),
    twilio_auth_token  VARCHAR(100),
    twilio_phone_number VARCHAR(50),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by    UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  // 003: square_application_id
  `ALTER TABLE company_integrations
   ADD COLUMN IF NOT EXISTS square_application_id VARCHAR(100)`,
  // 004: password_reset_tokens
  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires_at ON password_reset_tokens(expires_at)`,
  // 005: mail config
  `ALTER TABLE company_integrations
   ADD COLUMN IF NOT EXISTS mail_host VARCHAR(255),
   ADD COLUMN IF NOT EXISTS mail_port INTEGER,
   ADD COLUMN IF NOT EXISTS mail_user VARCHAR(255),
   ADD COLUMN IF NOT EXISTS mail_pass VARCHAR(500),
   ADD COLUMN IF NOT EXISTS mail_from VARCHAR(255),
   ADD COLUMN IF NOT EXISTS mail_secure BOOLEAN DEFAULT false`,
  // 006: weekly task day of week (0=Sun, 1=Mon, ... 6=Sat)
  `ALTER TABLE task_list_templates ADD COLUMN IF NOT EXISTS day_of_week INTEGER`,
  // 007: monthly (day_of_month 1-31), yearly (recur_month 1-12, recur_day 1-31)
  `ALTER TABLE task_list_templates
   ADD COLUMN IF NOT EXISTS day_of_month INTEGER,
   ADD COLUMN IF NOT EXISTS recur_month INTEGER,
   ADD COLUMN IF NOT EXISTS recur_day INTEGER`,
  // 008: locations and junction tables (user_locations, announcement_locations, task_list_template_locations)
  `CREATE TABLE IF NOT EXISTS locations (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name       VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS user_locations (
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, location_id)
  )`,
  `CREATE TABLE IF NOT EXISTS announcement_locations (
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    location_id     UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    PRIMARY KEY (announcement_id, location_id)
  )`,
  `CREATE TABLE IF NOT EXISTS task_list_template_locations (
    template_id UUID NOT NULL REFERENCES task_list_templates(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    PRIMARY KEY (template_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_locations_company_id ON locations(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_user_locations_user_id ON user_locations(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_user_locations_location_id ON user_locations(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_announcement_locations_announcement_id ON announcement_locations(announcement_id)`,
  `CREATE INDEX IF NOT EXISTS idx_announcement_locations_location_id ON announcement_locations(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_task_list_template_locations_template_id ON task_list_template_locations(template_id)`,
  `CREATE INDEX IF NOT EXISTS idx_task_list_template_locations_location_id ON task_list_template_locations(location_id)`,
  // 012: Campaign Monitor settings moved to Club Steward — drop legacy columns if present
  `ALTER TABLE company_integrations
   DROP COLUMN IF EXISTS campaign_monitor_api_key,
   DROP COLUMN IF EXISTS campaign_monitor_api_clientid,
   DROP COLUMN IF EXISTS campaign_monitor_api_secret`,
  // 014: debt report — month/year ending balances
  `CREATE TABLE IF NOT EXISTS debt_monthly_balances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    year INTEGER NOT NULL CHECK (year >= 1900 AND year <= 2100),
    month INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
    ending_balance NUMERIC(14, 2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (company_id, year, month)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_debt_monthly_balances_company_year ON debt_monthly_balances(company_id, year)`,
  // 015: debt ceiling
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS debt_ceiling NUMERIC(14, 2)`,
  // 013: QBO integration columns
  `ALTER TABLE company_integrations
   ADD COLUMN IF NOT EXISTS qbo_access_token     TEXT,
   ADD COLUMN IF NOT EXISTS qbo_refresh_token    TEXT,
   ADD COLUMN IF NOT EXISTS qbo_token_expires_at TIMESTAMPTZ,
   ADD COLUMN IF NOT EXISTS qbo_realm_id         VARCHAR(50),
   ADD COLUMN IF NOT EXISTS qbo_environment      VARCHAR(20) DEFAULT 'production',
   ADD COLUMN IF NOT EXISTS qbo_pending_state    VARCHAR(200)`,
  // 014: QBO reference data
  `CREATE TABLE IF NOT EXISTS qbo_accounts (
    company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    qbo_id               VARCHAR(50) NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    fully_qualified_name VARCHAR(500),
    account_type         VARCHAR(100),
    account_sub_type     VARCHAR(100),
    active               BOOLEAN NOT NULL DEFAULT true,
    synced_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, qbo_id)
  )`,
  `CREATE TABLE IF NOT EXISTS qbo_classes (
    company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    qbo_id               VARCHAR(50) NOT NULL,
    name                 VARCHAR(255) NOT NULL,
    fully_qualified_name VARCHAR(500),
    parent_id            VARCHAR(50),
    active               BOOLEAN NOT NULL DEFAULT true,
    synced_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, qbo_id)
  )`,
  // 016: receipts, receipt_items, product_memory
  `CREATE TABLE IF NOT EXISTS receipts (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    order_number VARCHAR(100) NOT NULL,
    order_date   DATE,
    vendor       VARCHAR(100) NOT NULL DEFAULT 'Amazon',
    subtotal     NUMERIC(10,2),
    tax          NUMERIC(10,2),
    total        NUMERIC(10,2),
    pdf_filename VARCHAR(255),
    status       VARCHAR(20) NOT NULL DEFAULT 'pending',
    imported_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, order_number)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_receipts_company_id ON receipts(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_receipts_company_status ON receipts(company_id, status)`,
  `CREATE TABLE IF NOT EXISTS receipt_items (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id     UUID NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
    description    TEXT NOT NULL,
    quantity       NUMERIC(10,3) DEFAULT 1,
    unit_price     NUMERIC(10,2),
    total          NUMERIC(10,2),
    qbo_account_id VARCHAR(50),
    qbo_class_id   VARCHAR(50),
    ai_confidence  NUMERIC(3,2),
    item_status    VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt_id ON receipt_items(receipt_id)`,
  `CREATE TABLE IF NOT EXISTS product_memory (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    product_pattern TEXT NOT NULL,
    qbo_account_id  VARCHAR(50),
    qbo_class_id    VARCHAR(50),
    usage_count     INTEGER NOT NULL DEFAULT 1,
    last_used_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, product_pattern)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_product_memory_company_id ON product_memory(company_id)`,
  // 017: categorization rules
  `CREATE TABLE IF NOT EXISTS categorization_rules (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    priority    INTEGER NOT NULL DEFAULT 100,
    if_description_contains TEXT,
    if_vendor               VARCHAR(100),
    if_account_type_contains TEXT,
    then_account_id   VARCHAR(50),
    then_class_id     VARCHAR(50),
    then_clear        BOOLEAN NOT NULL DEFAULT false,
    notes       TEXT,
    active      BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cat_rules_company ON categorization_rules(company_id, priority)`,
  // 018: QBO export tracking
  `ALTER TABLE receipts
   ADD COLUMN IF NOT EXISTS qbo_transaction_id VARCHAR(50),
   ADD COLUMN IF NOT EXISTS exported_at TIMESTAMPTZ`,
  `ALTER TABLE company_integrations
   ADD COLUMN IF NOT EXISTS qbo_payment_account_id VARCHAR(50)`,
  // 019: Amazon order history payments
  `CREATE TABLE IF NOT EXISTS amazon_payments (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id           UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    payment_reference_id VARCHAR(100) NOT NULL,
    payment_date         DATE,
    payment_amount       NUMERIC(10,2),
    payment_instrument   VARCHAR(50),
    card_last4           VARCHAR(10),
    order_ids            TEXT[] NOT NULL DEFAULT '{}',
    imported_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, payment_reference_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_amazon_payments_company ON amazon_payments(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_amazon_payments_date ON amazon_payments(company_id, payment_date)`,
  // 020: item-level data per shipment (enables Option C: split QBO updates by shipment)
  `CREATE TABLE IF NOT EXISTS amazon_payment_items (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES amazon_payments(id) ON DELETE CASCADE,
    order_id   VARCHAR(50) NOT NULL,
    asin       VARCHAR(20),
    title      TEXT NOT NULL,
    item_subtotal  NUMERIC(10,2),
    item_tax       NUMERIC(10,2),
    item_total     NUMERIC(10,2),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_amazon_payment_items_payment ON amazon_payment_items(payment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_amazon_payment_items_order ON amazon_payment_items(order_id)`,
  // 021: card last4 on receipts (extracted from PDF)
  `ALTER TABLE receipts
   ADD COLUMN IF NOT EXISTS card_last4 VARCHAR(10),
   ADD COLUMN IF NOT EXISTS payment_instrument VARCHAR(50)`,
  // 022: card → QBO payment account mappings
  `CREATE TABLE IF NOT EXISTS card_account_mappings (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    card_last4     VARCHAR(10) NOT NULL,
    card_label     VARCHAR(100),
    qbo_account_id VARCHAR(50) NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, card_last4)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_card_mappings_company ON card_account_mappings(company_id)`,
  // 047: personal_use flag on card_account_mappings
  `ALTER TABLE card_account_mappings
   ADD COLUMN IF NOT EXISTS personal_use BOOLEAN NOT NULL DEFAULT FALSE`,
  // 048: allow null qbo_account_id for personal-use cards
  `ALTER TABLE card_account_mappings
   ALTER COLUMN qbo_account_id DROP NOT NULL`,
  // 049: classification (Asset/Liability/Equity/Revenue/Expense) on qbo_accounts
  `ALTER TABLE qbo_accounts
   ADD COLUMN IF NOT EXISTS classification VARCHAR(50)`,
  // 050: rule_applied label on receipt_items
  `ALTER TABLE receipt_items
   ADD COLUMN IF NOT EXISTS rule_applied VARCHAR(255)`,
  // 051: square user exclusions for daily auto-sync
  `CREATE TABLE IF NOT EXISTS square_user_exclusions (
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    square_team_member_id VARCHAR(100) NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, square_team_member_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_square_user_exclusions_company ON square_user_exclusions(company_id)`,
  // 052: square catalog category correction map (pre-2023 items categorized differently)
  `CREATE TABLE IF NOT EXISTS square_catalog_category_map (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    catalog_item_id VARCHAR(256) NOT NULL UNIQUE,
    item_name       VARCHAR(500),
    category_name   VARCHAR(256) NOT NULL,
    category_id     VARCHAR(256),
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by      UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_square_catalog_category_map_item ON square_catalog_category_map(catalog_item_id)`,
  // 053: Square AI journal — logs every Ask query for learning and debugging
  `CREATE TABLE IF NOT EXISTS square_ai_journal (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    question     TEXT NOT NULL,
    generated_sql TEXT,
    success      BOOLEAN NOT NULL DEFAULT false,
    error_message TEXT,
    row_count    INTEGER,
    thumbs_up    BOOLEAN,
    notes        TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_square_ai_journal_created ON square_ai_journal(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_square_ai_journal_success ON square_ai_journal(success, created_at DESC)`,
  // 054: Square AI facts — permanent business knowledge always injected into system prompt
  `CREATE TABLE IF NOT EXISTS square_ai_facts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category   VARCHAR(100) NOT NULL DEFAULT 'General',
    content    TEXT NOT NULL,
    active     BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_square_ai_facts_active ON square_ai_facts(active, sort_order)`,
  // 055: Square AI lessons — curated corrections promoted from journal
  `CREATE TABLE IF NOT EXISTS square_ai_lessons (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content    TEXT NOT NULL,
    journal_id UUID REFERENCES square_ai_journal(id) ON DELETE SET NULL,
    active     BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_square_ai_lessons_active ON square_ai_lessons(active, created_at)`,
  // 056: Scheduled reports
  `CREATE TABLE IF NOT EXISTS scheduled_reports (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name          VARCHAR(255) NOT NULL,
    description   TEXT,
    sql_query     TEXT NOT NULL,
    frequency     VARCHAR(20) NOT NULL CHECK (frequency IN ('daily','weekly','monthly','yearly')),
    day_of_week   INTEGER CHECK (day_of_week BETWEEN 0 AND 6),
    day_of_month  INTEGER CHECK (day_of_month BETWEEN 1 AND 31),
    send_month    INTEGER CHECK (send_month BETWEEN 1 AND 12),
    send_time     TIME NOT NULL DEFAULT '08:00',
    start_date    DATE,
    end_date      DATE,
    active        BOOLEAN NOT NULL DEFAULT true,
    last_ran_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by    UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scheduled_reports_company ON scheduled_reports(company_id, active)`,
  // 057: Scheduled report recipients
  `CREATE TABLE IF NOT EXISTS scheduled_report_recipients (
    report_id UUID NOT NULL REFERENCES scheduled_reports(id) ON DELETE CASCADE,
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (report_id, user_id)
  )`,
  // 058: Scheduled report runs (history + token for public view)
  `CREATE TABLE IF NOT EXISTS scheduled_report_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id       UUID NOT NULL REFERENCES scheduled_reports(id) ON DELETE CASCADE,
    ran_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status          VARCHAR(20) NOT NULL DEFAULT 'success',
    rows_returned   INTEGER,
    sms_sent_count  INTEGER,
    error_message   TEXT,
    view_token      UUID NOT NULL DEFAULT gen_random_uuid(),
    token_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '7 days',
    result_data     JSONB,
    result_fields   JSONB
  )`,
  `CREATE INDEX IF NOT EXISTS idx_report_runs_report ON scheduled_report_runs(report_id, ran_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_report_runs_token ON scheduled_report_runs(view_token)`,
  // 059: Add params (template variables) to scheduled_reports
  `ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS params JSONB NOT NULL DEFAULT '[]'`,
  // 060: Store evaluated param snapshot on each run for display in report header
  `ALTER TABLE scheduled_report_runs ADD COLUMN IF NOT EXISTS params_snapshot JSONB NOT NULL DEFAULT '[]'`,
  // 061: Company timezone for scheduled reports and date expressions
  `ALTER TABLE companies ADD COLUMN IF NOT EXISTS timezone VARCHAR(100) NOT NULL DEFAULT 'UTC'`,

  // 062: Commerce7 integration credentials on company_integrations
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS c7_tenant_slug    VARCHAR(200),
     ADD COLUMN IF NOT EXISTS c7_tenant_id      VARCHAR(200),
     ADD COLUMN IF NOT EXISTS c7_api_base_url   VARCHAR(500),
     ADD COLUMN IF NOT EXISTS c7_api_key        TEXT`,

  // 063: product schema + products master table
  `CREATE SCHEMA IF NOT EXISTS product`,
  `CREATE TABLE IF NOT EXISTS product.products (
     id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id     UUID         NOT NULL,
     name           VARCHAR(500) NOT NULL,
     description    TEXT,
     vintage        SMALLINT,
     varietal       VARCHAR(200),
     wine_style     VARCHAR(50),
     appellation    VARCHAR(200),
     region         VARCHAR(200),
     country        VARCHAR(100) DEFAULT 'USA',
     alcohol_pct    NUMERIC(5,2),
     is_available   BOOLEAN      NOT NULL DEFAULT true,
     is_archived    BOOLEAN      NOT NULL DEFAULT false,
     display_order  INTEGER      NOT NULL DEFAULT 0,
     internal_notes TEXT,
     images         JSONB        NOT NULL DEFAULT '[]',
     created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
     created_by     UUID,
     updated_by     UUID
   )`,
  `CREATE INDEX IF NOT EXISTS idx_products_company       ON product.products(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_products_company_avail ON product.products(company_id, is_available, is_archived)`,
  `CREATE INDEX IF NOT EXISTS idx_products_vintage       ON product.products(company_id, vintage)`,
  `CREATE INDEX IF NOT EXISTS idx_products_varietal      ON product.products(company_id, varietal)`,

  // 064: product_variants (SKUs per product)
  `CREATE TABLE IF NOT EXISTS product.product_variants (
     id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
     product_id    UUID        NOT NULL REFERENCES product.products(id) ON DELETE CASCADE,
     company_id    UUID        NOT NULL,
     volume_format VARCHAR(50) NOT NULL DEFAULT '750ml',
     sku           VARCHAR(100),
     price_cents   INTEGER,
     is_default    BOOLEAN     NOT NULL DEFAULT false,
     is_available  BOOLEAN     NOT NULL DEFAULT true,
     taxable       BOOLEAN     NOT NULL DEFAULT true,
     weight_oz     NUMERIC(7,2),
     ordinal       INTEGER     NOT NULL DEFAULT 0,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE(product_id, volume_format)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_variants_product ON product.product_variants(product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_variants_company ON product.product_variants(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_variants_sku     ON product.product_variants(company_id, sku)`,

  // 065: c7_products (Commerce7-specific overlay fields)
  `CREATE TABLE IF NOT EXISTS product.c7_products (
     product_id         UUID PRIMARY KEY REFERENCES product.products(id) ON DELETE CASCADE,
     company_id         UUID    NOT NULL,
     c7_product_id      VARCHAR(200) UNIQUE,
     c7_handle          VARCHAR(500),
     teaser             TEXT,
     winemaker_notes    TEXT,
     residual_sugar     VARCHAR(100),
     food_pairings      TEXT[]  NOT NULL DEFAULT '{}',
     awards             JSONB   NOT NULL DEFAULT '[]',
     club_eligible      BOOLEAN NOT NULL DEFAULT false,
     available_channels TEXT[]  NOT NULL DEFAULT '{}',
     seo_title          VARCHAR(500),
     seo_description    TEXT,
     tags               TEXT[]  NOT NULL DEFAULT '{}',
     sort_position      INTEGER,
     c7_created_at      TIMESTAMPTZ,
     c7_updated_at      TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_products_company   ON product.c7_products(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_products_c7_id     ON product.c7_products(c7_product_id)`,

  // 066: c7_variant_data
  `CREATE TABLE IF NOT EXISTS product.c7_variant_data (
     variant_id         UUID PRIMARY KEY REFERENCES product.product_variants(id) ON DELETE CASCADE,
     company_id         UUID NOT NULL,
     c7_variant_id      VARCHAR(200) UNIQUE,
     member_price_cents INTEGER,
     inventory_on_hand  INTEGER,
     c7_updated_at      TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_variant_company ON product.c7_variant_data(company_id)`,

  // 067: square_items (Square-specific overlay)
  `CREATE TABLE IF NOT EXISTS product.square_items (
     product_id           UUID PRIMARY KEY REFERENCES product.products(id) ON DELETE CASCADE,
     company_id           UUID    NOT NULL,
     square_item_id       VARCHAR(200) UNIQUE,
     abbreviation         VARCHAR(24),
     square_category_id   VARCHAR(100),
     tax_ids              TEXT[]  NOT NULL DEFAULT '{}',
     modifier_list_info   JSONB   NOT NULL DEFAULT '[]',
     available_online     BOOLEAN NOT NULL DEFAULT true,
     available_for_pickup BOOLEAN NOT NULL DEFAULT true,
     skip_modifier_screen BOOLEAN NOT NULL DEFAULT false,
     sq_updated_at        TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_square_items_company ON product.square_items(company_id)`,

  // 068: square_variation_data
  `CREATE TABLE IF NOT EXISTS product.square_variation_data (
     variant_id                UUID PRIMARY KEY REFERENCES product.product_variants(id) ON DELETE CASCADE,
     company_id                UUID    NOT NULL,
     square_variation_id       VARCHAR(200) UNIQUE,
     pricing_type              VARCHAR(30) DEFAULT 'FIXED_PRICING',
     inventory_alert_type      VARCHAR(30) DEFAULT 'NONE',
     inventory_alert_threshold INTEGER,
     location_overrides        JSONB   NOT NULL DEFAULT '[]',
     sellable                  BOOLEAN NOT NULL DEFAULT true,
     stockable                 BOOLEAN NOT NULL DEFAULT true,
     sq_updated_at             TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sq_variation_company ON product.square_variation_data(company_id)`,

  // 069: sync_status (per product per system)
  `CREATE TABLE IF NOT EXISTS product.sync_status (
     id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id     UUID        NOT NULL,
     product_id     UUID        NOT NULL REFERENCES product.products(id) ON DELETE CASCADE,
     system         VARCHAR(30) NOT NULL,
     needs_push     BOOLEAN     NOT NULL DEFAULT true,
     last_synced_at TIMESTAMPTZ,
     sync_error     TEXT,
     retry_count    SMALLINT    NOT NULL DEFAULT 0,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE(product_id, system)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sync_status_company    ON product.sync_status(company_id, system)`,
  `CREATE INDEX IF NOT EXISTS idx_sync_status_needs_push ON product.sync_status(company_id, needs_push) WHERE needs_push = true`,

  // 070: webhook_events (raw inbound payloads from C7 / Square)
  `CREATE TABLE IF NOT EXISTS product.webhook_events (
     id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id        UUID,
     source            VARCHAR(30) NOT NULL,
     event_type        VARCHAR(200),
     external_event_id VARCHAR(200),
     raw_payload       JSONB       NOT NULL,
     received_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     processed_at      TIMESTAMPTZ,
     process_error     TEXT,
     product_id        UUID        REFERENCES product.products(id) ON DELETE SET NULL,
     UNIQUE(source, external_event_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_webhook_company  ON product.webhook_events(company_id, source)`,
  `CREATE INDEX IF NOT EXISTS idx_webhook_unproc   ON product.webhook_events(processed_at) WHERE processed_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_webhook_received ON product.webhook_events(received_at DESC)`,

  // 071: inventory_counts (monthly count sessions)
  `CREATE TABLE IF NOT EXISTS product.inventory_counts (
     id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id   UUID        NOT NULL,
     count_month  DATE        NOT NULL,
     location_id  UUID,
     status       VARCHAR(20) NOT NULL DEFAULT 'open',
     notes        TEXT,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by   UUID        NOT NULL,
     submitted_at TIMESTAMPTZ,
     submitted_by UUID,
     approved_at  TIMESTAMPTZ,
     approved_by  UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_inv_counts_unique ON product.inventory_counts(company_id, count_month, COALESCE(location_id, '00000000-0000-0000-0000-000000000000'::uuid))`,
  `CREATE INDEX IF NOT EXISTS idx_inv_counts_company ON product.inventory_counts(company_id, count_month DESC)`,

  // 072: inventory_lines (per-SKU entries per count session)
  `CREATE TABLE IF NOT EXISTS product.inventory_lines (
     id             UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
     count_id       UUID     NOT NULL REFERENCES product.inventory_counts(id) ON DELETE CASCADE,
     company_id     UUID     NOT NULL,
     variant_id     UUID     NOT NULL REFERENCES product.product_variants(id) ON DELETE RESTRICT,
     cases_count    SMALLINT NOT NULL DEFAULT 0 CHECK (cases_count >= 0),
     bottles_count  SMALLINT NOT NULL DEFAULT 0 CHECK (bottles_count >= 0),
     total_bottles  SMALLINT GENERATED ALWAYS AS (cases_count * 12 + bottles_count) STORED,
     entered_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     entered_by     UUID     NOT NULL,
     last_edited_at TIMESTAMPTZ,
     last_edited_by UUID,
     notes          TEXT,
     UNIQUE(count_id, variant_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_inv_lines_count   ON product.inventory_lines(count_id)`,
  `CREATE INDEX IF NOT EXISTS idx_inv_lines_variant ON product.inventory_lines(variant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_inv_lines_company ON product.inventory_lines(company_id)`,

  // 073: Add triggered_by to scheduled_report_runs (manual run tracking)
  `ALTER TABLE scheduled_report_runs ADD COLUMN IF NOT EXISTS triggered_by UUID REFERENCES users(id) ON DELETE SET NULL`,

  // 074: Query actions
  `CREATE TABLE IF NOT EXISTS query_actions (
    id                     UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id              UUID    NOT NULL REFERENCES scheduled_reports(id) ON DELETE CASCADE,
    name                   VARCHAR(255) NOT NULL,
    action_type            SMALLINT     NOT NULL DEFAULT 1,
    config                 JSONB        NOT NULL DEFAULT '{}',
    notify_once_per_status BOOLEAN      NOT NULL DEFAULT false,
    is_active              BOOLEAN      NOT NULL DEFAULT true,
    sort_order             INTEGER      NOT NULL DEFAULT 0,
    created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    created_by             UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_query_actions_report ON query_actions(report_id, is_active)`,

  // 075: Query action conditions — all conditions in same group ANDed; groups ORed
  `CREATE TABLE IF NOT EXISTS query_action_conditions (
    id              UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
    action_id       UUID    NOT NULL REFERENCES query_actions(id) ON DELETE CASCADE,
    field_name      VARCHAR(255) NOT NULL,
    operator        VARCHAR(20)  NOT NULL
                    CHECK (operator IN ('=','!=','>','<','>=','<=','contains','not_contains','in','not_in')),
    field_value     VARCHAR(500) NOT NULL,
    condition_group INTEGER      NOT NULL DEFAULT 1,
    sort_order      INTEGER      NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qac_action ON query_action_conditions(action_id)`,

  // 076: Query action recipients — who gets notified (field from row, static value, or system user)
  `CREATE TABLE IF NOT EXISTS query_action_recipients (
    id             UUID   PRIMARY KEY DEFAULT gen_random_uuid(),
    action_id      UUID   NOT NULL REFERENCES query_actions(id) ON DELETE CASCADE,
    channel        VARCHAR(10)  NOT NULL CHECK (channel IN ('sms','email')),
    recipient_type VARCHAR(10)  NOT NULL CHECK (recipient_type IN ('field','static','user')),
    value          VARCHAR(500) NOT NULL,
    label          VARCHAR(100),
    sort_order     INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qar_action ON query_action_recipients(action_id)`,

  // 077: Query action run details — per-row delivery log; supports dedup via row_key + triggered_status
  `CREATE TABLE IF NOT EXISTS query_action_run_details (
    id               UUID   PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id           UUID   NOT NULL REFERENCES scheduled_report_runs(id) ON DELETE CASCADE,
    action_id        UUID   NOT NULL REFERENCES query_actions(id) ON DELETE CASCADE,
    row_data         JSONB  NOT NULL,
    row_key          VARCHAR(500),
    recipient        VARCHAR(255),
    status           VARCHAR(20)  NOT NULL DEFAULT 'sent'
                     CHECK (status IN ('sent','failed','skipped','suppressed')),
    triggered_status VARCHAR(100),
    error_message    TEXT,
    sent_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qard_run       ON query_action_run_details(run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_qard_action    ON query_action_run_details(action_id)`,
  `CREATE INDEX IF NOT EXISTS idx_qard_dedup     ON query_action_run_details(action_id, row_key, triggered_status, sent_at DESC)`,

  // 078: Service tokens — named, revocable API keys for agents / integrations (no human login required)
  `CREATE TABLE IF NOT EXISTS service_tokens (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name         TEXT        NOT NULL,
    token_hash   TEXT        NOT NULL UNIQUE,
    role         TEXT        NOT NULL DEFAULT 'manager'
                             CHECK (role IN ('manager', 'owner')),
    created_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ
  )`,
  `CREATE INDEX IF NOT EXISTS idx_service_tokens_company ON service_tokens(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_service_tokens_hash    ON service_tokens(token_hash) WHERE revoked_at IS NULL`,

  // 079: Betty recommendations — agent's suggested categorizations vs human bookkeeper
  // Read-only comparison: no changes are written to QBO, just stored here for review
  `CREATE TABLE IF NOT EXISTS betty_recommendations (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    qbo_txn_id          TEXT        NOT NULL,
    qbo_txn_type        TEXT        NOT NULL,   -- Purchase, JournalEntry, Deposit, etc.
    txn_date            DATE        NOT NULL,
    txn_amount          NUMERIC(12,2),
    txn_description     TEXT,
    payee_name          TEXT,
    -- What the human bookkeeper has in QBO right now
    bookkeeper_account_id    TEXT,
    bookkeeper_account_name  TEXT,
    bookkeeper_class_id      TEXT,
    bookkeeper_class_name    TEXT,
    -- What Betty recommends
    betty_account_id    TEXT,
    betty_account_name  TEXT,
    betty_class_id      TEXT,
    betty_class_name    TEXT,
    betty_reasoning     TEXT,
    betty_confidence    TEXT CHECK (betty_confidence IN ('high','medium','low')),
    -- Review outcome
    status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','agree','disagree','needs_review')),
    reviewer_note       TEXT,
    reviewed_by         UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (company_id, qbo_txn_id, qbo_txn_type)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_betty_company   ON betty_recommendations(company_id, txn_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_betty_status    ON betty_recommendations(company_id, status)`,

  // ── Migration 080: commerce7 schema ──────────────────────────────────────
  `CREATE SCHEMA IF NOT EXISTS commerce7`,

  // ── Migration 081: commerce7.customers ───────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.customers (
    id                     UUID        PRIMARY KEY,   -- C7's customer UUID
    company_id             UUID        NOT NULL,
    honorific              TEXT,
    first_name             TEXT,
    last_name              TEXT,
    birth_date             DATE,
    city                   TEXT,
    state_code             VARCHAR(10),
    zip_code               VARCHAR(20),
    country_code           VARCHAR(10),
    email_marketing_status TEXT,
    has_account            BOOLEAN     NOT NULL DEFAULT false,
    last_activity_date     TIMESTAMPTZ,
    emails                 JSONB       NOT NULL DEFAULT '[]',
    phones                 JSONB       NOT NULL DEFAULT '[]',
    clubs                  JSONB       NOT NULL DEFAULT '[]',
    order_information      JSONB,
    tags                   JSONB       NOT NULL DEFAULT '[]',
    metadata               JSONB,
    c7_created_at          TIMESTAMPTZ,
    c7_updated_at          TIMESTAMPTZ,
    synced_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_customers_company    ON commerce7.customers(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_customers_updated    ON commerce7.customers(company_id, c7_updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_customers_email      ON commerce7.customers USING gin(emails)`,

  // ── Migration 082: commerce7.orders ─────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.orders (
    id                     UUID        PRIMARY KEY,   -- C7's order UUID
    company_id             UUID        NOT NULL,
    order_number           INTEGER     NOT NULL,
    order_submitted_date   TIMESTAMPTZ,
    order_paid_date        TIMESTAMPTZ,
    order_fulfilled_date   TIMESTAMPTZ,
    order_source           TEXT,                      -- Internal, Web, API …
    customer_type          TEXT,                      -- New Customer, Repeat Customer …
    purchase_type          TEXT,                      -- Regular, Exchange, Club …
    previous_order_id      UUID,                      -- populated for exchanges
    previous_order_number  INTEGER,
    refund_order_id        UUID,
    payment_status         TEXT,
    compliance_status      TEXT,
    fulfillment_status     TEXT,
    shipping_status        TEXT,
    channel                TEXT,                      -- Inbound, Outbound …
    sales_attribute_code   TEXT,                      -- Club, Tasting Room, Web …
    pos_profile_id         UUID,
    customer_id            UUID        REFERENCES commerce7.customers(id) ON DELETE SET NULL,
    order_delivery_method  TEXT,
    tax_sale_type          TEXT,
    -- Monetary totals (cents — same as C7 API)
    sub_total              INTEGER     NOT NULL DEFAULT 0,
    ship_total             INTEGER     NOT NULL DEFAULT 0,
    tax_total              INTEGER     NOT NULL DEFAULT 0,
    duty_total             INTEGER     NOT NULL DEFAULT 0,
    bottle_deposit_total   INTEGER     NOT NULL DEFAULT 0,
    tip_total              INTEGER     NOT NULL DEFAULT 0,
    total                  INTEGER     NOT NULL DEFAULT 0,
    total_after_tip        INTEGER     NOT NULL DEFAULT 0,
    is_non_taxable         BOOLEAN     NOT NULL DEFAULT false,
    is_no_duty             BOOLEAN     NOT NULL DEFAULT false,
    loyalty_points_earned  INTEGER     NOT NULL DEFAULT 0,
    -- Billing address (denormalised for reporting — avoids joins)
    bill_to_first_name     TEXT,
    bill_to_last_name      TEXT,
    bill_to_city           TEXT,
    bill_to_state_code     TEXT,
    bill_to_zip_code       TEXT,
    bill_to_country_code   TEXT,
    -- Complex sub-objects stored as JSONB
    club                   JSONB,
    tenders                JSONB       NOT NULL DEFAULT '[]',
    taxes                  JSONB       NOT NULL DEFAULT '[]',
    fulfillments           JSONB       NOT NULL DEFAULT '[]',
    promotions             JSONB       NOT NULL DEFAULT '[]',
    coupons                JSONB       NOT NULL DEFAULT '[]',
    tags                   JSONB       NOT NULL DEFAULT '[]',
    metadata               JSONB,
    c7_created_at          TIMESTAMPTZ,
    c7_updated_at          TIMESTAMPTZ,
    synced_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_orders_company_date  ON commerce7.orders(company_id, order_submitted_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_orders_customer      ON commerce7.orders(customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_orders_number        ON commerce7.orders(company_id, order_number)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_orders_purchase_type ON commerce7.orders(company_id, purchase_type)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_orders_sales_attr    ON commerce7.orders(company_id, sales_attribute_code)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_c7_orders_co_num ON commerce7.orders(company_id, order_number)`,

  // ── Migration 083: commerce7.order_items ────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.order_items (
    id                     UUID        PRIMARY KEY,   -- C7's item UUID
    company_id             UUID        NOT NULL,
    order_id               UUID        NOT NULL REFERENCES commerce7.orders(id) ON DELETE CASCADE,
    purchase_type          TEXT,
    product_title          TEXT,
    product_slug           TEXT,
    item_type              TEXT,                      -- Wine, Merchandise, Fee …
    product_id             UUID,
    product_variant_id     UUID,
    product_variant_title  TEXT,
    sku                    TEXT,
    cost_of_good           INTEGER,                   -- cents
    price                  INTEGER,                   -- cents
    original_price         INTEGER,                   -- cents
    compare_price          INTEGER,                   -- cents
    quantity               INTEGER     NOT NULL DEFAULT 1,
    quantity_fulfilled     INTEGER     NOT NULL DEFAULT 0,
    tax                    INTEGER     NOT NULL DEFAULT 0,  -- cents
    tax_type               TEXT,
    bottle_deposit         INTEGER     NOT NULL DEFAULT 0,
    weight                 NUMERIC(8,3),
    volume_in_ml           INTEGER,
    alcohol_percentage     NUMERIC(5,2),
    department_code        TEXT,
    department_id          UUID,
    allocation_id          UUID,
    is_price_override      BOOLEAN     NOT NULL DEFAULT false,
    notes                  TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_items_order       ON commerce7.order_items(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_items_company     ON commerce7.order_items(company_id, order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_items_product     ON commerce7.order_items(product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_items_sku         ON commerce7.order_items(company_id, sku)`,

  // ── Migration 084: commerce7.sync_log ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.sync_log (
    id             BIGSERIAL   PRIMARY KEY,
    company_id     UUID        NOT NULL,
    entity         TEXT        NOT NULL,  -- 'customers' | 'orders'
    mode           TEXT        NOT NULL DEFAULT 'incremental',  -- 'full' | 'incremental'
    since          TIMESTAMPTZ,           -- incremental window start
    records_synced INTEGER     NOT NULL DEFAULT 0,
    error_message  TEXT,
    started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at    TIMESTAMPTZ
  )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_sync_log ON commerce7.sync_log(company_id, entity, started_at DESC)`,

  // ── Migration 085: gateway_actions ───────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS gateway_actions (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    -- Who submitted
    submitted_by_user   UUID        REFERENCES users(id) ON DELETE SET NULL,
    submitted_by_token  UUID        REFERENCES service_tokens(id) ON DELETE SET NULL,
    requested_by_label  TEXT        NOT NULL,           -- display name for audit log
    -- What to do
    service             TEXT        NOT NULL CHECK (service IN ('qbo','square','commerce7')),
    operation           TEXT        NOT NULL,           -- e.g. "Bill.create", "Payment.delete"
    payload             JSONB       NOT NULL DEFAULT '{}',
    -- Approval state
    status              TEXT        NOT NULL DEFAULT 'pending_approval'
                        CHECK (status IN ('pending_approval','executing','completed','failed','rejected')),
    auto_approve_at     TIMESTAMPTZ,                    -- NULL = manual-only
    -- Resolution
    approved_by         UUID        REFERENCES users(id) ON DELETE SET NULL,
    approved_at         TIMESTAMPTZ,
    rejected_by         UUID        REFERENCES users(id) ON DELETE SET NULL,
    rejected_at         TIMESTAMPTZ,
    rejection_note      TEXT,
    -- Execution result
    result              JSONB,
    error_message       TEXT,
    executed_at         TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_gwa_company_status ON gateway_actions(company_id, status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_gwa_auto_approve   ON gateway_actions(auto_approve_at) WHERE status = 'pending_approval'`,

  // ── Migration 086: gateway_approval_rules ────────────────────────────────
  `CREATE TABLE IF NOT EXISTS gateway_approval_rules (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name                TEXT        NOT NULL,
    -- Match criteria (glob patterns, NULL = match all)
    service_pattern     TEXT,                           -- e.g. "qbo", "*"
    operation_pattern   TEXT,                           -- e.g. "*.delete", "Bill.*"
    -- Approval behaviour
    require_approval    BOOLEAN     NOT NULL DEFAULT true,
    auto_approve_minutes INT,                           -- NULL = never auto-approve; 0 = immediate
    -- Order
    priority            INT         NOT NULL DEFAULT 100,
    enabled             BOOLEAN     NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_gwr_company ON gateway_approval_rules(company_id, priority)`,

  // ── Migration 087: priority on task_templates ────────────────────────────
  `ALTER TABLE task_templates ADD COLUMN IF NOT EXISTS priority VARCHAR(10) NOT NULL DEFAULT 'must'`,

  // ── Migration 088: wage_title on task list templates ─────────────────────
  `ALTER TABLE task_list_templates ADD COLUMN IF NOT EXISTS wage_title VARCHAR(256)`,

  // ── Migration 088: tri-state completion (status + reason) ────────────────
  `ALTER TABLE task_completions ADD COLUMN IF NOT EXISTS status VARCHAR(20)`,
  `ALTER TABLE task_completions ADD COLUMN IF NOT EXISTS reason TEXT`,

  // ── Migration 089: ops_manager_name on companies ─────────────────────────
  `ALTER TABLE companies ADD COLUMN IF NOT EXISTS ops_manager_name VARCHAR(200)`,

  // ── Migration 090: completion_sms_sent_at on task_assignments ─────────────
  `ALTER TABLE task_assignments ADD COLUMN IF NOT EXISTS completion_sms_sent_at TIMESTAMPTZ`,

  // ── Migration 091: tax_exempt_square_items ───────────────────────────────
  `CREATE TABLE IF NOT EXISTS tax_exempt_square_items (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    item_name   VARCHAR(500) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by  UUID        REFERENCES users(id),
    UNIQUE (company_id, item_name)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tax_exempt_company ON tax_exempt_square_items(company_id)`,

  // ── Migration 092: only_alert_if_rows on scheduled_reports ───────────────
  `ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS only_alert_if_rows BOOLEAN NOT NULL DEFAULT false`,

  // ── Migration 097: archived_at on task_assignments ───────────────────────
  `ALTER TABLE task_assignments ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`,

  // ── Migrations 093-096: Skynet agent scheduler ────────────────────────────
  `CREATE TABLE IF NOT EXISTS skynet_schedules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name            VARCHAR(300) NOT NULL,
    agent_id        VARCHAR(100) NOT NULL,
    agent_name      VARCHAR(200),
    prompt          TEXT NOT NULL,
    schedule_type   VARCHAR(50) NOT NULL DEFAULT 'once',
    cron_expression VARCHAR(100),
    fire_at         TIMESTAMPTZ,
    next_run_at     TIMESTAMPTZ,
    enabled         BOOLEAN NOT NULL DEFAULT true,
    last_run_at     TIMESTAMPTZ,
    last_issue_id   VARCHAR(200),
    run_count       INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by      UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_skynet_schedules_company ON skynet_schedules(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_skynet_schedules_next_run ON skynet_schedules(next_run_at) WHERE enabled = true`,
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS paperclip_base_url VARCHAR(500),
     ADD COLUMN IF NOT EXISTS paperclip_api_key  VARCHAR(500),
     ADD COLUMN IF NOT EXISTS paperclip_company_id VARCHAR(100),
     ADD COLUMN IF NOT EXISTS paperclip_default_goal_id VARCHAR(100)`,
  // ── Migration 161: Square catalog sync ───────────────────────────────────
  `ALTER TABLE square.catalog_item
     ADD COLUMN IF NOT EXISTS tax_ids        TEXT[],
     ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS is_deleted     BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE square.catalog_category
     ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS is_deleted     BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS square_catalog_sync_jobs (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     completed_at  TIMESTAMPTZ,
     status        VARCHAR(20) NOT NULL DEFAULT 'running',
     items_upserted  INTEGER NOT NULL DEFAULT 0,
     cats_upserted   INTEGER NOT NULL DEFAULT 0,
     error         TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sq_sync_jobs_company ON square_catalog_sync_jobs(company_id, started_at DESC)`,
  // ── Migration 165: square_sync_objects ───────────────────────────────────
  `CREATE TABLE IF NOT EXISTS square_sync_objects (
     id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id      UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     object_type     VARCHAR(50)  NOT NULL,
     label           VARCHAR(100) NOT NULL,
     enabled         BOOLEAN      NOT NULL DEFAULT false,
     sync_frequency  VARCHAR(20)  NOT NULL DEFAULT 'nightly',
     last_synced_at  TIMESTAMPTZ,
     last_sync_status VARCHAR(20),
     last_sync_count  INTEGER,
     last_sync_error  TEXT,
     next_sync_at    TIMESTAMPTZ,
     UNIQUE (company_id, object_type)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sq_sync_objects_company ON square_sync_objects(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sq_sync_objects_next ON square_sync_objects(next_sync_at) WHERE enabled = true`,

  // ── Migration 167: team_square schema ────────────────────────────────────
  `CREATE SCHEMA IF NOT EXISTS team_square`,

  // Catalog items — all Fivetran fields + API extras
  `CREATE TABLE IF NOT EXISTS team_square.catalog_item (
     id                          VARCHAR(100) PRIMARY KEY,
     name                        TEXT,
     description                 TEXT,
     description_html            TEXT,
     description_plaintext       TEXT,
     abbreviation                VARCHAR(50),
     label_color                 VARCHAR(20),
     available_online            BOOLEAN,
     available_for_pickup        BOOLEAN,
     available_electronically    BOOLEAN,
     category_id                 VARCHAR(100),
     image_url                   TEXT,
     image_ids                   TEXT[],
     product_type                VARCHAR(50),
     skip_modifier_screen        BOOLEAN,
     tax_ids                     TEXT[],
     reporting_category_id       VARCHAR(100),
     reporting_category_ordinal  BIGINT,
     present_at_all_locations    BOOLEAN,
     ecom_available              BOOLEAN,
     ecom_visibility             VARCHAR(50),
     version                     BIGINT,
     is_deleted                  BOOLEAN NOT NULL DEFAULT false,
     updated_at                  TIMESTAMPTZ,
     synced_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // Item variations — all Fivetran fields + API extras
  `CREATE TABLE IF NOT EXISTS team_square.catalog_item_variation (
     id                          VARCHAR(100) PRIMARY KEY,
     item_id                     VARCHAR(100),
     name                        TEXT,
     sku                         VARCHAR(100),
     upc                         VARCHAR(100),
     ordinal                     INTEGER,
     pricing_type                VARCHAR(50),
     price_money_amount          BIGINT,
     price_money_currency        VARCHAR(10),
     track_inventory             BOOLEAN,
     inventory_alert_type        VARCHAR(50),
     inventory_alert_threshold   INTEGER,
     user_data                   TEXT,
     service_duration            INTEGER,
     available_for_booking       BOOLEAN,
     sellable                    BOOLEAN,
     stockable                   BOOLEAN,
     measurement_unit_id         VARCHAR(100),
     version                     BIGINT,
     is_deleted                  BOOLEAN NOT NULL DEFAULT false,
     updated_at                  TIMESTAMPTZ,
     synced_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // Categories — all Fivetran fields + API extras
  `CREATE TABLE IF NOT EXISTS team_square.catalog_category (
     id                VARCHAR(100) PRIMARY KEY,
     name              TEXT,
     category_type     VARCHAR(50),
     is_top_level      BOOLEAN,
     parent_category_id VARCHAR(100),
     image_ids         TEXT[],
     version           BIGINT,
     is_deleted        BOOLEAN NOT NULL DEFAULT false,
     updated_at        TIMESTAMPTZ,
     synced_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // Taxes — all Fivetran fields + API extras
  `CREATE TABLE IF NOT EXISTS team_square.catalog_tax (
     id                        VARCHAR(100) PRIMARY KEY,
     name                      TEXT,
     calculation_phase         VARCHAR(50),
     inclusion_type            VARCHAR(50),
     percentage                NUMERIC(8,4),
     applies_to_custom_amounts BOOLEAN,
     enabled                   BOOLEAN,
     tax_type_id               VARCHAR(100),
     version                   BIGINT,
     is_deleted                BOOLEAN NOT NULL DEFAULT false,
     updated_at                TIMESTAMPTZ,
     synced_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  `CREATE INDEX IF NOT EXISTS idx_ts_item_category    ON team_square.catalog_item(category_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_item_deleted     ON team_square.catalog_item(is_deleted)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_variation_item   ON team_square.catalog_item_variation(item_id)`,
  // ── Migration 175: allow null sent_by in sms_log (agents have no user ID) ──
  `ALTER TABLE sms_log ALTER COLUMN sent_by DROP NOT NULL`,

  // ── Migration 176: team_square orders ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.order (
     id                                    VARCHAR(100) PRIMARY KEY,
     location_id                           VARCHAR(100),
     reference_id                          VARCHAR(100),
     customer_id                           VARCHAR(100),
     state                                 VARCHAR(20),
     ticket_name                           VARCHAR(200),
     order_source_name                     VARCHAR(100),
     total_money_amount                    BIGINT,
     total_money_currency                  VARCHAR(10),
     total_tax_amount                      BIGINT,
     total_tax_currency                    VARCHAR(10),
     total_discount_amount                 BIGINT,
     total_discount_currency               VARCHAR(10),
     total_tip_amount                      BIGINT,
     total_tip_currency                    VARCHAR(10),
     total_service_charge_amount           BIGINT,
     total_service_charge_currency         VARCHAR(10),
     net_amount_total_money_amount         BIGINT,
     created_at                            TIMESTAMPTZ,
     updated_at                            TIMESTAMPTZ,
     closed_at                             TIMESTAMPTZ,
     synced_at                             TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_order_state      ON team_square.order(state)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_order_created    ON team_square.order(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_order_updated    ON team_square.order(updated_at)`,
  `CREATE TABLE IF NOT EXISTS team_square.order_line_item (
     order_id                VARCHAR(100) NOT NULL,
     uid                     VARCHAR(100) NOT NULL,
     name                    TEXT,
     quantity                NUMERIC(10,4),
     note                    TEXT,
     catalog_object_id       VARCHAR(100),
     catalog_version         BIGINT,
     variation_name          TEXT,
     item_type               VARCHAR(50),
     base_price_amount       BIGINT,
     base_price_currency     VARCHAR(10),
     gross_sales_amount      BIGINT,
     total_tax_amount        BIGINT,
     total_discount_amount   BIGINT,
     total_amount            BIGINT,
     total_currency          VARCHAR(10),
     synced_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (order_id, uid)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_oli_order        ON team_square.order_line_item(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_oli_catalog      ON team_square.order_line_item(catalog_object_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_oli_name         ON team_square.order_line_item(name)`,

  // ── Migration 184: team_square.shift ─────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.shift (
     id                              VARCHAR(64)  PRIMARY KEY,
     employee_id                     VARCHAR(64),
     team_member_id                  VARCHAR(64),
     location_id                     VARCHAR(64),
     timezone                        VARCHAR(64),
     start_at                        TIMESTAMPTZ,
     end_at                          TIMESTAMPTZ,
     status                          VARCHAR(20),
     wage_title                      VARCHAR(255),
     wage_hourly_rate_amount         INTEGER,
     wage_hourly_rate_currency       VARCHAR(10),
     wage_job_id                     VARCHAR(64),
     wage_tip_eligible               BOOLEAN,
     declared_cash_tip_amount        INTEGER,
     declared_cash_tip_currency      VARCHAR(10),
     version                         INTEGER,
     created_at                      TIMESTAMPTZ,
     updated_at                      TIMESTAMPTZ,
     synced_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 185: team_square.shift_break ────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.shift_break (
     id                   VARCHAR(64)  PRIMARY KEY,
     shift_id             VARCHAR(64)  NOT NULL REFERENCES team_square.shift(id) ON DELETE CASCADE,
     break_type_id        VARCHAR(64),
     name                 VARCHAR(255),
     start_at             TIMESTAMPTZ,
     end_at               TIMESTAMPTZ,
     expected_duration    VARCHAR(32),
     is_paid              BOOLEAN,
     synced_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 186: indexes on shift tables ────────────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_ts_shift_team_member  ON team_square.shift(team_member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_shift_location     ON team_square.shift(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_shift_start        ON team_square.shift(start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_shift_status       ON team_square.shift(status)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_shift_updated      ON team_square.shift(updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_break_shift        ON team_square.shift_break(shift_id)`,

  // ── Migration 192: team_square.scheduled_shift ────────────────────────────
  // Stores both draft and published versions of each scheduled shift.
  // draft_* fields are always present; pub_* fields are null until published.
  `CREATE TABLE IF NOT EXISTS team_square.scheduled_shift (
     id                    VARCHAR(64) PRIMARY KEY,
     -- draft details (unpublished / pending edits)
     draft_team_member_id  VARCHAR(64),
     draft_location_id     VARCHAR(64),
     draft_job_id          VARCHAR(64),
     draft_start_at        TIMESTAMPTZ,
     draft_end_at          TIMESTAMPTZ,
     draft_timezone        VARCHAR(64),
     draft_is_deleted      BOOLEAN,
     -- published details (what employees see; null if never published)
     pub_team_member_id    VARCHAR(64),
     pub_location_id       VARCHAR(64),
     pub_job_id            VARCHAR(64),
     pub_start_at          TIMESTAMPTZ,
     pub_end_at            TIMESTAMPTZ,
     pub_timezone          VARCHAR(64),
     pub_is_deleted        BOOLEAN,
     -- meta
     version               INTEGER,
     created_at            TIMESTAMPTZ,
     updated_at            TIMESTAMPTZ,
     synced_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 193: indexes on scheduled_shift ─────────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_ts_sshift_draft_member ON team_square.scheduled_shift(draft_team_member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_sshift_pub_member   ON team_square.scheduled_shift(pub_team_member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_sshift_draft_start  ON team_square.scheduled_shift(draft_start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_sshift_pub_start    ON team_square.scheduled_shift(pub_start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_sshift_updated      ON team_square.scheduled_shift(updated_at)`,

  // ── Migration 198: team_square.team_member ────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.team_member (
     id                       VARCHAR(64)  PRIMARY KEY,
     reference_id             VARCHAR(255),
     is_owner                 BOOLEAN,
     status                   VARCHAR(20),
     given_name               VARCHAR(255),
     family_name              VARCHAR(255),
     email_address            VARCHAR(255),
     phone_number             VARCHAR(50),
     merchant_id              VARCHAR(64),
     -- location assignment
     assigned_location_type   VARCHAR(50),
     assigned_location_ids    TEXT[],
     -- wage setting (scalar fields; job assignments in child table)
     wage_is_overtime_exempt  BOOLEAN,
     wage_version             INTEGER,
     wage_created_at          TIMESTAMPTZ,
     wage_updated_at          TIMESTAMPTZ,
     -- meta
     created_at               TIMESTAMPTZ,
     updated_at               TIMESTAMPTZ,
     synced_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 199: team_square.team_member_job_assignment ─────────────────
  `CREATE TABLE IF NOT EXISTS team_square.team_member_job_assignment (
     id                    BIGSERIAL    PRIMARY KEY,
     team_member_id        VARCHAR(64)  NOT NULL REFERENCES team_square.team_member(id) ON DELETE CASCADE,
     job_id                VARCHAR(64),
     job_title             VARCHAR(255),
     pay_type              VARCHAR(20),
     hourly_rate_amount    INTEGER,
     hourly_rate_currency  VARCHAR(10),
     synced_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 200: indexes on team member tables ──────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_ts_tm_status   ON team_square.team_member(status)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_tm_email    ON team_square.team_member(email_address)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_tm_updated  ON team_square.team_member(updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_tmja_member ON team_square.team_member_job_assignment(team_member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_tmja_job    ON team_square.team_member_job_assignment(job_id)`,

  // ── Migration 205: team_square.location (already applied — keep in place) ──
  `CREATE TABLE IF NOT EXISTS team_square.location (
     id                                      VARCHAR(64)  PRIMARY KEY,
     name                                    VARCHAR(255),
     status                                  VARCHAR(20),
     type                                    VARCHAR(20),
     merchant_id                             VARCHAR(64),
     business_name                           VARCHAR(255),
     business_email                          VARCHAR(255),
     phone_number                            VARCHAR(50),
     website_url                             VARCHAR(500),
     description                             TEXT,
     timezone                                VARCHAR(64),
     country                                 VARCHAR(10),
     language_code                           VARCHAR(10),
     currency                                VARCHAR(10),
     address_line_1                          VARCHAR(255),
     address_line_2                          VARCHAR(255),
     address_line_3                          VARCHAR(255),
     address_locality                        VARCHAR(255),
     address_sublocality                     VARCHAR(255),
     address_administrative_district_level_1 VARCHAR(100),
     address_postal_code                     VARCHAR(20),
     address_country                         VARCHAR(10),
     latitude                                DOUBLE PRECISION,
     longitude                               DOUBLE PRECISION,
     mcc                                     VARCHAR(10),
     full_format_logo_url                    TEXT,
     capabilities                            TEXT[],
     created_at                              TIMESTAMPTZ,
     synced_at                               TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 206: team_square.customer ──────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.customer (
     id                VARCHAR(64)  PRIMARY KEY,
     given_name        VARCHAR(255),
     family_name       VARCHAR(255),
     email_address     VARCHAR(255),
     phone_number      VARCHAR(50),
     company_name      VARCHAR(255),
     nickname          VARCHAR(255),
     birthday          VARCHAR(20),
     note              TEXT,
     reference_id      VARCHAR(255),
     creation_source   VARCHAR(64),
     email_unsubscribed BOOLEAN,
     segment_ids       TEXT[],
     version           BIGINT,
     created_at        TIMESTAMPTZ,
     updated_at        TIMESTAMPTZ,
     synced_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_customer_email   ON team_square.customer(email_address)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_customer_updated ON team_square.customer(updated_at)`,

  // ── Migration 209: team_square.payment ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.payment (
     id                        VARCHAR(64)  PRIMARY KEY,
     status                    VARCHAR(20),
     source_type               VARCHAR(30),
     location_id               VARCHAR(64),
     order_id                  VARCHAR(64),
     team_member_id            VARCHAR(64),
     employee_id               VARCHAR(64),
     amount_money_amount       BIGINT,
     amount_money_currency     VARCHAR(10),
     total_money_amount        BIGINT,
     total_money_currency      VARCHAR(10),
     tip_money_amount          BIGINT,
     app_fee_money_amount      BIGINT,
     refunded_money_amount     BIGINT,
     note                      TEXT,
     receipt_number            VARCHAR(20),
     receipt_url               TEXT,
     device_id                 VARCHAR(128),
     device_name               VARCHAR(255),
     card_brand                VARCHAR(30),
     card_last_4               VARCHAR(4),
     card_exp_month            INTEGER,
     card_exp_year             INTEGER,
     card_entry_method         VARCHAR(30),
     buyer_cash_amount         BIGINT,
     change_back_cash_amount   BIGINT,
     created_at                TIMESTAMPTZ,
     updated_at                TIMESTAMPTZ,
     synced_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payment_order     ON team_square.payment(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payment_location  ON team_square.payment(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payment_created   ON team_square.payment(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payment_member    ON team_square.payment(team_member_id)`,

  // ── Migration 214: team_square.invoice ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.invoice (
     id                           VARCHAR(128) PRIMARY KEY,
     version                      INTEGER,
     location_id                  VARCHAR(64),
     order_id                     VARCHAR(64),
     invoice_number               VARCHAR(50),
     title                        VARCHAR(255),
     description                  TEXT,
     status                       VARCHAR(30),
     delivery_method              VARCHAR(30),
     timezone                     VARCHAR(64),
     public_url                   TEXT,
     creator_team_member_id       VARCHAR(64),
     recipient_customer_id        VARCHAR(64),
     recipient_given_name         VARCHAR(255),
     recipient_family_name        VARCHAR(255),
     recipient_email_address      VARCHAR(255),
     recipient_phone_number       VARCHAR(50),
     created_at                   TIMESTAMPTZ,
     updated_at                   TIMESTAMPTZ,
     synced_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS team_square.invoice_payment_request (
     id                        BIGSERIAL    PRIMARY KEY,
     invoice_id                VARCHAR(128) NOT NULL REFERENCES team_square.invoice(id) ON DELETE CASCADE,
     uid                       VARCHAR(64),
     request_type              VARCHAR(30),
     due_date                  DATE,
     tipping_enabled           BOOLEAN,
     computed_amount           BIGINT,
     total_completed_amount    BIGINT,
     automatic_payment_source  VARCHAR(30),
     synced_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (invoice_id, uid)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_invoice_location ON team_square.invoice(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_invoice_status   ON team_square.invoice(status)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_invoice_updated  ON team_square.invoice(updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_ipr_invoice      ON team_square.invoice_payment_request(invoice_id)`,

  // ── Migration 219: team_square.gift_card ──────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.gift_card (
     id               VARCHAR(128) PRIMARY KEY,
     type             VARCHAR(20),
     gan_source       VARCHAR(20),
     state            VARCHAR(20),
     balance_amount   BIGINT,
     balance_currency VARCHAR(10),
     gan              VARCHAR(64),
     created_at       TIMESTAMPTZ,
     synced_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_giftcard_state ON team_square.gift_card(state)`,

  // ── Migration 221: team_square.inventory_count ────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.inventory_count (
     catalog_object_id    VARCHAR(64)  NOT NULL,
     location_id          VARCHAR(64)  NOT NULL,
     state                VARCHAR(30)  NOT NULL,
     catalog_object_type  VARCHAR(30),
     quantity             NUMERIC,
     calculated_at        TIMESTAMPTZ,
     synced_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
     PRIMARY KEY (catalog_object_id, location_id, state)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_inv_location ON team_square.inventory_count(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_inv_object   ON team_square.inventory_count(catalog_object_id)`,

  // ── Migration 225: team_square.payout ─────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.payout (
     id                VARCHAR(64)   PRIMARY KEY,
     status            VARCHAR(20),
     location_id       VARCHAR(64),
     amount_amount     BIGINT,
     amount_currency   VARCHAR(3),
     destination_type  VARCHAR(50),
     destination_id    VARCHAR(64),
     type              VARCHAR(20),
     arrival_date      DATE,
     end_to_end_id     VARCHAR(100),
     version           INTEGER,
     created_at        TIMESTAMPTZ,
     updated_at        TIMESTAMPTZ,
     synced_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 226: team_square.payout_fee ─────────────────────────────────
  `CREATE TABLE IF NOT EXISTS team_square.payout_fee (
     id               BIGSERIAL    PRIMARY KEY,
     payout_id        VARCHAR(64)  NOT NULL REFERENCES team_square.payout(id) ON DELETE CASCADE,
     type             VARCHAR(50),
     effective_at     TIMESTAMPTZ,
     amount_amount    BIGINT,
     amount_currency  VARCHAR(3),
     synced_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migrations 227-229: payout indexes ────────────────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_ts_payout_location   ON team_square.payout(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payout_status     ON team_square.payout(status)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payout_created    ON team_square.payout(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ts_payout_fee_payout ON team_square.payout_fee(payout_id)`,

  // ── Migration 230: commerce7_sync_objects ─────────────────────────────────
  `CREATE TABLE IF NOT EXISTS teamtask_hub.commerce7_sync_objects (
     id               BIGSERIAL     PRIMARY KEY,
     company_id       UUID          NOT NULL,
     object_type      VARCHAR(50)   NOT NULL,
     label            VARCHAR(100)  NOT NULL,
     enabled          BOOLEAN       NOT NULL DEFAULT false,
     sync_frequency   VARCHAR(20)   NOT NULL DEFAULT 'every_6h',
     last_synced_at   TIMESTAMPTZ,
     last_sync_status VARCHAR(20),
     last_sync_error  TEXT,
     last_sync_count  INTEGER,
     next_sync_at     TIMESTAMPTZ,
     UNIQUE (company_id, object_type)
   )`,

  // ── Migration 231: index on commerce7_sync_objects ────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_c7_sync_company ON teamtask_hub.commerce7_sync_objects(company_id)`,

  // ── Migration 232: commerce7.product ──────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.product (
     id                   VARCHAR(64)   PRIMARY KEY,
     company_id           UUID          NOT NULL,
     title                VARCHAR(512),
     slug                 VARCHAR(512),
     type                 VARCHAR(100),
     admin_status         VARCHAR(50),
     web_status           VARCHAR(50),
     price                BIGINT,
     compare_price        BIGINT,
     short_description    TEXT,
     description          TEXT,
     image                JSONB,
     images               JSONB,
     tags                 JSONB,
     vendor_id            VARCHAR(64),
     collection_ids       JSONB,
     wine_varietal_ids    JSONB,
     wine_appellation_id  VARCHAR(64),
     vintage              INTEGER,
     alcohol_percentage   NUMERIC(5,2),
     volume_in_ml         INTEGER,
     weight               NUMERIC(10,3),
     country_code         VARCHAR(10),
     region               VARCHAR(255),
     metadata             JSONB,
     c7_created_at        TIMESTAMPTZ,
     c7_updated_at        TIMESTAMPTZ,
     synced_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 233: commerce7.product_variant ──────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.product_variant (
     id                VARCHAR(64)   PRIMARY KEY,
     company_id        UUID          NOT NULL,
     product_id        VARCHAR(64)   NOT NULL REFERENCES commerce7.product(id) ON DELETE CASCADE,
     title             VARCHAR(512),
     sku               VARCHAR(255),
     price             BIGINT,
     compare_price     BIGINT,
     on_hand_count     INTEGER,
     reserve_count     INTEGER,
     allocated_count   INTEGER,
     available_count   INTEGER,
     is_default        BOOLEAN,
     attributes        JSONB,
     metadata          JSONB,
     c7_created_at     TIMESTAMPTZ,
     c7_updated_at     TIMESTAMPTZ,
     synced_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 234: commerce7.collection ───────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.collection (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(512),
     slug            VARCHAR(512),
     is_published    BOOLEAN,
     description     TEXT,
     image           JSONB,
     metadata        JSONB,
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 235: commerce7.vendor ───────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.vendor (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(512),
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 236: commerce7.wine_varietal ────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.wine_varietal (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(255),
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 237: commerce7.wine_appellation ─────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.wine_appellation (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(255),
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 238: commerce7.club ─────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.club (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(512),
     slug            VARCHAR(512),
     status          VARCHAR(50),
     description     TEXT,
     image           JSONB,
     metadata        JSONB,
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 239: commerce7.club_membership ──────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.club_membership (
     id                  VARCHAR(64)   PRIMARY KEY,
     company_id          UUID          NOT NULL,
     customer_id         VARCHAR(64),
     club_id             VARCHAR(64),
     status              VARCHAR(50),
     signup_date         DATE,
     cancel_date         DATE,
     next_process_date   DATE,
     frequency           VARCHAR(50),
     shipment_count      INTEGER,
     tags                JSONB,
     metadata            JSONB,
     c7_created_at       TIMESTAMPTZ,
     c7_updated_at       TIMESTAMPTZ,
     synced_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 240: commerce7.reservation ──────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.reservation (
     id                    VARCHAR(64)   PRIMARY KEY,
     company_id            UUID          NOT NULL,
     customer_id           VARCHAR(64),
     reservation_type_id   VARCHAR(64),
     reservation_date      DATE,
     start_time            VARCHAR(10),
     end_time              VARCHAR(10),
     party_size            INTEGER,
     status                VARCHAR(50),
     payment_status        VARCHAR(50),
     channel               VARCHAR(50),
     sub_total             BIGINT,
     tax_total             BIGINT,
     total                 BIGINT,
     notes                 TEXT,
     tags                  JSONB,
     tenders               JSONB,
     metadata              JSONB,
     c7_created_at         TIMESTAMPTZ,
     c7_updated_at         TIMESTAMPTZ,
     synced_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 241: commerce7.gift_card ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.gift_card (
     id                VARCHAR(64)   PRIMARY KEY,
     company_id        UUID          NOT NULL,
     customer_id       VARCHAR(64),
     code              VARCHAR(255),
     status            VARCHAR(50),
     balance           BIGINT,
     original_balance  BIGINT,
     currency          VARCHAR(10),
     c7_created_at     TIMESTAMPTZ,
     c7_updated_at     TIMESTAMPTZ,
     synced_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migration 242: commerce7.promotion ────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS commerce7.promotion (
     id              VARCHAR(64)   PRIMARY KEY,
     company_id      UUID          NOT NULL,
     title           VARCHAR(512),
     type            VARCHAR(100),
     status          VARCHAR(50),
     discount_type   VARCHAR(50),
     discount_value  NUMERIC(10,4),
     start_date      DATE,
     end_date        DATE,
     metadata        JSONB,
     c7_created_at   TIMESTAMPTZ,
     c7_updated_at   TIMESTAMPTZ,
     synced_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Migrations 243-254: indexes ───────────────────────────────────────────
  `CREATE INDEX IF NOT EXISTS idx_c7_product_company     ON commerce7.product(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_product_updated     ON commerce7.product(c7_updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_product_type        ON commerce7.product(type)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_variant_product     ON commerce7.product_variant(product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_variant_company     ON commerce7.product_variant(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_collection_company  ON commerce7.collection(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_club_company        ON commerce7.club(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_membership_company  ON commerce7.club_membership(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_membership_customer ON commerce7.club_membership(customer_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_membership_club     ON commerce7.club_membership(club_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_reservation_company ON commerce7.reservation(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_c7_reservation_date    ON commerce7.reservation(reservation_date)`,

  // ── Migration 255: Amazon Business credentials ────────────────────────────
  `ALTER TABLE teamtask_hub.company_integrations
     ADD COLUMN IF NOT EXISTS amazon_email    VARCHAR(255),
     ADD COLUMN IF NOT EXISTS amazon_password TEXT`,

  // ── Migration 256: Link locations to Square location IDs ─────────────────
  `ALTER TABLE teamtask_hub.locations
     ADD COLUMN IF NOT EXISTS square_location_id VARCHAR(255)`,

  // Auto-populate square_location_id by partial name match (best-effort)
  `UPDATE teamtask_hub.locations l
   SET square_location_id = sq.id
   FROM team_square.location sq
   WHERE l.square_location_id IS NULL
     AND (
       LOWER(sq.name) LIKE '%' || LOWER(l.name) || '%'
       OR LOWER(l.name) LIKE '%' || LOWER(sq.name) || '%'
     )`,

  // ── Migration 258: Add 'gc' role to users check constraint ───────────────
  // Drop and re-add the constraint to include gc
  `DO $$
   BEGIN
     ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
     ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_role;
   EXCEPTION WHEN others THEN NULL;
   END$$`,
  `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`,
  `ALTER TABLE users ADD CONSTRAINT users_role_check
     CHECK (role IN ('member', 'manager', 'owner', 'gc'))`,

  // ── Migration 259: rachio_schedules (biweekly irrigation schedules) ───────
  `CREATE TABLE IF NOT EXISTS rachio_schedules (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    zone_id          TEXT        NOT NULL,
    zone_name        TEXT,
    device_id        TEXT        NOT NULL,
    name             TEXT        NOT NULL,
    duration_minutes INTEGER     NOT NULL,
    day_of_week      INTEGER     NOT NULL,
    start_time       TEXT        NOT NULL,
    next_run_at      TIMESTAMPTZ,
    last_run_at      TIMESTAMPTZ,
    enabled          BOOLEAN     NOT NULL DEFAULT true,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rachio_schedules_company ON rachio_schedules(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_rachio_schedules_next_run ON rachio_schedules(next_run_at) WHERE enabled = true`,

  // ── Migration 260: Anthropic API key on company_integrations ─────────────
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS anthropic_api_key TEXT`,

  // ── Migration 261: PIN quick-login ────────────────────────────────────────
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash TEXT`,

  // ── Migration 262: Home Assistant (KIN) credentials on company_integrations ─
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS ha_url   VARCHAR(500),
     ADD COLUMN IF NOT EXISTS ha_token VARCHAR(500)`,

  // ── Migration 263: Harvester — automated receipt/invoice collection ────────
  `CREATE TABLE IF NOT EXISTS harvester_sources (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name             VARCHAR(255) NOT NULL,
    connector_type   VARCHAR(100) NOT NULL,
    cron_schedule    VARCHAR(100),
    active           BOOLEAN     NOT NULL DEFAULT true,
    last_run_at      TIMESTAMPTZ,
    last_success_at  TIMESTAMPTZ,
    last_status      VARCHAR(50),
    last_error       TEXT,
    last_records     INTEGER,
    run_requested_at TIMESTAMPTZ,
    config           JSONB,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_harvester_sources_company ON harvester_sources(company_id)`,

  // ── Migration 264: store receipt PDF bytes in the database ─────────────────
  `ALTER TABLE receipts ADD COLUMN IF NOT EXISTS pdf_data BYTEA`,

  // ── Migration 265: Shopping — canonical item catalog ─────────────────────
  `CREATE TABLE IF NOT EXISTS shopping_items (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name         TEXT        NOT NULL,
    description  TEXT,
    category     TEXT,
    par_qty      NUMERIC(10,2),
    par_unit     TEXT        DEFAULT 'box',
    is_routine   BOOLEAN     NOT NULL DEFAULT false,
    notes        TEXT,
    created_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_items_company ON shopping_items(company_id)`,

  // ── Migration 266: Shopping — vendor purchase history per item ────────────
  `CREATE TABLE IF NOT EXISTS shopping_item_purchases (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    shopping_item_id UUID        NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
    receipt_item_id  UUID        REFERENCES receipt_items(id) ON DELETE SET NULL,
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    vendor           TEXT,
    description_raw  TEXT,
    price            NUMERIC(10,2),
    quantity         NUMERIC(10,2),
    purchase_date    DATE,
    matched_by       TEXT        DEFAULT 'manual' CHECK (matched_by IN ('ai','manual','auto')),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_purchases_item ON shopping_item_purchases(shopping_item_id)`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_purchases_company ON shopping_item_purchases(company_id)`,

  // ── Migration 267: Shopping — inventory counts per item per location ──────
  `CREATE TABLE IF NOT EXISTS shopping_inventory (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    shopping_item_id UUID        NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
    location_id      UUID        REFERENCES locations(id) ON DELETE CASCADE,
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    sort_order       INTEGER     NOT NULL DEFAULT 0,
    current_qty      NUMERIC(10,2) DEFAULT 0,
    last_counted_at  TIMESTAMPTZ,
    last_counted_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(shopping_item_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_inventory_company ON shopping_inventory(company_id, location_id)`,

  // ── Migration 268: Shopping — count history log ───────────────────────────
  `CREATE TABLE IF NOT EXISTS shopping_inventory_log (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    shopping_item_id UUID        NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
    location_id      UUID        REFERENCES locations(id) ON DELETE CASCADE,
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    qty              NUMERIC(10,2) NOT NULL,
    counted_by       UUID        REFERENCES users(id) ON DELETE SET NULL,
    counted_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_inv_log_item ON shopping_inventory_log(shopping_item_id, counted_at DESC)`,

  // ── Migration 269: Shopping — raw item dedup table ────────────────────────
  `CREATE TABLE IF NOT EXISTS shopping_item_raw (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    description_raw  TEXT        NOT NULL,
    vendor           TEXT,
    last_price       NUMERIC(10,2),
    last_purchase_date DATE,
    purchase_count   INTEGER     NOT NULL DEFAULT 1,
    shopping_item_id UUID        REFERENCES shopping_items(id) ON DELETE SET NULL,
    ignored          BOOLEAN     NOT NULL DEFAULT false,
    first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, description_raw, vendor)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_item_raw_company ON shopping_item_raw(company_id, ignored, shopping_item_id)`,

  // ── Migration 270: Shopping — item stocked per location ───────────────────
  `CREATE TABLE IF NOT EXISTS shopping_item_locations (
    shopping_item_id UUID NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
    location_id      UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    PRIMARY KEY (shopping_item_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_item_locations_company ON shopping_item_locations(company_id, location_id)`,
  `INSERT INTO shopping_item_locations (shopping_item_id, location_id, company_id)
   SELECT si.id, l.id, si.company_id
   FROM shopping_items si
   JOIN locations l ON l.company_id = si.company_id
   WHERE si.is_routine = true
   ON CONFLICT DO NOTHING`,

  // ── Migration 271: Shopping — fuzzy matching + unit pricing (pg_trgm optional) ─
  `DO $$
   BEGIN
     CREATE EXTENSION IF NOT EXISTS pg_trgm;
   EXCEPTION
     WHEN OTHERS THEN
       RAISE NOTICE 'pg_trgm extension unavailable, skipping: %', SQLERRM;
   END
   $$`,
  `DO $$
   BEGIN
     IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
       CREATE INDEX IF NOT EXISTS idx_shopping_item_raw_trgm
         ON shopping_item_raw USING gin (description_raw gin_trgm_ops);
     END IF;
   END
   $$`,
  `ALTER TABLE shopping_item_purchases ADD COLUMN IF NOT EXISTS quantity_purchased NUMERIC(10,2)`,
  `ALTER TABLE shopping_item_purchases ADD COLUMN IF NOT EXISTS unit TEXT`,
  `ALTER TABLE shopping_item_purchases ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10,4)`,
  `ALTER TABLE shopping_item_raw ADD COLUMN IF NOT EXISTS similarity_score NUMERIC(4,3)`,
  `ALTER TABLE shopping_item_raw ADD COLUMN IF NOT EXISTS fuzzy_match_id UUID REFERENCES shopping_items(id) ON DELETE SET NULL`,

  // ── Migration 273: AI condition rules ─────────────────────────────────────
  `ALTER TABLE categorization_rules ADD COLUMN IF NOT EXISTS is_ai_rule BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE categorization_rules ADD COLUMN IF NOT EXISTS ai_condition TEXT`,

  // ── Migration 274: Shopping — buy frequency ───────────────────────────────
  `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS buy_frequency    TEXT CHECK (buy_frequency IN ('daily','weekly','biweekly','monthly','monthly_weekday','adhoc'))`,
  `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS buy_day_of_week  INTEGER CHECK (buy_day_of_week BETWEEN 0 AND 6)`,
  `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS buy_day_of_month INTEGER CHECK (buy_day_of_month BETWEEN 1 AND 31)`,
  `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS buy_week_of_month INTEGER CHECK (buy_week_of_month BETWEEN 1 AND 5)`,

  // ── Migration 272: Extended receipt_items for vendor-specific structured data ──
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS vendor_item_number TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS pack_size          TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS brand              TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS quantity_cases     NUMERIC(10,2)`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS unit_size          TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS price_per_unit     NUMERIC(10,4)`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS price_unit_type    TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS delivery_date      DATE`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS submitted_by       TEXT`,
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS vendor_data        JSONB`,

  // ── Migration 275: Model selection on skynet_schedules ───────────────────
  `ALTER TABLE skynet_schedules ADD COLUMN IF NOT EXISTS model VARCHAR(100) NOT NULL DEFAULT 'claude-haiku-3-5'`,

  // ── Migration 276: AI model settings per company per process ─────────────
  `CREATE TABLE IF NOT EXISTS ai_model_settings (
  company_id   UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  process_key  VARCHAR(100) NOT NULL,
  model        VARCHAR(100) NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, process_key)
)`,

  // ── Migration 278: commerce7.club — store webStatus + adminStatus separately ─
  // C7 clubs have no 'status' field; they use 'webStatus' and 'adminStatus'.
  // The sync was writing club.status (always undefined) → always NULL.
  // Now writes club.webStatus → status, club.adminStatus → admin_status.
  `ALTER TABLE commerce7.club ADD COLUMN IF NOT EXISTS admin_status VARCHAR(50)`,

  // ── Migration 277: Announcement approval flow ─────────────────────────────
  // status: 'draft' | 'pending_approval' | 'published' (default 'published' = backward compat)
  `ALTER TABLE announcements ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'published'`,
  `CREATE TABLE IF NOT EXISTS announcement_approvals (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID        NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    approver_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status          VARCHAR(20) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected')),
    comment         TEXT,
    responded_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(announcement_id, approver_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ann_approvals_announcement ON announcement_approvals(announcement_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ann_approvals_approver     ON announcement_approvals(approver_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ann_approvals_pending      ON announcement_approvals(approver_id) WHERE status = 'pending'`,

  // delivery_address on receipts (Sysco ship-to address)
  `ALTER TABLE receipts ADD COLUMN IF NOT EXISTS delivery_address VARCHAR(200)`,

  // pack size on receipt_items (e.g. '475 CT', '5012X12')
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS pack VARCHAR(50)`,

  // qbo_purchase_id on receipts — tracks which QBO Purchase a receipt was imported from
  `ALTER TABLE receipts ADD COLUMN IF NOT EXISTS qbo_purchase_id VARCHAR(50)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS receipts_qbo_purchase_id_company_idx
     ON receipts (company_id, qbo_purchase_id)
     WHERE qbo_purchase_id IS NOT NULL`,

  // task_sms_enabled — when false, sendClosureSms skips sending (default off)
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS task_sms_enabled BOOLEAN NOT NULL DEFAULT false`,

  // receipt source — tracks how each receipt entered the system
  // 'email' = Amazon email harvester, 'qbo' = QBO attachable import, 'csv' = Chef Store CSV, 'upload' = manual PDF upload
  `ALTER TABLE receipts ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'email'`,
  `CREATE INDEX IF NOT EXISTS idx_receipts_source ON receipts(company_id, source)`,

  // Amazon session store — Mac pushes fresh cookies here every 12h; Skynet reads before each harvest.
  `CREATE TABLE IF NOT EXISTS amazon_sessions (
     company_id  UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
     cookies     JSONB        NOT NULL,
     synced_from VARCHAR(100),
     updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
   )`,

  // ── Recipes — extend shopping_item_raw for recipe ingredient linking ──────────
  `ALTER TABLE shopping_item_raw
     ADD COLUMN IF NOT EXISTS ingredient_id          UUID REFERENCES ingredients(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS is_recipe_primary      BOOLEAN NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS servings_per_container NUMERIC(10,3)`,
  `CREATE INDEX IF NOT EXISTS idx_shopping_item_raw_ingredient ON shopping_item_raw(ingredient_id)`,

  // ── Recipes — extend ingredients with COGS + description fields ───────────────
  `ALTER TABLE ingredients
     ADD COLUMN IF NOT EXISTS description TEXT,
     ADD COLUMN IF NOT EXISTS base_unit   VARCHAR(10),
     ADD COLUMN IF NOT EXISTS is_active   BOOLEAN     NOT NULL DEFAULT true,
     ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()`,

  // ── Recipes — recipe master ───────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS recipes (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id        UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name              VARCHAR(255) NOT NULL,
    category          VARCHAR(100),
    description       TEXT,
    instructions      TEXT,
    photo_path        VARCHAR(255),
    prep_time_minutes INTEGER,
    status            VARCHAR(20)  NOT NULL DEFAULT 'active',
    menu_price        NUMERIC(10,2),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_recipes_company        ON recipes(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_recipes_company_status ON recipes(company_id, status)`,

  // ── Recipes — recipe_locations (mirrors announcement_locations) ───────────────
  `CREATE TABLE IF NOT EXISTS recipe_locations (
    recipe_id   UUID NOT NULL REFERENCES recipes(id)   ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    PRIMARY KEY (recipe_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_locations_recipe ON recipe_locations(recipe_id)`,

  // ── Recipes — recipe_ingredients join table ───────────────────────────────────
  `CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    recipe_id     UUID          NOT NULL REFERENCES recipes(id)      ON DELETE CASCADE,
    ingredient_id UUID          NOT NULL REFERENCES ingredients(id)  ON DELETE RESTRICT,
    quantity      NUMERIC(10,3) NOT NULL,
    unit          VARCHAR(10),
    position      INTEGER       NOT NULL DEFAULT 0,
    note          TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_recipe     ON recipe_ingredients(recipe_id)`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_ingredient ON recipe_ingredients(ingredient_id)`,

  // ── Recipes — backfill shopping_item_raw from all historical receipt_items ──
  // Sysco CSV imports and other non-PDF paths never wrote to shopping_item_raw.
  // This one-time backfill ensures every receipt_item description is visible in
  // the Item Catalog. ON CONFLICT preserves any existing data (ignored flag, etc).
  `WITH grouped AS (
     SELECT
       r.company_id,
       lower(trim(ri.description)) AS description_raw,
       r.vendor,
       MAX(r.order_date)           AS last_purchase_date,
       COUNT(*)                    AS purchase_count
     FROM receipt_items ri
     JOIN receipts r ON r.id = ri.receipt_id
     WHERE ri.description IS NOT NULL AND trim(ri.description) != ''
     GROUP BY r.company_id, lower(trim(ri.description)), r.vendor
   )
   INSERT INTO shopping_item_raw
     (company_id, description_raw, vendor, last_price, last_purchase_date, purchase_count)
   SELECT
     g.company_id,
     g.description_raw,
     g.vendor,
     (SELECT ri2.unit_price
      FROM receipt_items ri2
      JOIN receipts r2 ON r2.id = ri2.receipt_id
      WHERE r2.company_id = g.company_id
        AND lower(trim(ri2.description)) = g.description_raw
        AND r2.vendor IS NOT DISTINCT FROM g.vendor
      ORDER BY r2.order_date DESC NULLS LAST
      LIMIT 1) AS last_price,
     g.last_purchase_date,
     g.purchase_count
   FROM grouped g
   ON CONFLICT (company_id, description_raw, vendor) DO UPDATE SET
     purchase_count     = GREATEST(shopping_item_raw.purchase_count, EXCLUDED.purchase_count),
     last_price         = COALESCE(EXCLUDED.last_price, shopping_item_raw.last_price),
     last_purchase_date = GREATEST(shopping_item_raw.last_purchase_date, EXCLUDED.last_purchase_date),
     updated_at         = NOW()
   WHERE shopping_item_raw.ignored = false`,

  // quantity_unit — unit of measure for the quantity field: 'each', 'lb', 'oz', 'case', etc.
  // Sysco catch-weight items: quantity = T/WT (total weight in lbs), quantity_unit = 'lb'
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS quantity_unit TEXT NOT NULL DEFAULT 'each'`,

  // quantity_grams — canonical weight in grams for lb/oz/g/kg items; null for 'each'/'case'
  `ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS quantity_grams NUMERIC(10,3)`,

  // unit override on catalog items — user-verified unit for container size (lb, oz, g, kg, each, case)
  // overrides the per-receipt last_quantity_unit when computing container grams for COGS
  `ALTER TABLE shopping_item_raw ADD COLUMN IF NOT EXISTS unit TEXT`,

  // ── Recipes — vendor item number as stable catalog key ────────────────────
  // Keying on (vendor, item_number) is more reliable than description text which
  // can vary between invoices. Partial unique index only applies when item number
  // is present; description-based dedup is the fallback for vendors without them.
  `ALTER TABLE shopping_item_raw ADD COLUMN IF NOT EXISTS vendor_item_number TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_shopping_item_raw_vendor_item
     ON shopping_item_raw (company_id, vendor, vendor_item_number)
     WHERE vendor_item_number IS NOT NULL`,

  // Backfill vendor_item_number from receipt_items for existing catalog rows
  `UPDATE shopping_item_raw sir
   SET vendor_item_number = (
     SELECT ri.vendor_item_number
     FROM receipt_items ri
     JOIN receipts r ON r.id = ri.receipt_id
     WHERE r.company_id = sir.company_id
       AND lower(trim(ri.description)) = sir.description_raw
       AND r.vendor IS NOT DISTINCT FROM sir.vendor
       AND ri.vendor_item_number IS NOT NULL
     ORDER BY r.order_date DESC NULLS LAST
     LIMIT 1
   )
   WHERE sir.vendor_item_number IS NULL`,

  // ── Sysco Shop credentials (mirrors amazon_email/amazon_password) ─────────
  // Used by syscoSync Playwright client to log into shop.sysco.com and pull
  // authenticated per-customer catalog data (name, pack, UOM) by item number.
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS sysco_username VARCHAR(255),
     ADD COLUMN IF NOT EXISTS sysco_password TEXT`,

  // ── Recipes — enrichment columns from vendor catalog lookups ──────────────
  // Populated by Chef Store Algolia + Sysco Playwright enrichment. enrich_source
  // records where the clean data came from (chefstore | sysco | manual).
  `ALTER TABLE shopping_item_raw
     ADD COLUMN IF NOT EXISTS product_name  TEXT,
     ADD COLUMN IF NOT EXISTS uom           TEXT,
     ADD COLUMN IF NOT EXISTS pack          TEXT,
     ADD COLUMN IF NOT EXISTS enriched_at   TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS enrich_source TEXT`,

  // ── Recipes — vendor category + food classification ───────────────────────
  // category is the vendor's product category (e.g. "CHEESE", "CHEMICAL/JANTRL").
  // is_food is derived from it: true = grocery/ingredient, false = non-grocery
  // (paper goods, janitorial, packaging), NULL = unknown (not yet enriched).
  `ALTER TABLE shopping_item_raw
     ADD COLUMN IF NOT EXISTS category TEXT,
     ADD COLUMN IF NOT EXISTS is_food  BOOLEAN`,

  // ── raw_item_id: link receipt_items back to shopping_item_raw ────────────
  // Enables indexed spend queries ("how much did we spend on X?") without
  // string scanning. Backfilled for existing rows via vendor_item_number first,
  // then normalized description + vendor.
  `ALTER TABLE receipt_items
     ADD COLUMN IF NOT EXISTS raw_item_id UUID REFERENCES shopping_item_raw(id)`,

  `CREATE INDEX IF NOT EXISTS receipt_items_raw_item_id_idx ON receipt_items(raw_item_id)`,

  // Backfill: item-number match first (most stable key — Sysco / structured vendors)
  `UPDATE receipt_items ri
   SET raw_item_id = sir.id
   FROM receipts r, shopping_item_raw sir
   WHERE ri.receipt_id          = r.id
     AND sir.company_id         = r.company_id
     AND sir.vendor             = r.vendor
     AND sir.vendor_item_number IS NOT NULL
     AND sir.vendor_item_number = ri.vendor_item_number
     AND ri.raw_item_id         IS NULL
     AND ri.vendor_item_number  IS NOT NULL`,

  // Backfill: normalized description + vendor for remaining rows (Amazon, etc.)
  `UPDATE receipt_items ri
   SET raw_item_id = sir.id
   FROM receipts r, shopping_item_raw sir
   WHERE ri.receipt_id      = r.id
     AND sir.company_id     = r.company_id
     AND sir.vendor         = r.vendor
     AND sir.description_raw = lower(trim(ri.description))
     AND ri.raw_item_id     IS NULL`,

  // ── Kitchen consolidation, Phase A (additive) ─────────────────────────────
  // `ingredients` becomes the single canonical purchasable item. Bring over the
  // par-level, buy-schedule, per-location stocking and on-hand inventory
  // features prototyped on the (now-retired) shopping_items tables.
  `ALTER TABLE ingredients
     ADD COLUMN IF NOT EXISTS par_qty           NUMERIC(10,2),
     ADD COLUMN IF NOT EXISTS par_unit          TEXT,
     ADD COLUMN IF NOT EXISTS buy_frequency     TEXT CHECK (buy_frequency IN ('daily','weekly','biweekly','monthly','monthly_weekday','adhoc')),
     ADD COLUMN IF NOT EXISTS buy_day_of_week   INTEGER CHECK (buy_day_of_week BETWEEN 0 AND 6),
     ADD COLUMN IF NOT EXISTS buy_day_of_month  INTEGER CHECK (buy_day_of_month BETWEEN 1 AND 31),
     ADD COLUMN IF NOT EXISTS buy_week_of_month INTEGER CHECK (buy_week_of_month BETWEEN 1 AND 5)`,

  // Which sites stock each ingredient (drives the derived is_routine flag)
  `CREATE TABLE IF NOT EXISTS ingredient_locations (
    ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    location_id   UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    PRIMARY KEY (ingredient_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ingredient_locations_company ON ingredient_locations(company_id, location_id)`,

  // On-hand counts per ingredient per location
  `CREATE TABLE IF NOT EXISTS ingredient_inventory (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id   UUID        NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    location_id     UUID        REFERENCES locations(id) ON DELETE CASCADE,
    company_id      UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    sort_order      INTEGER     NOT NULL DEFAULT 0,
    current_qty     NUMERIC(10,2) DEFAULT 0,
    last_counted_at TIMESTAMPTZ,
    last_counted_by UUID        REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(ingredient_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ingredient_inventory_company ON ingredient_inventory(company_id, location_id)`,

  // Count history log
  `CREATE TABLE IF NOT EXISTS ingredient_inventory_log (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    ingredient_id UUID        NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    location_id   UUID        REFERENCES locations(id) ON DELETE CASCADE,
    company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    qty           NUMERIC(10,2) NOT NULL,
    counted_by    UUID        REFERENCES users(id) ON DELETE SET NULL,
    counted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ingredient_inv_log_item ON ingredient_inventory_log(ingredient_id, counted_at DESC)`,

  // ── Kitchen consolidation, Phase C (teardown) ────────────────────────────
  // The shopping_items subsystem was a never-finished prototype; its features
  // now live on `ingredients`. Data was backed up to
  // backups/shopping_tables_pre_teardown_2026-06-19.sql before dropping.
  // Drop the FK columns linking shopping_item_raw → shopping_items first.
  `ALTER TABLE shopping_item_raw
     DROP COLUMN IF EXISTS shopping_item_id,
     DROP COLUMN IF EXISTS fuzzy_match_id`,
  `DROP TABLE IF EXISTS shopping_inventory_log`,
  `DROP TABLE IF EXISTS shopping_inventory`,
  `DROP TABLE IF EXISTS shopping_item_purchases`,
  `DROP TABLE IF EXISTS shopping_item_locations`,
  `DROP TABLE IF EXISTS shopping_items`,

  // ── Policy announcements ─────────────────────────────────────────────────
  // A policy is an announcement flagged is_policy=true. It ignores
  // effective_from/until and stays active until the author sets
  // policy_required=false. Signatures are tracked separately from the
  // plain-click announcement_acknowledgments table since a policy needs a
  // typed name + timestamp.
  `ALTER TABLE announcements ADD COLUMN IF NOT EXISTS is_policy BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE announcements ADD COLUMN IF NOT EXISTS policy_required BOOLEAN NOT NULL DEFAULT true`,
  `CREATE TABLE IF NOT EXISTS policy_signatures (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID        NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    user_id         UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    signed_name     TEXT        NOT NULL,
    signed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(announcement_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_policy_signatures_announcement ON policy_signatures(announcement_id)`,
  `CREATE INDEX IF NOT EXISTS idx_policy_signatures_user ON policy_signatures(user_id)`,

  // ── Wine inventory ────────────────────────────────────────────────────────
  // product_inventory is the fast "current count" cache (one row per
  // product+location, upserted on every entry); product_inventory_log is the
  // append-only history that powers "as of date" reporting. Counts are stored
  // as a single canonical total_bottles (case size is a fixed 12, applied in
  // application code via server/lib/wineInventory.js) so cross-location sums
  // never need separate case/bottle rollover logic.
  `CREATE TABLE IF NOT EXISTS product.product_inventory (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id      UUID        NOT NULL REFERENCES product.products(id) ON DELETE CASCADE,
    location_id     UUID        NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    company_id      UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    total_bottles   INTEGER     NOT NULL DEFAULT 0,
    last_counted_at TIMESTAMPTZ,
    last_counted_by UUID        REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(product_id, location_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_product_inventory_location ON product.product_inventory(location_id)`,
  `CREATE TABLE IF NOT EXISTS product.product_inventory_log (
    id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id    UUID        NOT NULL REFERENCES product.products(id) ON DELETE CASCADE,
    location_id   UUID        NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    company_id    UUID        NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    total_bottles INTEGER     NOT NULL,
    counted_by    UUID        REFERENCES users(id) ON DELETE SET NULL,
    counted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_product_inv_log_lookup ON product.product_inventory_log(product_id, location_id, counted_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_product_inv_log_company_date ON product.product_inventory_log(company_id, counted_at DESC)`,

  // Commerce7's top-level product "Type" (e.g. Wine vs Non-Wine) — distinct
  // from wine_style (Red/White/Rosé/etc, sourced from wine.type). Needed to
  // filter wine products out of food/merchandise items synced from C7.
  `ALTER TABLE product.products ADD COLUMN IF NOT EXISTS product_type VARCHAR(100)`,
  `CREATE INDEX IF NOT EXISTS idx_products_type ON product.products(company_id, product_type)`,

  // ── "User + Inventory" role: normal member permissions plus access to
  // Wine Inventory (entry + reports), but not the Products catalog itself.
  `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`,
  `ALTER TABLE users ADD CONSTRAINT users_role_check
     CHECK (role IN ('member', 'manager', 'owner', 'gc', 'inventory'))`,

  // ── Kitchen: per-location PAR levels ─────────────────────────────────────
  // Par used to be a single global value on ingredients.par_qty. Each location
  // now sets its own par (stocking config lives on ingredient_locations, the
  // count lives on ingredient_inventory). Seed each stocked location's par from
  // the old global value so nothing is lost; ingredients.par_qty stays as the
  // default applied to newly-stocked locations.
  `ALTER TABLE ingredient_locations
     ADD COLUMN IF NOT EXISTS par_qty  NUMERIC(10,2),
     ADD COLUMN IF NOT EXISTS par_unit TEXT`,
  `UPDATE ingredient_locations il
     SET par_qty = i.par_qty, par_unit = i.par_unit
     FROM ingredients i
     WHERE i.id = il.ingredient_id
       AND il.par_qty IS NULL
       AND i.par_qty IS NOT NULL`,

  // ── Kitchen: single company-wide "cost to shop" ──────────────────────────
  // One flat trip cost distributed across a shopping list by each item's dollar
  // share. (Phase 2 source-comparison may later need per-store costs.)
  `CREATE TABLE IF NOT EXISTS kitchen_settings (
    company_id   UUID          PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    cost_to_shop NUMERIC(10,2) NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
  )`,

  // Cost to shop is PER STORE (two stores on a run = two trip costs). Each
  // store's cost is spread only across that store's items. kitchen_settings
  // .cost_to_shop is kept as the default applied to stores with no explicit cost.
  `CREATE TABLE IF NOT EXISTS kitchen_store_costs (
    company_id   UUID          NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    vendor       TEXT          NOT NULL,
    cost_to_shop NUMERIC(10,2) NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, vendor)
  )`,

  // ── Kitchen: per-location buy frequency ──────────────────────────────────
  // Like par, buy frequency/schedule is per location. Seed each stocked
  // location from the old global values on ingredients.
  `ALTER TABLE ingredient_locations
     ADD COLUMN IF NOT EXISTS buy_frequency     TEXT CHECK (buy_frequency IN ('daily','weekly','biweekly','monthly','monthly_weekday','adhoc')),
     ADD COLUMN IF NOT EXISTS buy_day_of_week   INTEGER CHECK (buy_day_of_week BETWEEN 0 AND 6),
     ADD COLUMN IF NOT EXISTS buy_day_of_month  INTEGER CHECK (buy_day_of_month BETWEEN 1 AND 31),
     ADD COLUMN IF NOT EXISTS buy_week_of_month INTEGER CHECK (buy_week_of_month BETWEEN 1 AND 5)`,
  `UPDATE ingredient_locations il
     SET buy_frequency     = i.buy_frequency,
         buy_day_of_week   = i.buy_day_of_week,
         buy_day_of_month  = i.buy_day_of_month,
         buy_week_of_month = i.buy_week_of_month
     FROM ingredients i
     WHERE i.id = il.ingredient_id
       AND il.buy_frequency IS NULL
       AND i.buy_frequency IS NOT NULL`,

  // ── Recipes can consume other recipes (sub-recipes / components) ──────────
  // e.g. Burrata (a prep recipe) is a component of the Fennel Thyme & Sausage
  // pizza. child_recipe_id is RESTRICT so a recipe used as a component can't be
  // deleted out from under its parent.
  `CREATE TABLE IF NOT EXISTS recipe_components (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_recipe_id UUID NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    child_recipe_id  UUID NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
    company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    quantity         NUMERIC(10,3),
    unit             VARCHAR(10),
    position         INTEGER NOT NULL DEFAULT 0,
    note             TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_components_parent ON recipe_components(parent_recipe_id)`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_components_child  ON recipe_components(child_recipe_id)`,

  // ── Kindred AI: persistent chat sessions (private by default, shareable via
  // invite link). Long-term company-wide memory already lives in square_ai_facts.
  `CREATE TABLE IF NOT EXISTS ai_sessions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT,
    share_token TEXT UNIQUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_sessions_company_user ON ai_sessions(company_id, user_id, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
    role       TEXT NOT NULL,
    content    TEXT,
    sql        TEXT,
    rows       JSONB,
    fields     JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_messages_session ON ai_messages(session_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_session_shares (
    session_id UUID NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, user_id)
  )`,

  // Kindred AI usage log — one row per question, with token counts and an
  // estimated cost, for the manager-only usage report.
  `CREATE TABLE IF NOT EXISTS ai_usage_log (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    model         TEXT,
    question      TEXT,
    input_tokens  INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd      NUMERIC(10,4) NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_company_date ON ai_usage_log(company_id, created_at DESC)`,

  // ── Canonical reporting views ────────────────────────────────────────────
  // Single source of truth for sales & labor figures. All amounts are already
  // in DOLLARS (cents ÷ 100 baked in) so nothing downstream — Kindred AI or the
  // scheduled reports — ever has to remember to divide, exclude tax, or scope
  // out Commerce7. Definitions match the emailed labor reports and Square's
  // Reporting-API "Net Sales" (gross line-item sales − discounts, EXCLUDES tax,
  // tips, service charges; Square/tasting-room only). Day boundaries use the
  // company timezone (America/Denver).

  // Square Net Sales per day/location, in dollars, excl tax — Square only.
  // EXCLUDES non-POS revenue: security deposits (and by extension their refunds,
  // which Square never nets out of sales anyway), event/dinner tickets, venue
  // rental and gift-card sales. None of it reflects tasting-room activity that
  // needs staffing, but all of it used to land on a single day and distort both
  // the scheduling forecast and labor %. Some days were 100% deposit — e.g.
  // 2025-07-07 and 2025-07-28 each read $500 of "sales" with nothing sold, which
  // the forecast would then staff for a year later.
  // KEPT deliberately: 'Cover' (door charge = real same-day attendance) and
  // 'Pie Pairing' (a wine/food pairing that merely sits in Square's Tickets
  // category). Gift-card REDEMPTIONS still count — they ring as normal sales.
  `CREATE OR REPLACE VIEW team_square.v_square_net_sales_daily AS
   SELECT
     (o.created_at AT TIME ZONE 'America/Denver')::date AS sales_date,
     o.location_id,
     SUM(li.gross_sales_amount - COALESCE(li.total_discount_amount, 0)) / 100.0 AS net_sales,
     COUNT(DISTINCT o.id) AS order_count
   FROM team_square."order" o
   JOIN team_square.order_line_item li ON li.order_id = o.id
   LEFT JOIN team_square.catalog_item_variation civ ON civ.id = li.catalog_object_id
   LEFT JOIN team_square.catalog_item ci             ON ci.id  = civ.item_id
   LEFT JOIN team_square.catalog_category cc         ON cc.id  = ci.reporting_category_id
   WHERE o.state = 'COMPLETED'
     -- COALESCE(...,false) so uncategorized lines (cc.name NULL) are KEPT, not dropped.
     AND NOT COALESCE(
             ( cc.name IN ('Event', 'Tickets', 'Gift Card')
               AND COALESCE(li.name, '') NOT IN ('Cover', 'Pie Pairing') )
          OR li.item_type = 'GIFT_CARD'
          OR COALESCE(li.name, '') ~* 'ticket|gift card|deposit|reembursement|reimbursement'
         , false)
   GROUP BY 1, 2`,

  // Labor cost + hours per shift, in dollars — closed shifts only.
  `CREATE OR REPLACE VIEW team_square.v_labor_daily AS
   SELECT
     (s.start_at AT TIME ZONE 'America/Denver')::date AS work_date,
     s.location_id,
     s.wage_title,
     s.team_member_id,
     s.id AS shift_id,
     EXTRACT(EPOCH FROM (s.end_at - s.start_at)) / 3600.0 AS hours,
     EXTRACT(EPOCH FROM (s.end_at - s.start_at)) / 3600.0 * COALESCE(s.wage_hourly_rate_amount, 0) / 100.0 AS labor_cost
   FROM team_square.shift s
   WHERE s.status = 'CLOSED' AND s.end_at IS NOT NULL AND s.start_at IS NOT NULL`,

  // Labor % per day = labor cost ÷ Square Net Sales (Square-only). To get a
  // labor % for any range, SUM(labor_cost) / SUM(net_sales) over the range —
  // never average the daily percentages.
  `CREATE OR REPLACE VIEW team_square.v_labor_pct_daily AS
   SELECT
     COALESCE(sd.sales_date, ld.work_date) AS the_date,
     COALESCE(sd.net_sales, 0) AS net_sales,
     COALESCE(ld.labor_cost, 0) AS labor_cost,
     CASE WHEN COALESCE(sd.net_sales, 0) > 0
          THEN ROUND((ld.labor_cost / sd.net_sales * 100)::numeric, 2) END AS labor_pct
   FROM (SELECT sales_date, SUM(net_sales) AS net_sales
         FROM team_square.v_square_net_sales_daily GROUP BY 1) sd
   FULL JOIN (SELECT work_date, SUM(labor_cost) AS labor_cost
              FROM team_square.v_labor_daily GROUP BY 1) ld
     ON sd.sales_date = ld.work_date`,

  // Commerce7 (online / club / DTC) sales per day, in dollars. Kept SEPARATE
  // from the labor % denominator on purpose — this is whole-company revenue,
  // not tasting-room sales served by hourly labor.
  `CREATE OR REPLACE VIEW commerce7.v_sales_daily AS
   SELECT
     (order_paid_date AT TIME ZONE 'America/Denver')::date AS sales_date,
     SUM(total) / 100.0 AS total_sales,
     SUM(sub_total) / 100.0 AS subtotal,
     COUNT(*) AS order_count
   FROM commerce7.orders
   WHERE payment_status = 'Paid' AND order_paid_date IS NOT NULL
   GROUP BY 1`,

  // ===== Scheduling module (docs/SCHEDULING.md) =====
  // 080: add 'schedule' role (Manager + Schedule) — drop then re-add the CHECK
  `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`,
  `ALTER TABLE users ADD CONSTRAINT users_role_check
     CHECK (role IN ('member','manager','owner','gc','inventory','schedule'))`,
  // 081: scheduling_settings — one row per company
  `CREATE TABLE IF NOT EXISTS scheduling_settings (
    company_id            UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    target_labor_pct      NUMERIC(5,2)  NOT NULL DEFAULT 25.00,
    avoid_overtime        BOOLEAN       NOT NULL DEFAULT true,
    forecast_w_lastweek   NUMERIC(4,3)  NOT NULL DEFAULT 0.400,
    forecast_w_lastyear   NUMERIC(4,3)  NOT NULL DEFAULT 0.600,
    labor_warn_threshold  NUMERIC(5,2)  NOT NULL DEFAULT 50.00,
    week_start_dow        INTEGER       NOT NULL DEFAULT 3,          -- 3 = Wednesday (Square workweek)
    feedback_prompt_enabled BOOLEAN     NOT NULL DEFAULT false,
    operating_hours       JSONB         NOT NULL DEFAULT '{}'::jsonb,
    coverage_rules        JSONB         NOT NULL DEFAULT '{}'::jsonb,
    max_hours_per_week    NUMERIC(5,2),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_by            UUID REFERENCES users(id) ON DELETE SET NULL
  )`,
  // 082: kindred_events — events + performers (factor layer; backfilled from WordPress TEC)
  `CREATE TABLE IF NOT EXISTS kindred_events (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    location_id   UUID REFERENCES locations(id) ON DELETE SET NULL,
    source        VARCHAR(30) NOT NULL DEFAULT 'wordpress',
    source_id     VARCHAR(64),
    event_date    DATE NOT NULL,
    start_at      TIMESTAMPTZ,
    end_at        TIMESTAMPTZ,
    title         TEXT,
    performer     VARCHAR(120),
    category      VARCHAR(40),
    venue_name    VARCHAR(120),
    raw_excerpt   TEXT,
    synced_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, source, source_id, event_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_kindred_events_date ON kindred_events(company_id, event_date)`,
  `CREATE INDEX IF NOT EXISTS idx_kindred_events_perf ON kindred_events(company_id, performer)`,
  // 083: weather_daily — per-location daily weather (Open-Meteo forecast + ERA5 archive)
  `CREATE TABLE IF NOT EXISTS weather_daily (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    location_id   UUID REFERENCES locations(id) ON DELETE CASCADE,
    wx_date       DATE NOT NULL,
    temp_max      NUMERIC(5,1),
    temp_min      NUMERIC(5,1),
    precip_prob   INTEGER,
    precip_sum    NUMERIC(6,2),
    weather_code  INTEGER,
    condition     VARCHAR(40),
    is_forecast   BOOLEAN NOT NULL DEFAULT false,
    synced_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, location_id, wx_date)
  )`,
  // 084: special_days — holidays + auto-detected special/slow days
  `CREATE TABLE IF NOT EXISTS special_days (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    label          VARCHAR(120) NOT NULL,
    rule_type      VARCHAR(20) NOT NULL,          -- fixed_date | floating | one_off
    month          INTEGER,
    day            INTEGER,
    weekday        INTEGER,
    week_of_month  INTEGER,
    one_off_date   DATE,
    effect         VARCHAR(20),                   -- big | slow | closed
    multiplier     NUMERIC(5,3),
    recommend_action VARCHAR(20),                 -- open | reduced | closed
    auto_detected  BOOLEAN NOT NULL DEFAULT false,
    confirmed      BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // 085: schedule_drafts — a weekly draft per location (Wed–Tue)
  `CREATE TABLE IF NOT EXISTS schedule_drafts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    location_id      UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    week_start       DATE NOT NULL,               -- Wednesday
    status           VARCHAR(20) NOT NULL DEFAULT 'draft', -- draft|pending_approval|approved|published
    forecast_sales     NUMERIC(12,2),
    labor_budget       NUMERIC(12,2),
    target_hours       NUMERIC(8,2),
    projected_labor_pct NUMERIC(5,2),
    notes            TEXT,
    created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_at      TIMESTAMPTZ,
    published_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, location_id, week_start)
  )`,
  // 086: schedule_draft_shifts — individual shifts within a draft
  `CREATE TABLE IF NOT EXISTS schedule_draft_shifts (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    draft_id               UUID NOT NULL REFERENCES schedule_drafts(id) ON DELETE CASCADE,
    square_team_member_id  VARCHAR(64),
    user_id                UUID REFERENCES users(id) ON DELETE SET NULL,
    square_job_id          VARCHAR(64),
    job_title              VARCHAR(120),
    start_at               TIMESTAMPTZ NOT NULL,
    end_at                 TIMESTAMPTZ NOT NULL,
    source                 VARCHAR(20) NOT NULL DEFAULT 'scaled',   -- scaled | manual
    square_scheduled_shift_id VARCHAR(64),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_draft_shifts_draft ON schedule_draft_shifts(draft_id)`,
  // 087: day_feedback — post-shift SMS+PIN feedback (default disabled via settings)
  `CREATE TABLE IF NOT EXISTS day_feedback (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    location_id   UUID REFERENCES locations(id) ON DELETE SET NULL,
    work_date     DATE NOT NULL,
    user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    sentiment     SMALLINT,                        -- 1 frown | 2 neutral | 3 smile
    staffing      VARCHAR(12),                     -- over | right | under
    note          TEXT,
    token         UUID NOT NULL DEFAULT gen_random_uuid(),
    sent_at       TIMESTAMPTZ,
    responded_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, work_date, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_day_feedback_token ON day_feedback(token)`,
  // 088: factor sync config — WordPress events source + local-events feeds + last-sync stamp
  `ALTER TABLE scheduling_settings
     ADD COLUMN IF NOT EXISTS wordpress_url   VARCHAR(255),
     ADD COLUMN IF NOT EXISTS event_feeds     JSONB NOT NULL DEFAULT '[]'::jsonb,
     ADD COLUMN IF NOT EXISTS factor_synced_at TIMESTAMPTZ`,
  // 089: seed Kindred's scheduling_settings row + WordPress events URL (living-data source)
  `INSERT INTO scheduling_settings (company_id, wordpress_url)
     SELECT id, 'https://kindredvineyards.com' FROM companies
     WHERE id = '8d2df498-b5c0-4f73-94cd-323956036113'
     ON CONFLICT (company_id) DO UPDATE SET wordpress_url = EXCLUDED.wordpress_url`,
  // 090: events sync reads WordPress DB creds from wp-config.php on the co-located box
  // (the prod server can't reach its own public domain, so REST-over-HTTPS is out).
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS wordpress_config_path VARCHAR(255)`,
  // 091: seed Kindred's wp-config path
  `UPDATE scheduling_settings SET wordpress_config_path = '/home/kindredv/public_html/wp-config.php'
     WHERE company_id = '8d2df498-b5c0-4f73-94cd-323956036113'`,
  // 092: post-shift feedback emphasis (1–5, how strongly the employee wants us to act; default 1)
  `ALTER TABLE day_feedback ADD COLUMN IF NOT EXISTS emphasis SMALLINT NOT NULL DEFAULT 1`,
  // 093: feedback_always — users who get the shift survey even without a Square clock-out (owners/floaters)
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS feedback_always BOOLEAN NOT NULL DEFAULT false`,
  // 094: mark Craig + Elisha as always-on (they don't clock out but need the survey)
  `UPDATE users SET feedback_always = true
     WHERE company_id = '8d2df498-b5c0-4f73-94cd-323956036113' AND display_name IN ('Craig Davis','Elisha Brooks')`,
  // 095: send hour (company-local) for always-on recipients; default 8pm
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS feedback_send_hour INTEGER NOT NULL DEFAULT 20`,
  // 096: musicians — performer roster + factor (lift, photo, links, rate, contact)
  `CREATE TABLE IF NOT EXISTS musicians (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name         VARCHAR(160) NOT NULL,
    stage_name   VARCHAR(160),
    bio          TEXT,
    photo_url    TEXT,
    website_url  TEXT,
    links        JSONB NOT NULL DEFAULT '[]'::jsonb,
    rate_amount  NUMERIC(10,2),
    rate_unit    VARCHAR(10),
    phone        VARCHAR(40),
    email        VARCHAR(160),
    lift_pct     NUMERIC(6,1),
    lift_nights  INTEGER,
    lift_updated_at TIMESTAMPTZ,
    notes        TEXT,
    active       BOOLEAN NOT NULL DEFAULT true,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(company_id, name)
  )`,
  // 097: events — TeamHub-authored events (source of truth; pushed to The Events Calendar)
  `CREATE TABLE IF NOT EXISTS events (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    location_id   UUID REFERENCES locations(id) ON DELETE SET NULL,
    musician_id   UUID REFERENCES musicians(id) ON DELETE SET NULL,
    title         TEXT NOT NULL,
    description   TEXT,
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ,
    all_day       BOOLEAN NOT NULL DEFAULT false,
    cost          NUMERIC(10,2),
    event_url     TEXT,
    image_url     TEXT,
    category      VARCHAR(60),
    status        VARCHAR(20) NOT NULL DEFAULT 'draft',
    wp_event_id   VARCHAR(64),
    wp_synced_at  TIMESTAMPTZ,
    source        VARCHAR(30) NOT NULL DEFAULT 'teamhub',
    reminder_week_sent_at TIMESTAMPTZ,
    reminder_day_sent_at  TIMESTAMPTZ,
    created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_events_start ON events(company_id, start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_musician ON events(musician_id)`,
  `CREATE INDEX IF NOT EXISTS idx_events_wp ON events(wp_event_id)`,
  // 098: talent type (musician / class instructor / business / other)
  `ALTER TABLE musicians ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'musician'`,
  // 099: talent reminders — track the 1-month mark + enable toggle + editable templates
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS reminder_month_sent_at TIMESTAMPTZ`,
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS talent_reminders_enabled BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS reminder_msg_month TEXT DEFAULT 'Hi {talent}! You are booked for {event} at {location} on {date} at {time}. We are excited to have you — reply if anything changes.'`,
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS reminder_msg_week TEXT DEFAULT 'Hi {talent} — one week out! {event} at {location} on {date} at {time}. Reply with any questions.'`,
  `ALTER TABLE scheduling_settings ADD COLUMN IF NOT EXISTS reminder_msg_day TEXT DEFAULT 'Hi {talent}, reminder: you are playing {event} at {location} tomorrow, {date} at {time}. See you there!'`,
  // 100: event internal layer — notes (never promoted to WordPress) + tasks/checklists
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS internal_notes TEXT`,
  `CREATE TABLE IF NOT EXISTS event_tasks (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    checklist     VARCHAR(80) NOT NULL DEFAULT 'Checklist',
    title         TEXT NOT NULL,
    assignee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    done          BOOLEAN NOT NULL DEFAULT false,
    done_at       TIMESTAMPTZ,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_event_tasks_event ON event_tasks(event_id)`,

  // Amazon authenticator (TOTP) secret — lets the harvester log into Amazon
  // Business fully automatically (username + password + generated 2FA code),
  // ending the manual cookie-capture / daily "session expired" cycle.
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS amazon_otp_secret TEXT`,
  // 101: promo_tasks — manual-assist promotion ticklers with escalating SMS reminders
  `CREATE TABLE IF NOT EXISTS promo_tasks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    event_id       UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    channel        VARCHAR(40),
    assignee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    escalate_to    JSONB NOT NULL DEFAULT '[]'::jsonb,
    done           BOOLEAN NOT NULL DEFAULT false,
    done_at        TIMESTAMPTZ,
    done_by        UUID REFERENCES users(id) ON DELETE SET NULL,
    reminders_sent JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_promo_tasks_event ON promo_tasks(event_id)`,
  // 102: promotion contacts (orgs we email), email templates, and scheduled event emails
  `CREATE TABLE IF NOT EXISTS promo_contacts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name       VARCHAR(160) NOT NULL,
    org        VARCHAR(160),
    email      VARCHAR(200),
    phone      VARCHAR(40),
    website    TEXT,
    role       VARCHAR(80),
    notes      TEXT,
    active     BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS promo_templates (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name       VARCHAR(160) NOT NULL,
    subject    TEXT NOT NULL,
    body_html  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS promo_emails (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    event_id    UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    contact_id  UUID REFERENCES promo_contacts(id) ON DELETE CASCADE,
    template_id UUID REFERENCES promo_templates(id) ON DELETE SET NULL,
    send_at     TIMESTAMPTZ NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'scheduled',
    sent_at     TIMESTAMPTZ,
    error       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_promo_emails_due ON promo_emails(status, send_at)`,
  `CREATE INDEX IF NOT EXISTS idx_promo_emails_event ON promo_emails(event_id)`,
  // 103: optional landscape "social" image for Google/FB posts (featured image is often square/portrait)
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS social_image_url TEXT`,
  // 104: talent contact/payment fields
  `ALTER TABLE musicians
     ADD COLUMN IF NOT EXISTS main_contact   VARCHAR(160),
     ADD COLUMN IF NOT EXISTS write_check_to VARCHAR(160),
     ADD COLUMN IF NOT EXISTS address        TEXT`,
  // 105: website — event slugs (readable detail URLs on the new site)
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS slug VARCHAR(220)`,
  `UPDATE events SET slug =
     regexp_replace(regexp_replace(lower(title), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g')
     || '-' || to_char(start_at, 'YYYY-MM-DD')
   WHERE slug IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_events_slug ON events(slug)`,
  // 106: website — short venue keys for per-location event pages (/estate, /creek)
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS web_slug VARCHAR(40)`,
  `UPDATE locations SET web_slug = CASE WHEN name ILIKE '%creek%' THEN 'creek' ELSE 'estate' END
   WHERE web_slug IS NULL`,
  // 107: scheduled reports — email delivery. Reports were SMS-only (a Twilio text
  // with a view link), which is why the monthly wine-volume report had to live
  // outside this system as its own scheduler. DEFAULT 'sms' so every existing
  // report keeps behaving exactly as before.
  `ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS delivery_method VARCHAR(10) NOT NULL DEFAULT 'sms'`,
  `ALTER TABLE scheduled_report_runs ADD COLUMN IF NOT EXISTS email_sent_count INTEGER NOT NULL DEFAULT 0`,
  // 108: Idaho ABC monthly wine report. Each filing is stored so that the next
  // month's Beginning Inventory chains from what was actually FILED rather than
  // being recomputed — the state's copy is the authority, and a recomputed
  // beginning would silently drift away from it.
  // free_tastings and residual are tracked separately even though ABC combines
  // them on one line: the residual is an error check, not an input. See
  // docs/ABC_FILING.md §4.
  `CREATE TABLE IF NOT EXISTS abc_filings (
     id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id          UUID NOT NULL,
     period_month        DATE NOT NULL,
     beginning_inventory NUMERIC(12,2) NOT NULL DEFAULT 0,
     purchases           NUMERIC(12,2) NOT NULL DEFAULT 0,
     production          NUMERIC(12,2) NOT NULL DEFAULT 0,
     spoilage_samples    NUMERIC(12,2) NOT NULL DEFAULT 0,
     free_tastings       NUMERIC(12,2) NOT NULL DEFAULT 0,
     residual            NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_wholesale     NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_retail        NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_other         NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_consumers     NUMERIC(12,2) NOT NULL DEFAULT 0,
     returned_product    NUMERIC(12,2) NOT NULL DEFAULT 0,
     ending_inventory    NUMERIC(12,2) NOT NULL DEFAULT 0,
     counted_bottles     INTEGER,
     counted_at          TIMESTAMPTZ,
     status              VARCHAR(20) NOT NULL DEFAULT 'draft',
     notes               TEXT,
     prepared_at         TIMESTAMPTZ,
     filed_at            TIMESTAMPTZ,
     filed_by            UUID,
     created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (company_id, period_month)
   )`,
  // Seed the reconciled Apr–Jun 2026 filings. April's production of 940.55 is a
  // reconciling entry bridging the estimated March-end inventory (1,778.00) to the
  // first real physical count (1,984.86 gal on Jul 3-4) — Craig's decision, recorded
  // in docs/ABC_FILING.md §5. It is NOT measured production, and it does not recur.
  `INSERT INTO abc_filings
     (company_id, period_month, beginning_inventory, production, spoilage_samples,
      free_tastings, sales_consumers, returned_product, ending_inventory, status, notes, filed_at)
   VALUES
     ('8d2df498-b5c0-4f73-94cd-323956036113','2026-04-01',1778.00,940.55,10.88,10.88,103.83, 6.34,2610.19,'filed',
      'Production is a reconciling entry bridging the estimated March-end inventory to the Jul 3-4 physical count. Not measured production.', NOW()),
     ('8d2df498-b5c0-4f73-94cd-323956036113','2026-05-01',2610.19,  0.00,18.00,18.00,216.75, 9.31,2384.75,'filed',
      'Real bottling run this month (25 Viognier WS, 144 cs, 342.37 gal, bottled 2026-05-28) is absorbed into the April reconciling entry rather than reported here.', NOW()),
     ('8d2df498-b5c0-4f73-94cd-323956036113','2026-06-01',2384.75,  0.00,14.44,14.44,401.54,35.86,2004.63,'filed', NULL, NOW())
   ON CONFLICT (company_id, period_month) DO NOTHING`,
  `CREATE INDEX IF NOT EXISTS idx_abc_filings_company_month ON abc_filings(company_id, period_month DESC)`,
  // 109: feedback_always is a DAILY subscription, not "exempt from clocking out".
  // Migration 094 set it for both Craig and Elisha. Elisha works a normal schedule,
  // so she was texted the post-shift survey on her days off too — 14 spurious texts
  // in 30 days. Craig never clocks in and wants the daily prompt, so he keeps it;
  // Elisha falls back to the normal clock-out branch and is prompted only on days
  // she actually worked.
  `UPDATE users SET feedback_always = false
     WHERE company_id = '8d2df498-b5c0-4f73-94cd-323956036113'
       AND display_name = 'Elisha Brooks'`,
  // ── 110: Club 77 PWA push notifications ────────────────────────────────────
  // Groups are DATA, not an enum, so a new lane is a row rather than a deploy.
  // Two per-group switches Craig asked for:
  //   default_enabled   — is a brand-new member (or an existing one when this
  //                       group is added later) opted in to start?
  //   member_toggleable — false means the member cannot switch it off. That is
  //                       how Wine Releases stays mandatory. Enforced server-side,
  //                       not just greyed out in the PWA.
  // is_system marks groups the system itself depends on (Events auto-files every
  // event notification here; Wine Releases is driven by the Commerce7 Club Package
  // webhook). Those cannot be deleted.
  `CREATE TABLE IF NOT EXISTS club_notification_groups (
     id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id        UUID NOT NULL,
     key               VARCHAR(40) NOT NULL,
     name              VARCHAR(60) NOT NULL,
     description       VARCHAR(120),
     icon              VARCHAR(8),
     default_enabled   BOOLEAN NOT NULL DEFAULT false,
     member_toggleable BOOLEAN NOT NULL DEFAULT true,
     is_system         BOOLEAN NOT NULL DEFAULT false,
     sort_order        INTEGER NOT NULL DEFAULT 0,
     active            BOOLEAN NOT NULL DEFAULT true,
     created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (company_id, key)
   )`,
  // No FK to club_steward.member_accounts on purpose: ClubSteward and TeamHub run
  // separate migration runners against the same database, so a cross-schema FK
  // would make ordering matter. account_id is the member_accounts id.
  `CREATE TABLE IF NOT EXISTS club_notification_prefs (
     account_id  UUID NOT NULL,
     group_id    UUID NOT NULL REFERENCES club_notification_groups(id) ON DELETE CASCADE,
     enabled     BOOLEAN NOT NULL,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (account_id, group_id)
   )`,
  // One row per browser/device. endpoint is the push service URL and is the
  // natural key — re-subscribing the same device returns the same endpoint.
  `CREATE TABLE IF NOT EXISTS club_push_subscriptions (
     id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id      UUID NOT NULL,
     account_id      UUID NOT NULL,
     endpoint        TEXT NOT NULL UNIQUE,
     p256dh          TEXT NOT NULL,
     auth            TEXT NOT NULL,
     user_agent      TEXT,
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     last_success_at TIMESTAMPTZ,
     failure_count   INTEGER NOT NULL DEFAULT 0,
     disabled_at     TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_club_push_subs_account ON club_push_subscriptions(account_id) WHERE disabled_at IS NULL`,
  // A send row IS the scheduled notification — for events it carries event_id, so
  // the Events screen creates/edits/cancels one of these rather than storing
  // notification fields on the event itself.
  `CREATE TABLE IF NOT EXISTS club_notification_sends (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL,
     group_id      UUID NOT NULL REFERENCES club_notification_groups(id),
     event_id      UUID,
     title         VARCHAR(80)  NOT NULL,
     body          VARCHAR(200) NOT NULL,
     url           TEXT,
     scheduled_for TIMESTAMPTZ,
     status        VARCHAR(20) NOT NULL DEFAULT 'scheduled',
     sent_at       TIMESTAMPTZ,
     recipients    INTEGER NOT NULL DEFAULT 0,
     delivered     INTEGER NOT NULL DEFAULT 0,
     failed        INTEGER NOT NULL DEFAULT 0,
     pruned        INTEGER NOT NULL DEFAULT 0,
     error         TEXT,
     created_by    UUID,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_club_sends_due
     ON club_notification_sends(scheduled_for) WHERE status = 'scheduled'`,
  `CREATE INDEX IF NOT EXISTS idx_club_sends_event ON club_notification_sends(event_id)`,
  // VAPID keypair for Web Push. Generated once per company; the public key is
  // handed to the PWA at subscribe time.
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS vapid_public_key  TEXT`,
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS vapid_private_key TEXT`,
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS vapid_subject     TEXT`,
  // 111: seed the four lanes from the Club 77 mockup. Wine Releases is mandatory
  // (member_toggleable=false) and Events is required by the events scheduler —
  // both are is_system and cannot be deleted.
  `INSERT INTO club_notification_groups
     (company_id, key, name, description, icon, default_enabled, member_toggleable, is_system, sort_order)
   VALUES
     ('8d2df498-b5c0-4f73-94cd-323956036113','wine_releases','Wine releases',
      'New vintages & club pickups','◆', true,  false, true,  10),
     ('8d2df498-b5c0-4f73-94cd-323956036113','events_music','Events & music',
      'Live at the Creek & the winery','♪', true,  true,  true,  20),
     ('8d2df498-b5c0-4f73-94cd-323956036113','member_specials','Member specials',
      'Quiet deals, members only','✶', true,  true,  false, 30),
     ('8d2df498-b5c0-4f73-94cd-323956036113','volunteer_harvest','Volunteer & harvest',
      'Lend a hand at crush','♥', false, true,  false, 40)
   ON CONFLICT (company_id, key) DO NOTHING`,
  // 112: recipes — menu-facing title and description, distinct from the internal
  // name/description the kitchen uses. Nullable in the schema because the 20
  // existing recipes predate them; required on CREATE, enforced in the route.
  `ALTER TABLE recipes ADD COLUMN IF NOT EXISTS menu_title       VARCHAR(120)`,
  `ALTER TABLE recipes ADD COLUMN IF NOT EXISTS menu_description TEXT`,
  // Square SKU ties the recipe to what actually rings up, which is what makes
  // plate cost comparable to sales. Also required on create.
  `ALTER TABLE recipes ADD COLUMN IF NOT EXISTS square_sku VARCHAR(60)`,
  // One recipe per SKU — two recipes claiming the same SKU would double-count
  // cost against the same sales line. Partial so the existing rows stay valid.
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_square_sku
     ON recipes(company_id, square_sku) WHERE square_sku IS NOT NULL`,
  // 113: 1..n prep photos per recipe. recipes.photo_path stays as the single hero
  // shot; these are the step-by-step images, ordered and individually captioned.
  `CREATE TABLE IF NOT EXISTS recipe_images (
     id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     recipe_id  UUID NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
     company_id UUID NOT NULL,
     url        TEXT NOT NULL,
     caption    VARCHAR(200),
     position   INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by UUID
   )`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_images_recipe ON recipe_images(recipe_id, position)`,
  // ── 114: Commerce7 club packages — the wine-release notification trigger ────
  // A "club package" is one club tier's release. C7 sends members two automatic
  // emails per package and exposes both dates on the object:
  //   email.twoWeekSendDate  — the heads-up
  //   email.twoDaySendDate   — last call before the card is charged
  // Verified live 2026-07-28: 115/131 packages carry a two-week date, 126/131 a
  // two-day date, sent at 14:00Z (8am Mountain).
  //
  // IMPORTANT: one release is ~9 packages, one per club tier, all sharing the
  // same dates. Notifying per package would fire nine pushes the same morning —
  // sends must be grouped by (process_date, send date) and targeted to the
  // members of that club_id, never broadcast.
  `CREATE TABLE IF NOT EXISTS commerce7.club_package (
     id                              UUID PRIMARY KEY,
     company_id                      UUID NOT NULL,
     club_id                         UUID,
     title                           TEXT,
     status                          TEXT,          -- Active | Archive
     process_date                    TIMESTAMPTZ,
     auto_process_status             TEXT,
     requested_ship_date             TIMESTAMPTZ,
     two_week_send_date              TIMESTAMPTZ,
     two_week_send_status            TEXT,          -- Sent | Pending
     two_day_send_date               TIMESTAMPTZ,
     two_day_send_status             TEXT,
     is_send_credit_card_decline     BOOLEAN,
     pre_shipment_email_instructions TEXT,
     item_choice                     TEXT,
     min_quantity_in_shipment        INTEGER,
     min_order_value_of_shipment     INTEGER,
     club_member_shipment_count      INTEGER,
     allow_customers_to_ship_early   BOOLEAN,
     stats                           JSONB,
     c7_created_at                   TIMESTAMPTZ,
     c7_updated_at                   TIMESTAMPTZ,
     synced_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_club_package_two_week
     ON commerce7.club_package(company_id, two_week_send_date) WHERE status = 'Active'`,
  `CREATE INDEX IF NOT EXISTS idx_c7_club_package_two_day
     ON commerce7.club_package(company_id, two_day_send_date) WHERE status = 'Active'`,
  `CREATE INDEX IF NOT EXISTS idx_c7_club_package_club ON commerce7.club_package(club_id, process_date DESC)`,
  // The wines in each release — lets a notification name what's coming.
  `CREATE TABLE IF NOT EXISTS commerce7.club_package_item (
     id                   UUID PRIMARY KEY,
     package_id           UUID NOT NULL REFERENCES commerce7.club_package(id) ON DELETE CASCADE,
     company_id           UUID NOT NULL,
     product_id           UUID,
     product_title        TEXT,
     product_variant_id   UUID,
     product_variant_title TEXT,
     sku                  TEXT,
     product_type         TEXT,
     item_type            TEXT,
     default_quantity     INTEGER,
     price                INTEGER,
     sort_order           INTEGER,
     synced_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_c7_club_package_item_pkg ON commerce7.club_package_item(package_id, sort_order)`,
  // Register it so it appears in Settings → Commerce7 alongside the others.
  `INSERT INTO teamtask_hub.commerce7_sync_objects (company_id, object_type, label)
   SELECT company_id, 'club_packages', 'Club Packages'
     FROM teamtask_hub.commerce7_sync_objects WHERE object_type = 'clubs'
   ON CONFLICT DO NOTHING`,
  // 115: notification groups behave differently enough that one generic compose
  // form serves none of them well. `source` tells the admin UI which composer to
  // render: manual broadcast, event-driven, or automatic from a C7 club release.
  `ALTER TABLE club_notification_groups
     ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'manual'`,
  `UPDATE club_notification_groups SET source = 'event'        WHERE key = 'events_music'`,
  `UPDATE club_notification_groups SET source = 'club_release' WHERE key = 'wine_releases'`,
  // 116: where a notification lands when tapped, when the send doesn't carry its
  // own URL. Wine releases go to the Commerce7 customer portal, where the member
  // can add/remove wines, change quantities, skip, or ship early before the card
  // is charged. /profile is what the marketing site links as "Club Login", and the
  // PWA's isC7Route regex already routes it to Commerce7's frontend.
  `ALTER TABLE club_notification_groups ADD COLUMN IF NOT EXISTS default_url TEXT`,
  `UPDATE club_notification_groups
      SET default_url = 'https://friend.kindredvineyards.com/profile'
    WHERE key = 'wine_releases' AND default_url IS NULL`,
  // ── 117: Kindred app settings ───────────────────────────────────────────────
  // Send window: Commerce7 mails at 14:00Z = 8am Mountain, before the 9am floor,
  // so push always clamps forward to 9am. That is deliberate — the email lands at
  // breakfast, the push an hour later as a second touch. Window is WINERY-local.
  `CREATE TABLE IF NOT EXISTS kindred_app_settings (
     company_id              UUID PRIMARY KEY,
     send_window_start_hour  INTEGER NOT NULL DEFAULT 9,
     send_window_end_hour    INTEGER NOT NULL DEFAULT 18,
     send_timezone           TEXT    NOT NULL DEFAULT 'America/Denver',
     frequency_cap_count     INTEGER NOT NULL DEFAULT 2,
     frequency_cap_days      INTEGER NOT NULL DEFAULT 7,
     event_lead_days         INTEGER NOT NULL DEFAULT 7,
     event_notify_default    BOOLEAN NOT NULL DEFAULT true,
     imported_notify_default BOOLEAN NOT NULL DEFAULT false,
     release_2wk_title       VARCHAR(80),
     release_2wk_body        VARCHAR(200),
     release_2day_title      VARCHAR(80),
     release_2day_body       VARCHAR(200),
     updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `INSERT INTO kindred_app_settings
     (company_id, release_2wk_title, release_2wk_body, release_2day_title, release_2day_body)
   VALUES ('8d2df498-b5c0-4f73-94cd-323956036113',
     'Your {{club}} release is coming',
     'Ships {{processDate}}. Change your wines or skip this one until {{cutoff}}.',
     'Last call on your {{club}} release',
     'Your card is charged {{processDate}}. Tap to change your wines or skip.')
   ON CONFLICT (company_id) DO NOTHING`,
  // Append-only. "Last interaction" is max(occurred_at); every filter is a query.
  // Deliberately NOT last_opened_at / installed_at columns that five code paths
  // would have to remember to stamp. account_id is nullable — a guest opening the
  // app from the counter board before signing up is the top of the funnel.
  `CREATE TABLE IF NOT EXISTS app_activity (
     id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id  UUID NOT NULL,
     account_id  UUID,
     event_type  VARCHAR(40) NOT NULL,
     occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     send_id     UUID,
     metadata    JSONB
   )`,
  `CREATE INDEX IF NOT EXISTS idx_app_activity_account ON app_activity(account_id, occurred_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_app_activity_type ON app_activity(company_id, event_type, occurred_at DESC)`,
  // NULL = fall back to the per-source default in settings. Imported events default
  // OFF: most events arrive via wordpress_import, and default-on plus a bulk sync
  // would queue a notification for every one of them at once.
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS app_notify BOOLEAN`,
  // ── 118: app perks — the free first tasting, and whatever follows ───────────
  // Tastings ring up in Square, but Square knew the customer on only 65 of the
  // last 3,065 orders — it cannot tell staff who is owed one or record that one
  // was used. Identity lives here, so redemption has to as well.
  //
  // UNIQUE (account_id, perk): one free tasting per account, permanently, however
  // many times the screen is opened.
  //
  // NOTE: these two entries ran as versions 487/488 and were then lost from this
  // file (a scripted edit that silently no-op'd), leaving the array SHORTER than
  // the highest applied version — which meant every later migration was assigned
  // an already-applied number and never ran. Restored in their original positions
  // so the numbering realigns. Do not reorder.
  `CREATE TABLE IF NOT EXISTS kindred_app_perks (
     id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id        UUID NOT NULL,
     account_id        UUID NOT NULL,
     perk              VARCHAR(40) NOT NULL,
     earned_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     redeemed_at       TIMESTAMPTZ,
     redeemed_by       UUID,
     redeemed_location UUID,
     notes             TEXT,
     UNIQUE (account_id, perk)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_app_perks_outstanding
     ON kindred_app_perks(company_id, perk) WHERE redeemed_at IS NULL`,
  // 119: a lane can be scoped to one venue. Creek events and Winery events are
  // different audiences — someone downtown may not want the drive to Sunnyslope.
  // An event notification routes to the event-source lane matching its location,
  // falling back to the unscoped one.
  `ALTER TABLE club_notification_groups ADD COLUMN IF NOT EXISTS location_id UUID`,
  // ── 120: Idaho ABC portal credentials ───────────────────────────────────────
  // Same storage pattern as amazon_password/amazon_otp_secret on this same table:
  // plain columns, entered ONLY through Settings (never through a prompt or
  // chat transcript), returned to the browser only as a configured/not-configured
  // boolean. The raw password is retrievable solely via a service-token-gated
  // endpoint (GET /api/abc/isp-credentials) for Betty's automation.
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS isp_username TEXT`,
  `ALTER TABLE company_integrations ADD COLUMN IF NOT EXISTS isp_password TEXT`,
  // 121: correct the record. April/May/June were reconciled and stored as
  // status='filed' during the original hand-reconciliation — but "filed" there
  // meant "this is the locked, correct internal record", not "submitted to the
  // state". Nothing has actually been entered on apps.isp.idaho.gov for any of
  // the three. Reset to 'draft' so Betty can prepare each one for real, and Craig
  // confirms the state portal submission himself via the existing endpoint,
  // which already refuses service tokens.
  `UPDATE abc_filings SET status = 'draft', filed_at = NULL, filed_by = NULL
     WHERE company_id = '8d2df498-b5c0-4f73-94cd-323956036113'
       AND period_month IN ('2026-04-01','2026-05-01','2026-06-01')`,
  // 122: April's beginning inventory (1,778.00 gal) was Craig's pre-automation
  // estimate — not derived from a prior filing, because no March row existed to
  // chain from. computeFiling() requires a prior-month row to establish
  // Beginning Inventory (see abcFiling.js §prior_filing check), so without this
  // anchor April can never pass preflight and Betty can never prepare it.
  // This March row is NOT something to file or re-derive — it is the fixed
  // historical starting point the whole reconciliation was built from.
  `INSERT INTO abc_filings
     (company_id, period_month, ending_inventory, status, notes, filed_at)
   VALUES
     ('8d2df498-b5c0-4f73-94cd-323956036113','2026-03-01',1778.00,'filed',
      'Pre-automation anchor. This is Craig''s estimated ending inventory for March
       2026, entered directly (not computed) so April has a Beginning Inventory to
       chain from. Not itself a filing to submit or reconcile.', NOW())
   ON CONFLICT (company_id, period_month) DO NOTHING`,
  // 123: distinguishes an anchor row (March: exists only so April has a Beginning
  // Inventory) from a genuinely reconciled month (April/May/June: real line
  // detail). This matters because April and May CANNOT be reproduced by a live
  // computeFiling() call — the reconciliation deliberately booked May's real
  // vintly bottling run (342.37 gal, 25 Viognier WS) onto April instead, per
  // Craig's decision. A fresh recompute correctly flags that as a residual
  // failure; it is not a bug, it is the check working. So these three months
  // must be served to Betty exactly as stored, never recomputed. June's stored
  // figures happen to already match a live recompute, but is treated the same
  // way for consistency.
  `ALTER TABLE abc_filings ADD COLUMN IF NOT EXISTS has_detail BOOLEAN NOT NULL DEFAULT true`,
  `UPDATE abc_filings SET has_detail = false
     WHERE company_id = '8d2df498-b5c0-4f73-94cd-323956036113' AND period_month = '2026-03-01'`,
  // 124: the $0 canary re-texted the owner every ~200s after every deploy today —
  // 5 times in one hour — because it has no memory across server restarts of which
  // transactions it already reported. This table is that memory: an id is only
  // alerted again if its QBO LastUpdatedTime has actually advanced since we last
  // saw it (a genuinely new event), not merely because the process rebooted.
  `CREATE TABLE IF NOT EXISTS qbo_zero_canary_seen (
     company_id        UUID NOT NULL,
     purchase_id       VARCHAR(40) NOT NULL,
     last_updated_time TIMESTAMPTZ NOT NULL,
     first_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     last_alerted_at   TIMESTAMPTZ,
     PRIMARY KEY (company_id, purchase_id)
   )`,
  // 125: record of every attempt to put a report on the Idaho ABC portal.
  // `observed` is the point of this table: after saving, the automation reads
  // the values back off the portal and stores what it actually saw, separately
  // from what it meant to enter. "Saved on the portal" then becomes a checked
  // fact rather than a claim — which is exactly what went wrong when an agent
  // reported a save that had never happened.
  `CREATE TABLE IF NOT EXISTS abc_portal_runs (
     id           SERIAL PRIMARY KEY,
     company_id   UUID NOT NULL,
     period_month DATE NOT NULL,
     status       VARCHAR(20) NOT NULL,
     trigger      VARCHAR(20) NOT NULL,
     entered      JSONB,
     observed     JSONB,
     mismatches   JSONB,
     screenshot   TEXT,
     error        TEXT,
     started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     finished_at  TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS idx_abc_portal_runs_company_month
     ON abc_portal_runs(company_id, period_month DESC, started_at DESC)`,
  // Off by default: filling a state compliance form on a schedule is opt-in.
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS abc_autofill_enabled BOOLEAN NOT NULL DEFAULT false`,
  // 'saved_with_mismatches' is 21 characters and silently blew the 20-char cap,
  // failing the run record after the portal work had already succeeded.
  `ALTER TABLE abc_portal_runs ALTER COLUMN status TYPE VARCHAR(32)`,
  // Which winery a guest-facing app belongs to, keyed by the origin it is
  // served from. Deliberately its own table rather than a column on
  // company_integrations: that row also holds Square, QBO, Twilio, mail, push
  // and half a dozen other credentials, and editing it to point a test app at
  // a different tenant would put all of them in the blast radius.
  //
  // The origin only ever decides WHICH WINERY a NEW account belongs to. It
  // never decides whose account, card or membership — those follow the session.
  // An unknown origin resolves to nothing and is refused; there is no default,
  // because a default is what would let a forged Origin inherit production.
  // No FK on company_id, deliberately. The company that matters here is the one
  // ClubSteward performs the signup as, and those live in club_steward.companies
  // — the Resos tenant has no row in TeamHub's own companies table. A REFERENCES
  // clause would therefore reject exactly the dev mapping this exists to enable.
  // Validity is checked where it is used, against the integration that will
  // actually be called.
  `CREATE TABLE IF NOT EXISTS app_origins (
     origin      TEXT PRIMARY KEY,
     company_id  UUID NOT NULL,
     label       TEXT,
     enabled     BOOLEAN NOT NULL DEFAULT true,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // Production, and the dev origin used for testing against the Resos tenant.
  // Separate rows on purpose: changing the dev mapping cannot touch production.
  `INSERT INTO app_origins (origin, company_id, label) VALUES
     ('https://friend.kindredvineyards.com', '8d2df498-b5c0-4f73-94cd-323956036113', 'Kindred — production'),
     ('http://localhost:5177',               '67722387-c097-4c85-862e-c4ccfca3f8e4', 'Resos — local dev')
   ON CONFLICT (origin) DO NOTHING`,
  // Loyalty points.
  //
  // Append-only. A balance is SUM(points), never a stored figure that can drift
  // from the events that produced it. Every row records who, how many, why and
  // what caused it, so a balance can always be explained and a bad award undone
  // with a compensating entry rather than an edit.
  //
  // customer_id is the Commerce7 customer UUID — the key that club_members.id
  // and pickup_signatures.customer_id already share, and what member_accounts
  // links an app login to.
  //
  // idempotency_key is what stops a replayed webhook, a re-run backfill or a
  // double-scanned redemption from awarding twice. batch lets an entire
  // backfill be dropped or re-run as one unit.
  `CREATE TABLE IF NOT EXISTS loyalty_ledger (
     id              BIGSERIAL PRIMARY KEY,
     company_id      UUID NOT NULL,
     customer_id     UUID NOT NULL,
     points          INTEGER NOT NULL,
     rule_key        VARCHAR(40),
     reason          TEXT,
     source_kind     VARCHAR(30),
     source_id       TEXT,
     idempotency_key TEXT NOT NULL,
     batch           VARCHAR(60),
     occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by      UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ledger_idem
     ON loyalty_ledger(company_id, idempotency_key)`,
  `CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_customer
     ON loyalty_ledger(company_id, customer_id, occurred_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_batch ON loyalty_ledger(batch)`,
  // Earn rates live as data so changing +250 to +300 is a form, not a deploy.
  `CREATE TABLE IF NOT EXISTS loyalty_rules (
     company_id  UUID NOT NULL,
     rule_key    VARCHAR(40) NOT NULL,
     label       TEXT NOT NULL,
     description TEXT,
     points      INTEGER NOT NULL,
     icon        VARCHAR(8),
     active      BOOLEAN NOT NULL DEFAULT true,
     one_time    BOOLEAN NOT NULL DEFAULT false,
     sort_order  INTEGER NOT NULL DEFAULT 0,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     PRIMARY KEY (company_id, rule_key)
   )`,
  // The four rates from the Club Kindred mockups, plus a purchase rule seeded
  // INACTIVE. The mockup rules are deliberately non-purchase — that is the part
  // Square and Commerce7 loyalty cannot score — but most programmes also earn on
  // spend, so the lever exists without altering the designed economics.
  `INSERT INTO loyalty_rules (company_id, rule_key, label, description, points, icon, active, one_time, sort_order)
   VALUES
     ('8d2df498-b5c0-4f73-94cd-323956036113','profile_photo','Add a profile photo','One-time welcome bonus',500,'◎',true,true,1),
     ('8d2df498-b5c0-4f73-94cd-323956036113','event_attend','Attend an event','Check in at the door',250,'♪',true,false,2),
     ('8d2df498-b5c0-4f73-94cd-323956036113','club_pickup','Pick up a release','Every quarter',300,'◆',true,false,3),
     ('8d2df498-b5c0-4f73-94cd-323956036113','referral','Refer a friend','When they join',1000,'♥',true,false,4),
     ('8d2df498-b5c0-4f73-94cd-323956036113','purchase','Purchase','Points per dollar spent',1,'$',false,false,5)
   ON CONFLICT (company_id, rule_key) DO NOTHING`,
  // A member's profile photo. The file name carries a random token rather than
  // the account id: uploads are served as static files, so a guessable path
  // would let anyone enumerate members' faces.
  `ALTER TABLE club_steward.member_accounts
     ADD COLUMN IF NOT EXISTS photo_path TEXT`,
  `ALTER TABLE club_steward.member_accounts
     ADD COLUMN IF NOT EXISTS photo_updated_at TIMESTAMPTZ`,
  // The pickup points reward collecting PROMPTLY, not collecting at all: wine
  // left sitting is inventory the winery is holding on someone else's behalf.
  // 300-for-any-pickup became 400-within-30-days.
  `UPDATE loyalty_rules
      SET label = 'Pick up a release within 30 days',
          description = 'Collect within 30 days of the release',
          points = 400, updated_at = NOW()
    WHERE rule_key = 'club_pickup' AND points = 300`,
  // 126: library wine. Bottles pulled out of the sellable pool and set aside,
  // which may be some of a lot or all of it.
  //
  // library_bottles is a SUBSET of total_bottles, not a sibling of it.
  // total_bottles stays "every bottle physically on the property", so sellable
  // is total - library. Carving library out of the total instead would drop it
  // straight out of the Idaho ABC count, which sums total_bottles — the state
  // filing would then show a loss of exactly the library volume, wine that
  // never left the building. Keeping it a subset makes that impossible by
  // construction rather than by remembering.
  `ALTER TABLE product.product_inventory
     ADD COLUMN IF NOT EXISTS library_bottles INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE product.product_inventory_log
     ADD COLUMN IF NOT EXISTS library_bottles INTEGER NOT NULL DEFAULT 0`,
  // The route and the form both check this, but neither is the guarantee — a
  // bad script or a hand-run UPDATE bypasses both. library_bottles is a subset
  // of the count by definition, so the database is where that belongs.
  `ALTER TABLE product.product_inventory
     DROP CONSTRAINT IF EXISTS product_inventory_library_within_total`,
  `UPDATE product.product_inventory SET library_bottles = total_bottles
     WHERE library_bottles > total_bottles`,
  `ALTER TABLE product.product_inventory
     ADD CONSTRAINT product_inventory_library_within_total
     CHECK (library_bottles >= 0 AND library_bottles <= total_bottles)`,
  // Library stock is kept at the Estate only, so the Creek count screen should
  // not offer the split at all. A per-location flag rather than a name check —
  // "Creek" is a label someone may rename, not a rule.
  `ALTER TABLE locations
     ADD COLUMN IF NOT EXISTS allows_library BOOLEAN NOT NULL DEFAULT true`,
  `UPDATE locations SET allows_library = false WHERE name ILIKE '%creek%'`,

  // ---------------------------------------------------------------------------
  // Product lines: the wine, as distinct from a vintage of it.
  //
  // product.products is currently one row per vintage, so everything true of the
  // *wine* rather than the *vintage* is duplicated on every row — and therefore
  // filled in inconsistently. Of 84 wine rows: 84 have no alcohol_pct, 70 no
  // description, 25 no appellation, 16 no varietal. Nobody retypes the Snake
  // River Valley appellation on every new vintage forever, so they don't.
  //
  // sku_base is the product SKU minus the vintage prefix: 23-papas-malbec ->
  // papas-malbec. upc and ttb_label_id live here because a COLA covers a brand
  // label, not a vintage.
  `CREATE TABLE IF NOT EXISTS product.product_lines (
     id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id     UUID NOT NULL,
     name           VARCHAR(200) NOT NULL,
     sku_base       VARCHAR(120) NOT NULL,
     upc            VARCHAR(32),
     ttb_label_id   VARCHAR(64),
     product_type   VARCHAR(40) NOT NULL DEFAULT 'Wine',
     varietal       VARCHAR(120),
     origin_project VARCHAR(120),
     wine_style     VARCHAR(40),
     appellation    VARCHAR(120),
     region         VARCHAR(120),
     country        VARCHAR(60),
     description    TEXT,
     teaser         TEXT,
     winemaker_notes TEXT,
     food_pairings  TEXT[],
     images         JSONB NOT NULL DEFAULT '[]'::jsonb,
     seo_title      VARCHAR(200),
     seo_description TEXT,
     tags           TEXT[],
     club_eligible  BOOLEAN NOT NULL DEFAULT true,
     is_archived    BOOLEAN NOT NULL DEFAULT false,
     display_order  INTEGER NOT NULL DEFAULT 0,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by     UUID,
     updated_by     UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS product_lines_company_sku_base_key
     ON product.product_lines (company_id, lower(sku_base))`,
  // UPC and TTB label are required for wine only — merchandise and reservations
  // share this table and have neither. A partial constraint, not NOT NULL.
  `ALTER TABLE product.product_lines
     DROP CONSTRAINT IF EXISTS product_lines_wine_requires_identifiers`,
  `ALTER TABLE product.product_lines
     ADD CONSTRAINT product_lines_wine_requires_identifiers
     CHECK (product_type <> 'Wine' OR (upc IS NOT NULL AND ttb_label_id IS NOT NULL))
     NOT VALID`,
  `ALTER TABLE product.products
     ADD COLUMN IF NOT EXISTS product_line_id UUID REFERENCES product.product_lines(id)`,
  `CREATE INDEX IF NOT EXISTS products_product_line_id_idx
     ON product.products (product_line_id)`,

  // ---------------------------------------------------------------------------
  // Price levels: who is buying, as distinct from what they are buying.
  //
  // A variant is a physical sellable unit (750ml bottle, glass pour). Wholesale
  // is not a different unit — it is the same bottle at a different price to a
  // different kind of buyer. Modelling it as a level rather than as fixed
  // "restaurant" / "store" columns means adding a distributor or an export
  // account is a row, not a migration.
  //
  // The -w SKU Square carries is a channel artifact: Square needs a separate
  // variation to hold a second price, so the wholesale SKU is recorded on the
  // channel mapping, not here.
  `CREATE TABLE IF NOT EXISTS product.price_levels (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL,
     code          VARCHAR(40) NOT NULL,
     name          VARCHAR(120) NOT NULL,
     -- how the default price is derived from list: percent off, or a target margin
     rule_kind     VARCHAR(20) NOT NULL DEFAULT 'discount_pct'
                     CHECK (rule_kind IN ('discount_pct','margin_pct','fixed')),
     rule_value    NUMERIC(6,3),
     sku_suffix    VARCHAR(12),
     display_order INTEGER NOT NULL DEFAULT 0,
     is_active     BOOLEAN NOT NULL DEFAULT true,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS price_levels_company_code_key
     ON product.price_levels (company_id, lower(code))`,
  // Seed the levels we actually use today. Wholesale defaults to 50% off list —
  // the industry convention, and the number that lets a restaurant reach a
  // normal 2.5-3x list price. Current wholesale prices sit at 68-97% of retail,
  // which is why they do not clear.
  `INSERT INTO product.price_levels (company_id, code, name, rule_kind, rule_value, sku_suffix, display_order)
     SELECT DISTINCT p.company_id, v.code, v.name, v.rule_kind, v.rule_value, v.sku_suffix, v.display_order
       FROM product.products p
       CROSS JOIN (VALUES
         ('retail',    'Retail',              'discount_pct',  0.0,  NULL, 0),
         ('club',      'Club',                'discount_pct', 15.0,  NULL, 1),
         ('wholesale', 'Wholesale',           'discount_pct', 50.0,  '-w', 2)
       ) AS v(code, name, rule_kind, rule_value, sku_suffix, display_order)
      WHERE NOT EXISTS (
        SELECT 1 FROM product.price_levels pl
         WHERE pl.company_id = p.company_id AND lower(pl.code) = v.code)`,

  // Per-variant price per level. Absent row means "derive from the level rule";
  // a present row is a deliberate override, which is why is_override exists —
  // a bulk "set wholesale to 50%" must not silently overwrite a negotiated price.
  `CREATE TABLE IF NOT EXISTS product.variant_prices (
     id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     variant_id     UUID NOT NULL REFERENCES product.product_variants(id) ON DELETE CASCADE,
     price_level_id UUID NOT NULL REFERENCES product.price_levels(id) ON DELETE CASCADE,
     price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),
     is_override    BOOLEAN NOT NULL DEFAULT false,
     note           TEXT,
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_by     UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS variant_prices_variant_level_key
     ON product.variant_prices (variant_id, price_level_id)`,

  // ---------------------------------------------------------------------------
  // Glass pours as variants of the wine, not separate products.
  //
  // Square models a pour as its own item ("23 Glass Gypsy Soul"), disconnected
  // from the bottle. Here it is a variant, so the pour follows the wine.
  // Default is NOT available: opening a bottle to pour by the glass is a
  // decision, not a default, and not every wine is poured.
  `ALTER TABLE product.product_variants
     ADD COLUMN IF NOT EXISTS is_glass BOOLEAN NOT NULL DEFAULT false`,
  `CREATE INDEX IF NOT EXISTS product_variants_is_glass_idx
     ON product.product_variants (is_glass) WHERE is_glass`,

  // ---------------------------------------------------------------------------
  // Tasting flight membership, effective-dated.
  //
  // A boolean cannot answer "how did it sell while it was on the flight" — the
  // moment the lineup changes the past is gone. Gypsy Soul came off the flight
  // on 2026-08-01; with a flag we could no longer say it was ever on it, which
  // is exactly the comparison this is for.
  `CREATE TABLE IF NOT EXISTS product.product_tasting_periods (
     id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     product_id UUID NOT NULL REFERENCES product.products(id) ON DELETE CASCADE,
     started_on DATE NOT NULL,
     ended_on   DATE,
     note       TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by UUID,
     CHECK (ended_on IS NULL OR ended_on >= started_on)
   )`,
  `CREATE INDEX IF NOT EXISTS product_tasting_periods_current_idx
     ON product.product_tasting_periods (product_id) WHERE ended_on IS NULL`,

  // ---------------------------------------------------------------------------
  // Channel publication + push state.
  //
  // Without this, "TeamHub is master and pushes everywhere" means every new wine
  // appears in Square the moment it is created — which is wrong: the 24 Pinot is
  // a club release before it is a tasting-room product. One row per variant per
  // channel per price level, holding that channel's own id so updates can find
  // what they wrote.
  `CREATE TABLE IF NOT EXISTS product.product_channels (
     id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     variant_id     UUID NOT NULL REFERENCES product.product_variants(id) ON DELETE CASCADE,
     channel        VARCHAR(20) NOT NULL CHECK (channel IN ('commerce7','square','vinoshipper')),
     price_level_id UUID REFERENCES product.price_levels(id),
     is_published   BOOLEAN NOT NULL DEFAULT false,
     publish_at     TIMESTAMPTZ,
     external_id    VARCHAR(120),
     external_sku   VARCHAR(120),
     last_pushed_at TIMESTAMPTZ,
     last_push_error TEXT,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS product_channels_variant_channel_level_key
     ON product.product_channels (variant_id, channel, COALESCE(price_level_id, '00000000-0000-0000-0000-000000000000'::uuid))`,
  `CREATE INDEX IF NOT EXISTS product_channels_external_idx
     ON product.product_channels (channel, external_id)`,

  // ---------------------------------------------------------------------------
  // Commerce7 metaData fields we were not storing.
  //
  // The product form loaded these as empty strings because they lived only in
  // C7, then sent them back as null on save — which tells C7 to clear them.
  // Papa's label story alone is ~1,500 words. The tags 422 happened to fail
  // every push before it landed, so the wipe never fired; fixing that removed
  // the accidental protection. Storing them locally is what makes the form able
  // to round-trip them honestly.
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS label_story     TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS tasting_notes   TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS pairing_notes   TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS testimonials    TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS release_date    TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS origin_vineyard TEXT`,
  `ALTER TABLE product.c7_products ADD COLUMN IF NOT EXISTS cases_produced  INTEGER`,

  // ---------------------------------------------------------------------------
  // Long-form copy belongs to the wine, not the vintage.
  //
  // The label story, description, tasting notes and SEO description describe the
  // wine itself — they are rewritten when the label or the blend changes, not
  // every year. description and seo_description were already on the line; these
  // two were still sitting per-vintage on c7_products.
  //
  // Awards belong here too. They read like a vintage fact, but in practice they
  // are kept as one accumulated list per wine — Papa's is a single block running
  // from a 2020 Double Gold through a 2023 SF Chronicle Silver. Splitting that
  // per vintage would mean retyping the whole history every year.
  //
  // What stays on the vintage: release_date, cases_produced, and residual_sugar —
  // those genuinely differ year to year.
  `ALTER TABLE product.product_lines ADD COLUMN IF NOT EXISTS label_story   TEXT`,
  `ALTER TABLE product.product_lines ADD COLUMN IF NOT EXISTS tasting_notes TEXT`,
  `ALTER TABLE product.product_lines ADD COLUMN IF NOT EXISTS awards        TEXT`,
  // Seed each line from its newest vintage that actually has content, so the
  // copy moves up rather than being retyped. Only fills blanks.
  `UPDATE product.product_lines l SET
     label_story   = COALESCE(l.label_story,   src.label_story),
     tasting_notes = COALESCE(l.tasting_notes, src.tasting_notes),
     awards        = COALESCE(l.awards,        src.awards),
     description   = COALESCE(l.description,   src.description),
     teaser        = COALESCE(l.teaser,        src.teaser),
     winemaker_notes = COALESCE(l.winemaker_notes, src.winemaker_notes),
     seo_title       = COALESCE(l.seo_title,       src.seo_title),
     seo_description = COALESCE(l.seo_description, src.seo_description)
   FROM (
     SELECT DISTINCT ON (p.product_line_id)
            p.product_line_id,
            c.label_story, c.tasting_notes, p.description, c.teaser,
            c.winemaker_notes, c.seo_title, c.seo_description,
            -- awards is jsonb holding an HTML string; #>>'{}' unwraps it to text
            NULLIF(c.awards #>> '{}', '[]') AS awards
       FROM product.products p
       JOIN product.c7_products c ON c.product_id = p.id
      WHERE p.product_line_id IS NOT NULL
      ORDER BY p.product_line_id,
               (c.label_story IS NOT NULL) DESC,
               p.vintage DESC NULLS LAST
   ) src
   WHERE src.product_line_id = l.id`,

  // ---------------------------------------------------------------------------
  // Vintly projects → product lines.
  //
  // Vintly and TeamHub are two front-ends over one database, so this is a
  // foreign key rather than a sync. A project is a lot of wine being made; a
  // product line is the label it will be bottled under.
  //
  // Deliberately NULLABLE. A project's barrels can all end up blended into
  // another project, so most lots never become a label of their own. The link
  // only has to exist at bottling — enforced there, not here, because a NOT NULL
  // column would block creating a project before anyone knows where it lands.
  `ALTER TABLE vintly.projects
     ADD COLUMN IF NOT EXISTS product_line_id UUID REFERENCES product.product_lines(id)`,
  `CREATE INDEX IF NOT EXISTS projects_product_line_id_idx
     ON vintly.projects (product_line_id)`,

  // The bottled-case figure carried from the project onto the product it
  // creates. Vintly calls it starting_case_qty on the project; this is the same
  // number, recorded against the vintage it produced.
  `ALTER TABLE product.products
     ADD COLUMN IF NOT EXISTS starting_case_count INTEGER
       CHECK (starting_case_count IS NULL OR starting_case_count >= 0)`,
  // Which project bottled this vintage — the other half of the link, so the
  // product can be traced back to the lot.
  `ALTER TABLE product.products
     ADD COLUMN IF NOT EXISTS vintly_project_id UUID`,
  `CREATE INDEX IF NOT EXISTS products_vintly_project_id_idx
     ON product.products (vintly_project_id)`,

  // ---------------------------------------------------------------------------
  // Let a wine line exist before its compliance numbers are known.
  //
  // Requiring UPC and TTB label id at insert sounds right and works badly: the
  // structure can't be built until someone has every label in hand, and the
  // pressure is to type a placeholder to get past it — which is worse than a
  // blank, because a blank is obviously missing and "PENDING-VERIFY" looks like
  // data. The line list already flags any wine line missing either, so the gap
  // stays visible without stopping work.
  `ALTER TABLE product.product_lines
     DROP CONSTRAINT IF EXISTS product_lines_wine_requires_identifiers`,

  // ---------------------------------------------------------------------------
  // Active vs available for sale.
  //
  // These were one flag and shouldn't be. A wine that has been bottled but is
  // not yet on sale — a club release before it reaches the tasting room, or a
  // vintage still resting — is physically on the rack and must be counted. Under
  // one flag the choice was: mark it for sale so it can be counted, or leave it
  // uncountable. Bottling creates products unavailable, so every newly bottled
  // wine was invisible to inventory.
  //
  //   is_active     — exists physically; appears on the count sheet
  //   is_available  — can be sold; requires is_active
  `ALTER TABLE product.products
     ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
  // Seed from current behaviour rather than switching everything on: active
  // starts as exactly what is_available already said, so the count sheet does
  // not suddenly grow from 17 wines to 85. Anything that should be counted but
  // not sold gets switched on deliberately.
  `UPDATE product.products SET is_active = (is_available AND NOT is_archived)`,
  `ALTER TABLE product.products
     DROP CONSTRAINT IF EXISTS products_available_requires_active`,
  `ALTER TABLE product.products
     ADD CONSTRAINT products_available_requires_active
     CHECK (is_active OR NOT is_available)`,
  `CREATE INDEX IF NOT EXISTS products_is_active_idx
     ON product.products (is_active) WHERE is_active`,

  // ---------------------------------------------------------------------------
  // Library becomes a SEPARATE count, not a slice of the regular one.
  //
  // Was: library_bottles <= total_bottles, library being part of the count.
  // Now: the two are disjoint piles. Regular stock can be zero while the library
  // holds eleven cases — which is the real situation for a wine that has sold
  // out but is still held back.
  //
  // Order matters. Subtract BEFORE dropping the constraint is impossible (the
  // subtraction is what makes rows legal under the old rule anyway), so drop
  // first, then subtract, or the existing 114 library bottles of 11 Sails would
  // be counted twice — once in total_bottles, once again in library_bottles.
  `ALTER TABLE product.product_inventory
     DROP CONSTRAINT IF EXISTS product_inventory_library_within_total`,
  `UPDATE product.product_inventory
      SET total_bottles = GREATEST(total_bottles - COALESCE(library_bottles, 0), 0)
    WHERE COALESCE(library_bottles, 0) > 0`,
  // Both piles still have to be non-negative; that part of the old rule stays.
  `ALTER TABLE product.product_inventory
     DROP CONSTRAINT IF EXISTS product_inventory_counts_non_negative`,
  `ALTER TABLE product.product_inventory
     ADD CONSTRAINT product_inventory_counts_non_negative
     CHECK (total_bottles >= 0 AND COALESCE(library_bottles, 0) >= 0)`,
  // Commerce7 has no delete webhook and its list endpoints simply stop returning
  // a trashed record, so an upsert-only sync leaves the row behind forever with
  // whatever status it last had. A deleted Voyager's Pass therefore kept
  // advertising itself as Available to every downstream app.
  `ALTER TABLE commerce7.club ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
  // Tasting-room menus. Which wines print, in what order, per menu.
  //
  // Membership is not stored: a wine is a candidate when it is available for
  // sale, so the menu cannot drift out of step with the product list. Only the
  // ordering and an explicit opt-out live here, because Creek and the Winery
  // pour different things and the print order is a layout decision rather than
  // a property of the wine.
  `CREATE TABLE IF NOT EXISTS menu_wines (
     id          SERIAL PRIMARY KEY,
     company_id  UUID NOT NULL,
     menu_key    VARCHAR(20) NOT NULL,
     product_id  UUID NOT NULL,
     section     VARCHAR(10) NOT NULL,
     sort_order  INTEGER NOT NULL DEFAULT 0,
     excluded    BOOLEAN NOT NULL DEFAULT false,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (company_id, menu_key, product_id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_menu_wines_lookup
     ON menu_wines(company_id, menu_key, section, sort_order)`,
  // Square has TWO ways of retiring a catalog item and the sync only captured
  // one. is_deleted was stored; is_archived was fetched and thrown away, so an
  // archived item — still in the catalog, no longer sellable — was
  // indistinguishable from a live one in every local query. Of 33 wine-glass
  // items that were not deleted, 13 turned out to be archived.
  `ALTER TABLE team_square.catalog_item
     ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false`,
  `CREATE INDEX IF NOT EXISTS idx_sq_catalog_item_live
     ON team_square.catalog_item(reporting_category_id)
     WHERE is_deleted = false AND is_archived = false`,
  // Campaigns are stored as a list of blocks, not as HTML. That is the whole
  // point of the block system: the same sections can be re-rendered when the
  // brand changes, and a campaign can be edited without anyone touching markup.
  // Sent campaigns freeze their resolved content into `sent_html` so an edit to
  // a wine or an event later cannot rewrite what was actually mailed.
  `CREATE TABLE IF NOT EXISTS email_campaigns (
     id           SERIAL PRIMARY KEY,
     company_id   UUID NOT NULL,
     name         VARCHAR(200) NOT NULL,
     subject      VARCHAR(300) NOT NULL DEFAULT '',
     preheader    VARCHAR(300) NOT NULL DEFAULT '',
     kind         VARCHAR(40)  NOT NULL DEFAULT 'general',
     sections     JSONB        NOT NULL DEFAULT '[]',
     status       VARCHAR(20)  NOT NULL DEFAULT 'draft',
     listmonk_id  INTEGER,
     sent_html    TEXT,
     sent_at      TIMESTAMPTZ,
     created_by   UUID,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_email_campaigns_company
     ON email_campaigns(company_id, updated_at DESC)`,
  // Commerce7 carries two independent statuses — adminStatus (sellable by staff
  // in the POS and admin) and webStatus (listed on the public site) — but
  // TeamHub only had one availability flag and pushed it to both. There was no
  // way to express a wine that the tasting room can still ring up while it is
  // off the website: club-only releases, allocations, anything sold down to the
  // last few cases.
  //
  // Product-level, not per-variant, because Commerce7's variant object has no
  // status of its own — a product's status governs every variant beneath it.
  //
  // Defaults true so every existing wine keeps the behaviour it has now
  // (web status following availability) until someone deliberately turns it off.
  `ALTER TABLE product.products
     ADD COLUMN IF NOT EXISTS is_web_available BOOLEAN NOT NULL DEFAULT true`,
  // Seed the flag from what Commerce7 actually says, not from the DEFAULT.
  // Six products were already adminStatus Available / webStatus Not Available
  // -- the exact state this column exists to express -- so defaulting every
  // row to true would have quietly re-listed them on the storefront the next
  // time anyone saved them. The column's default only governs new rows.
  `UPDATE product.products p
      SET is_web_available = false
     FROM product.c7_products c7
     JOIN commerce7.product cp ON cp.id = c7.c7_product_id
    WHERE c7.product_id = p.id
      AND cp.web_status IS DISTINCT FROM 'Available'`,
  // A wine occupies TWO items in Square -- the bottle and the 5oz pour are
  // separate items there, not variations of one another, because that is how
  // the tasting room rings them up. product.square_items is keyed by
  // product_id and so can only hold one of them, which meant pushing the glass
  // would overwrite the bottle's id. Each variant needs to know its own item.
  `ALTER TABLE product.square_variation_data
     ADD COLUMN IF NOT EXISTS square_item_id VARCHAR(64)`,
  `CREATE INDEX IF NOT EXISTS idx_sq_variation_item
     ON product.square_variation_data(square_item_id)`,
  // Square records both who opened a ticket and who took the payment, and they
  // are regularly different people: a ticket opened at 5:32pm and closed at
  // 7:00pm crosses a shift change, and the closer may simply be whoever was at
  // the terminal. Only the payment side was ever synced, so every report
  // credited the closer. The opener is who greeted the guest and had the
  // chance to ask for a phone number, which is what the capture report needs.
  `ALTER TABLE team_square."order"
     ADD COLUMN IF NOT EXISTS created_by_team_member_id VARCHAR(64)`,
  `CREATE INDEX IF NOT EXISTS idx_sq_order_opener
     ON team_square."order"(created_by_team_member_id)`,
  // Event distribution: announce one event to every channel and track, per
  // channel, what actually happened. See docs/EVENT_DISTRIBUTION.md.
  // The catalogue is seeded lazily from lib/eventDistribution.js rather than
  // here, so adding a channel later doesn't need a migration.
  `CREATE TABLE IF NOT EXISTS promo_channels (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    key        VARCHAR(40) NOT NULL,
    name       VARCHAR(80) NOT NULL,
    tier       VARCHAR(12) NOT NULL,
    enabled    BOOLEAN NOT NULL DEFAULT true,
    config     JSONB NOT NULL DEFAULT '{}'::jsonb,
    sort_order INT NOT NULL DEFAULT 100,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (company_id, key)
  )`,
  // payload_hash is what makes re-announcing safe: an unchanged event is a
  // no-op, and a changed one is distinguishable from a never-posted one. We
  // have already had five near-identical event rows and four fabricated
  // WordPress ids, so duplicate-on-retry is a real failure mode here.
  `CREATE TABLE IF NOT EXISTS event_channel_posts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    channel_key   VARCHAR(40) NOT NULL,
    status        VARCHAR(16) NOT NULL DEFAULT 'pending',
    external_id   TEXT,
    external_url  TEXT,
    payload_hash  TEXT,
    attempts      INT NOT NULL DEFAULT 0,
    last_error    TEXT,
    posted_at     TIMESTAMPTZ,
    posted_by     UUID REFERENCES users(id) ON DELETE SET NULL,
    promo_task_id UUID REFERENCES promo_tasks(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (event_id, channel_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ecp_event ON event_channel_posts(event_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ecp_status ON event_channel_posts(status)`,
  // Scheduling. Lead time is relative to the event, not an absolute date:
  // events are created months ahead at wildly varying notice, so "3 weeks
  // before" applies to every event automatically while a fixed date has to be
  // set by hand each time and silently does nothing for an event added next
  // week. Most channels share one lead time; app push wants to be a reminder
  // (days before, not months) and Google posts age out, so they differ.
  `ALTER TABLE promo_channels ADD COLUMN IF NOT EXISTS lead_days INT NOT NULL DEFAULT 21`,
  `ALTER TABLE event_channel_posts ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_ecp_due ON event_channel_posts(status, scheduled_at)`,
  // Per-event override for the batch; NULL means "use each channel's default".
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS announce_lead_days INT`,
  // The channel rows were seeded before lead_days existed, so ADD COLUMN's
  // DEFAULT 21 landed on all of them — including the two whose whole point is a
  // different lead time. ensureChannels deliberately never overwrites lead_days
  // (it's meant to be tunable), so the correction has to happen here.
  `UPDATE promo_channels SET lead_days = 2 WHERE key = 'app_push'        AND lead_days = 21`,
  `UPDATE promo_channels SET lead_days = 7 WHERE key = 'google_business' AND lead_days = 21`,
  // 1xx: track the "draft within a week" publish warning so it fires once per event
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS publish_warned_at TIMESTAMPTZ`,
  // 1xx: who to SMS when an event is a "warning condition" (draft within a week); + lead days
  `ALTER TABLE scheduling_settings
     ADD COLUMN IF NOT EXISTS event_warn_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
     ADD COLUMN IF NOT EXISTS event_warn_days INTEGER NOT NULL DEFAULT 7`,
  // 1xx: allow blank date on a duplicated event (start_at was NOT NULL)
  `ALTER TABLE events ALTER COLUMN start_at DROP NOT NULL`,
  // 1xx: Facebook event cover (1920×1005); also used as the link-share (OG) image
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS fb_image_url TEXT`,
  // 1xx: event task due date + daily reminder (to the assignee until done) + subtasks
  `ALTER TABLE event_tasks
     ADD COLUMN IF NOT EXISTS due_date DATE,
     ADD COLUMN IF NOT EXISTS reminder_date DATE,
     ADD COLUMN IF NOT EXISTS last_reminded_on DATE,
     ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES event_tasks(id) ON DELETE CASCADE`,
  // 1xx: per-user capability grants — step 1 of the permissions matrix.
  // Nothing reads this yet; the guards still run off users.role. See
  // docs/PERMISSIONS.md. users.role stays, as the name of the preset a person
  // was stamped from, so "Customized" can be derived by comparing the two.
  `CREATE TABLE IF NOT EXISTS user_capabilities (
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    capability VARCHAR(64) NOT NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, capability)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_capabilities_company ON user_capabilities(company_id)`,
  // 1xx: evidence for retiring the legacy-role fallback — step 2 of the
  // permissions matrix. Every time a request is allowed only because the old
  // role permitted it, the route is recorded here. A silent fallback is how
  // these become permanent; this one is queryable, and the exit test for
  // deleting it is that this table stays empty through a monthly cycle while
  // the grep count of legacy call sites is zero. Aggregated per
  // route+capability+user so it cannot balloon.
  `CREATE TABLE IF NOT EXISTS capability_fallback_hits (
    route      VARCHAR(200) NOT NULL,
    method     VARCHAR(10)  NOT NULL,
    capability VARCHAR(64)  NOT NULL,
    role       VARCHAR(32),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hits       INTEGER NOT NULL DEFAULT 1,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (route, method, capability, user_id)
  )`,
  // Food and drink items on the printed menus, so they stop being markup.
  //
  // Deliberately no styling here. Margins, rules and typefaces stay in the
  // template: the moment a spacing value becomes a column, the database is
  // storing layout and every renderer has to honour it. Position-dependent
  // spacing is derived at render — the tight gap under a section header
  // belongs to the first slot, not to whichever item is sitting in it, which
  // is exactly the bug that appears when a featured item is swapped out.
  //
  // Text is plain UTF-8 — jalapeños, sautéed, Gaston's — and escaped when
  // rendered. Storing HTML entities would make the same string unusable
  // anywhere but a web page, and unsearchable everywhere.
  `CREATE TABLE IF NOT EXISTS menu_items (
     id           SERIAL PRIMARY KEY,
     company_id   UUID NOT NULL,
     menu_key     VARCHAR(20) NOT NULL,
     section      VARCHAR(40) NOT NULL,
     name         TEXT NOT NULL,
     price_cents  INTEGER,
     description  TEXT,
     note         TEXT,
     serves       TEXT,
     featured     BOOLEAN NOT NULL DEFAULT false,
     active       BOOLEAN NOT NULL DEFAULT true,
     sort_order   INTEGER NOT NULL DEFAULT 0,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_by   UUID
   )`,
  `CREATE INDEX IF NOT EXISTS idx_menu_items_lookup
     ON menu_items(company_id, menu_key, sort_order)`,
  // Every change, with the row as it was and as it became. A menu edit that
  // reaches print needs to be answerable after the fact — especially once an
  // assistant can make them.
  `CREATE TABLE IF NOT EXISTS menu_item_changes (
     id           SERIAL PRIMARY KEY,
     company_id   UUID NOT NULL,
     menu_key     VARCHAR(20) NOT NULL,
     item_id      INTEGER,
     action       VARCHAR(20) NOT NULL,
     before_json  JSONB,
     after_json   JSONB,
     actor        VARCHAR(40) NOT NULL,
     actor_user   UUID,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_menu_item_changes_recent
     ON menu_item_changes(company_id, menu_key, created_at DESC)`,

  // The till is the authority on price. A menu row names its Square catalog
  // item by id rather than by name, because name matching demonstrably fails
  // both ways: ten Creek items sit in Square under a different wording
  // ("BLTA Sandwich"/"BLTA", "Margherita"/"Margherita Pizza"), while "Diablo"
  // matches "Pequeno Diablo pizza" as a mere substring and would have printed
  // the small pizza's price on the large one. Four names also appear twice on
  // the booklet -- brunch side and afternoon side -- so a name is not a key.
  //
  // price_cents stays as the last-known figure: it is what prints if Square is
  // unreachable at render time, and comparing the two is how drift surfaces.
  // A row with no link (the rotating tap, which carries no price by design)
  // simply keeps whatever price_cents holds, including none.
  `ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS square_item_id TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_menu_items_square
     ON menu_items(company_id, square_item_id) WHERE square_item_id IS NOT NULL`,

  // The SKU is the join Craig asked for, and it is the better key than the id:
  // it survives an item being rebuilt in Square, it is the same key Commerce7
  // matches on, and it is legible to a person reading either system. The id is
  // kept alongside as a resolved cache so a lookup does not need a scan.
  //
  // Historical SKUs are stored VERBATIM, never regenerated. Four Creek items
  // already carried one in the old style -- margarita_pizza,
  // fennel_thyme_and_sausage_pizza, 3_plate_chocolates, pequeno-diablo-pizza --
  // and rewriting those to house format is exactly the rename that orphaned 347
  // Commerce7 package items last September.
  `ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sku TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_menu_items_sku
     ON menu_items(company_id, sku) WHERE sku IS NOT NULL`,

  // Files a person hands to Kindred AI.
  //
  // Bytes live in Postgres rather than on disk because the app is redeployed
  // constantly and a container's filesystem does not survive that -- an
  // attachment that vanished mid-conversation would be worse than one that was
  // never accepted. Sizes are capped at the route, so this stays small.
  //
  // An attachment belongs to a SESSION, not to a single question. "What's the
  // total on that invoice?" and then "who was the vendor?" both have to work,
  // and the second question does not re-upload the file.
  `CREATE TABLE IF NOT EXISTS ai_attachments (
     id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id   uuid NOT NULL,
     session_id   uuid REFERENCES ai_sessions(id) ON DELETE CASCADE,
     user_id      uuid,
     filename     text NOT NULL,
     media_type   text NOT NULL,
     kind         text NOT NULL CHECK (kind IN ('image','document','text')),
     size_bytes   integer NOT NULL,
     bytes        bytea NOT NULL,
     created_at   timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS idx_ai_attachments_session
     ON ai_attachments(company_id, session_id, created_at)`,

  // ── Soft delete ────────────────────────────────────────────────────────────
  //
  // Nothing a person created is destroyed. A DELETE is converted, in the
  // database, into "mark it deleted" -- so it holds for every code path that
  // exists today and every one written later, including scripts and psql, not
  // just the routes someone remembered to change.
  //
  // A BEFORE DELETE trigger returning NULL suppresses the delete. It must
  // therefore do the UPDATE itself, and must not recurse.
  `CREATE OR REPLACE FUNCTION soft_delete() RETURNS trigger
     LANGUAGE plpgsql AS $fn$
   BEGIN
     EXECUTE format('UPDATE %I.%I SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL',
                    TG_TABLE_SCHEMA, TG_TABLE_NAME)
       USING OLD.id;
     RETURN NULL;   -- swallow the DELETE
   END $fn$`,

  // Applied to records a person creates and would miss. DELIBERATELY NOT
  // applied to:
  //   * password_reset_tokens and other credentials -- a "deleted" token that
  //     still exists is a live token the moment one query forgets the filter.
  //   * user_capabilities / user_locations and other permission joins -- taking
  //     an access away has to actually take it away. Same reasoning, worse
  //     consequence.
  //   * team_square.*, commerce7.*, kindred_web.* -- mirrors of somebody else's
  //     system, rebuilt by sync; they already carry their own is_deleted.
  //   * ai_attachments -- holds file bytes, and is cascade-cleaned with its
  //     session on purpose.
  `DO $do$
   DECLARE t text;
   BEGIN
     FOREACH t IN ARRAY ARRAY[
       'announcements','recipes','ingredients','receipts','locations','users',
       'task_templates','task_list_templates','promo_templates','promo_contacts',
       'email_campaigns','scheduled_reports','query_actions','categorization_rules',
       'harvester_sources','club_notification_groups','skynet_schedules',
       'gateway_approval_rules','card_account_mappings','square_ai_facts',
       'square_ai_lessons','ai_sessions','event_tasks','promo_tasks','promo_emails',
       'menu_items','musicians','rachio_schedules','food_waste_entry_items'
     ] LOOP
       IF to_regclass('teamtask_hub.' || t) IS NULL THEN CONTINUE; END IF;
       -- Needs an id column to address the row from the trigger.
       IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema='teamtask_hub' AND table_name=t AND column_name='id')
       THEN CONTINUE; END IF;
       EXECUTE format('ALTER TABLE teamtask_hub.%I ADD COLUMN IF NOT EXISTS deleted_at timestamptz', t);
       EXECUTE format('ALTER TABLE teamtask_hub.%I ADD COLUMN IF NOT EXISTS deleted_by uuid', t);
       EXECUTE format('DROP TRIGGER IF EXISTS trg_soft_delete ON teamtask_hub.%I', t);
       EXECUTE format('CREATE TRIGGER trg_soft_delete BEFORE DELETE ON teamtask_hub.%I
                       FOR EACH ROW EXECUTE FUNCTION soft_delete()', t);
     END LOOP;
   END $do$`,

  // A soft-deleted row still occupies its unique key, which would stop the same
  // email, name or order number being used again. These become partial.
  //
  // A unique index that BACKS A CONSTRAINT cannot be dropped as an index -- it
  // has to go as a constraint, which is what the first attempt at this missed.
  `DO $do$
   DECLARE r record; cols text; base text; pred text; newpred text;
   BEGIN
     FOR r IN
       SELECT c.relname AS tbl, i.relname AS idx,
              pg_get_indexdef(x.indexrelid) AS def,
              con.conname AS constraint_name
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_constraint con ON con.conindid = x.indexrelid AND con.contype IN ('u','p')
        WHERE n.nspname = 'teamtask_hub' AND x.indisunique AND NOT x.indisprimary
          AND pg_get_indexdef(x.indexrelid) NOT LIKE '%deleted_at%'
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema='teamtask_hub' AND table_name=c.relname
                         AND column_name='deleted_at')
     LOOP
       -- Some of these are ALREADY partial (receipts.qbo_purchase_id,
       -- recipes.square_sku). Their predicate has to be kept and ANDed, not
       -- swallowed into the column list.
       IF r.def LIKE '% WHERE %' THEN
         base := substring(r.def from '^(.*) WHERE ');
         pred := substring(r.def from ' WHERE (.*)$');
       ELSE
         base := r.def;
         pred := NULL;
       END IF;
       cols := substring(base from 'btree \\((.*)\\)$');
       IF cols IS NULL THEN CONTINUE; END IF;
       newpred := CASE WHEN pred IS NULL THEN 'deleted_at IS NULL'
                       ELSE '(' || pred || ') AND deleted_at IS NULL' END;
       IF r.constraint_name IS NOT NULL THEN
         EXECUTE format('ALTER TABLE teamtask_hub.%I DROP CONSTRAINT %I', r.tbl, r.constraint_name);
       ELSE
         EXECUTE format('DROP INDEX IF EXISTS teamtask_hub.%I', r.idx);
       END IF;
       EXECUTE format('CREATE UNIQUE INDEX %I ON teamtask_hub.%I (%s) WHERE %s',
                      r.idx, r.tbl, cols, newpred);
     END LOOP;
   END $do$`,

  // ── events: soft delete AND hidden from every existing read ───────────────
  //
  // The other 29 tables get the trigger, which guarantees nothing is
  // destroyed. events additionally has ~20 places that read it across routes,
  // lib and scripts, and adding "AND deleted_at IS NULL" to each is a filter
  // someone will forget the first time they write a new query.
  //
  // So the table is renamed and `events` becomes a view over the live rows.
  // Every existing SELECT and JOIN is correct with no edit, and so is every
  // one written later. INSERT and UPDATE still work -- the view is a simple
  // single-table projection, so Postgres makes it auto-updatable -- and an
  // INSTEAD OF DELETE trigger turns a delete into a mark.
  //
  // Safe here specifically because nothing does INSERT ... ON CONFLICT against
  // events; ON CONFLICT is not supported on a view, so a table that used it
  // could not take this treatment.
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS deleted_at timestamptz`,
  `ALTER TABLE events ADD COLUMN IF NOT EXISTS deleted_by uuid`,
  `DO $do$
   BEGIN
     IF to_regclass('teamtask_hub.events_all') IS NULL THEN
       ALTER TABLE teamtask_hub.events RENAME TO events_all;
       CREATE VIEW teamtask_hub.events AS
         SELECT * FROM teamtask_hub.events_all WHERE deleted_at IS NULL;
     END IF;
   END $do$`,
  `CREATE OR REPLACE FUNCTION events_soft_delete() RETURNS trigger
     LANGUAGE plpgsql AS $fn$
   BEGIN
     UPDATE teamtask_hub.events_all SET deleted_at = now() WHERE id = OLD.id;
     RETURN OLD;
   END $fn$`,
  `DROP TRIGGER IF EXISTS trg_events_soft_delete ON teamtask_hub.events`,
  `CREATE TRIGGER trg_events_soft_delete INSTEAD OF DELETE ON teamtask_hub.events
     FOR EACH ROW EXECUTE FUNCTION events_soft_delete()`,
  `CREATE INDEX IF NOT EXISTS idx_events_all_live
     ON events_all(company_id, start_at) WHERE deleted_at IS NULL`,
  // Google Business Profile (GBP) integration credentials on company_integrations.
  // Mirrors the qbo_* OAuth columns: an offline refresh_token is the durable
  // credential; the access_token is short-lived and refreshed on demand. These
  // are company-level (the connected Google account + its Business account).
  // The per-venue push target lives on kindred_web.venue_details.gbp_location,
  // which already exists for the hours push and is keyed by location_id.
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS gbp_refresh_token    TEXT,
     ADD COLUMN IF NOT EXISTS gbp_access_token     TEXT,
     ADD COLUMN IF NOT EXISTS gbp_token_expires_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS gbp_pending_state    VARCHAR(200),
     ADD COLUMN IF NOT EXISTS gbp_connected_email  TEXT,
     ADD COLUMN IF NOT EXISTS gbp_account_name     TEXT`,
  // One row per (event, Google location) push. Lets us show "posted" state on an
  // event, avoid double-posting, and delete/refresh the local post later by name.
  `CREATE TABLE IF NOT EXISTS gbp_event_posts (
     id                BIGSERIAL PRIMARY KEY,
     company_id        UUID NOT NULL,
     event_id          UUID NOT NULL,
     location_resource TEXT NOT NULL,
     local_post_name   TEXT,
     state             VARCHAR(20) NOT NULL DEFAULT 'pending',
     search_url        TEXT,
     error             TEXT,
     created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by        UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_gbp_event_posts_unique
     ON gbp_event_posts(company_id, event_id, location_resource)`,
  // The google_business distribution channel now posts via the real API, so turn
  // it on for existing companies (it was seeded disabled while stage 1 had no
  // external calls). Harmless when Google isn't connected yet — announce() falls
  // back to the human-task path until the profile is connected and mapped.
  `UPDATE promo_channels SET enabled = true, updated_at = NOW() WHERE key = 'google_business'`,
  // Turn Eventbrite on for existing companies. ensureChannels updates a channel's
  // tier on conflict but never its enabled flag, so an already-seeded (disabled)
  // eventbrite row needs this to switch on and move to the assisted tier.
  `UPDATE promo_channels SET enabled = true, tier = 'assisted', updated_at = NOW() WHERE key = 'eventbrite'`,
  // Eventbrite integration credentials on company_integrations. Eventbrite OAuth
  // access tokens do not expire and there is no refresh token, so a single stored
  // token is the whole credential. eventbrite_org_id is the organization events
  // are created under (resolved from the connected account at connect time).
  `ALTER TABLE company_integrations
     ADD COLUMN IF NOT EXISTS eventbrite_token          TEXT,
     ADD COLUMN IF NOT EXISTS eventbrite_pending_state  VARCHAR(200),
     ADD COLUMN IF NOT EXISTS eventbrite_connected_name TEXT,
     ADD COLUMN IF NOT EXISTS eventbrite_org_id         TEXT`,
  // One row per (event) push to Eventbrite. Lets us show state, avoid creating a
  // second event on re-announce, and keep the public/edit URL.
  `CREATE TABLE IF NOT EXISTS eventbrite_event_posts (
     id                  BIGSERIAL PRIMARY KEY,
     company_id          UUID NOT NULL,
     event_id            UUID NOT NULL,
     eventbrite_event_id TEXT,
     url                 TEXT,
     state               VARCHAR(20) NOT NULL DEFAULT 'pending',
     error               TEXT,
     created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by          UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_eventbrite_event_posts_unique
     ON eventbrite_event_posts(company_id, event_id)`,
  // Eventbrite channel gets a real API now — put it back on the 'auto' tier so
  // announce() posts it for real (falling back to a person only when unconnected).
  `UPDATE promo_channels SET tier = 'auto', updated_at = NOW() WHERE key = 'eventbrite'`,
  // Retired distribution channels — removed from the catalogue, so also drop the
  // seeded rows or they'd linger in each event's Distribution panel.
  `DELETE FROM promo_channels WHERE key IN ('bandsintown', 'city_caldwell', 'caldwell_chamber')`,
  // Per-event channel on/off override. A row overrides the company-level default
  // (promo_channels.enabled) for one event, so an event can skip specific
  // channels. No row = use the company default.
  `CREATE TABLE IF NOT EXISTS event_channel_prefs (
     company_id  UUID NOT NULL,
     event_id    UUID NOT NULL,
     channel_key VARCHAR(40) NOT NULL,
     enabled     BOOLEAN NOT NULL,
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_by  UUID,
     PRIMARY KEY (event_id, channel_key)
   )`,
  // App push is wired to the real member push now — turn it on (ensureChannels
  // never flips enabled on an existing row).
  `UPDATE promo_channels SET enabled = true, updated_at = NOW() WHERE key = 'app_push'`,
  // Append-only audit log for events. One row per change — create, edit, publish,
  // announce, task add/delete, event delete/restore, duplicate. event_title is a
  // snapshot so a removed event's history still reads; meta carries {field,from,to}
  // or {channels:[...]}. Never updated or deleted (deletions are just more rows).
  `CREATE TABLE IF NOT EXISTS event_activity (
     id          BIGSERIAL PRIMARY KEY,
     company_id  UUID NOT NULL,
     event_id    UUID,
     event_title TEXT,
     actor_id    UUID,
     actor_name  TEXT,
     action      VARCHAR(60) NOT NULL,
     detail      TEXT,
     meta        JSONB,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_event_activity_company ON event_activity(company_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_event_activity_event ON event_activity(event_id, created_at DESC)`,
  // Soft-delete for checklist tasks — deleting a task moves it to Trash rather
  // than destroying it (mirrors events). Listings filter deleted_at IS NULL.
  `ALTER TABLE event_tasks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
  `ALTER TABLE event_tasks ADD COLUMN IF NOT EXISTS deleted_by UUID`,
  // ── Approval workflow ──────────────────────────────────────────────────────
  // Events move draft → review → approved → published. `status` (draft|published)
  // stays the live/not-live flag the website + distribution read; `stage` drives
  // the review pipeline. Columns live on events_all (the base table); the events
  // view is recreated to expose them.
  `ALTER TABLE events_all
     ADD COLUMN IF NOT EXISTS stage                VARCHAR(20),
     ADD COLUMN IF NOT EXISTS submitted_at         TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS submitted_by         UUID,
     ADD COLUMN IF NOT EXISTS review_notes         TEXT,
     ADD COLUMN IF NOT EXISTS review_by            UUID,
     ADD COLUMN IF NOT EXISTS review_at            TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS review_notified_at   TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS approved_notified_at TIMESTAMPTZ`,
  `UPDATE events_all SET stage = CASE WHEN status = 'published' THEN 'published' ELSE 'draft' END WHERE stage IS NULL`,
  // Re-expose events_all through the view so routes can read/write e.stage.
  // CREATE OR REPLACE keeps the INSTEAD OF DELETE trigger intact.
  `CREATE OR REPLACE VIEW events AS SELECT * FROM events_all WHERE deleted_at IS NULL`,
  // Per-company approval config (lives with the other event/scheduling settings).
  `ALTER TABLE scheduling_settings
     ADD COLUMN IF NOT EXISTS event_approval_required BOOLEAN NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS event_approver_id       UUID`,
  // Cached promotion scores per event. Reach + Timing are cheap formulas computed
  // fresh on read; Image + Message are AI-judged and cached here (they cost a call
  // and rarely change), refreshed on demand. Composite is the weighted blend.
  `CREATE TABLE IF NOT EXISTS event_promo_scores (
     event_id      UUID PRIMARY KEY,
     company_id    UUID NOT NULL,
     reach         INT,
     timing        INT,
     image         INT,
     message       INT,
     composite     INT,
     coverage_flag VARCHAR(8),
     image_note    TEXT,
     message_note  TEXT,
     scored_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // Per-channel push mode: on_publish (fire when the event goes live), scheduled
  // (fire N days before, on its own timing), or manual (only when a person
  // triggers it). "Announce now" fires the manual ones; publish fires the rest.
  // NOTE: appended at the very end — the MIGRATIONS array is append-only; an
  // insert mid-array renumbers applied versions and silently skips new entries.
  `ALTER TABLE promo_channels ADD COLUMN IF NOT EXISTS push_mode VARCHAR(20)`,
  `UPDATE promo_channels SET push_mode = CASE
      WHEN key IN ('website','eventbrite')        THEN 'on_publish'
      WHEN key IN ('app_push','google_business')  THEN 'scheduled'
      ELSE 'manual' END
    WHERE push_mode IS NULL`,
  // Perceptual hash of the scored hero image, so the promo scorer can spot a
  // recurring series reusing the same artwork week after week and dock the
  // Image dimension for it. (Append-only — add at the very end.)
  `ALTER TABLE event_promo_scores ADD COLUMN IF NOT EXISTS image_hash TEXT`,
  // The key Vapi presents when the phone agent calls us, plus an audit line per
  // request. One key per company, stored readable because the Vapi Settings tab
  // shows it in full and rotation is a button. (Append-only — add at the very end.)
  `CREATE TABLE IF NOT EXISTS vapi_settings (
     company_id  UUID PRIMARY KEY,
     api_key     TEXT NOT NULL,
     rotated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     rotated_by  UUID,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS vapi_call_log (
     id         BIGSERIAL PRIMARY KEY,
     company_id UUID NOT NULL,
     endpoint   TEXT NOT NULL,
     ok         BOOLEAN NOT NULL,
     detail     TEXT,
     ip         TEXT,
     at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS vapi_call_log_company_at_idx
     ON vapi_call_log (company_id, at DESC)`,
  // Topic routing for the phone agent: what a caller wants -> who hears about it.
  // allow_transfer is a hard NO, not a preference — some topics should never put a
  // caller through however open we are. Reachability is decided at call time from
  // the venue's hours, so out of hours everything degrades to a message on its own.
  // (Append-only — add at the very end.)
  `CREATE TABLE IF NOT EXISTS vapi_topics (
     id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id      UUID NOT NULL,
     slug            VARCHAR(40)  NOT NULL,
     label           VARCHAR(80)  NOT NULL,
     aliases         TEXT[]       NOT NULL DEFAULT '{}',
     route_type      VARCHAR(16)  NOT NULL DEFAULT 'role',
     user_id         UUID,
     role            VARCHAR(32),
     allow_transfer  BOOLEAN      NOT NULL DEFAULT false,
     fallback_role   VARCHAR(32)  NOT NULL DEFAULT 'manager',
     is_default      BOOLEAN      NOT NULL DEFAULT false,
     active          BOOLEAN      NOT NULL DEFAULT true,
     sort            INT          NOT NULL DEFAULT 0,
     created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
     updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
     updated_by      UUID
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS vapi_topics_company_slug_idx
     ON vapi_topics (company_id, slug)`,
  // Exactly one catch-all per company: a caller whose reason matches nothing must
  // still reach somebody rather than falling into a hole.
  `CREATE UNIQUE INDEX IF NOT EXISTS vapi_topics_one_default_idx
     ON vapi_topics (company_id) WHERE is_default`,
  // What the agent actually did, per call. Separate from vapi_call_log because
  // "who was told, and did they get a text" is the question you ask when a guest
  // says nobody ever rang them back.
  `CREATE TABLE IF NOT EXISTS vapi_messages (
     id             BIGSERIAL PRIMARY KEY,
     company_id     UUID NOT NULL,
     topic_slug     VARCHAR(40),
     raw_topic      TEXT,
     caller_name    TEXT,
     caller_phone   TEXT,
     question       TEXT,
     action         VARCHAR(16) NOT NULL,
     recipients     TEXT,
     delivered      BOOLEAN NOT NULL DEFAULT false,
     detail         TEXT,
     at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS vapi_messages_company_at_idx
     ON vapi_messages (company_id, at DESC)`,
  // Seed the buckets. Routed to managers by default so the feature is never a
  // black hole before anyone opens the settings page; transfer stays off until
  // someone deliberately turns it on.
  `INSERT INTO vapi_topics (company_id, slug, label, aliases, route_type, role, allow_transfer, is_default, sort)
     SELECT c.id, v.slug, v.label, v.aliases, 'role', 'manager', v.allow_transfer, v.is_default, v.sort
       FROM companies c
       CROSS JOIN (VALUES
         ('wine_club',      'Wine Club',      ARRAY['club','membership','member','shipment','pickup','allocation'], false, false, 1),
         ('reservations',   'Reservations',   ARRAY['booking','table','reserve','tasting'],                          false, false, 2),
         ('private_events', 'Private Events', ARRAY['event','wedding','party','rental','venue','hire'],              false, false, 3),
         ('lost_property',  'Lost Property',  ARRAY['lost','left','wallet','phone','keys','forgot'],                 false, false, 4),
         ('manager',        'Speak to a Manager', ARRAY['manager','complaint','owner','speak to someone'],           true,  true,  5)
       ) AS v(slug, label, aliases, allow_transfer, is_default, sort)
     ON CONFLICT (company_id, slug) DO NOTHING`,
  // Wine lives in two buildings at the Winery site: the Winerage (storage, most of
  // the stock) and the winery itself. Counting them as one location made every
  // figure a site total, which is why a pallet moving between buildings was
  // indistinguishable from a miscount. web_slug stays NULL so the website and the
  // phone agent never see it — both select WHERE web_slug IS NOT NULL.
  // (Append-only — add at the very end.)
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_default_inventory BOOLEAN NOT NULL DEFAULT false`,
  `CREATE UNIQUE INDEX IF NOT EXISTS locations_one_default_inventory_idx
     ON locations (company_id) WHERE is_default_inventory AND deleted_at IS NULL`,
  `INSERT INTO locations (company_id, name, web_slug, allows_library, is_default_inventory)
     SELECT c.id, 'Winerage', NULL, true, false FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.company_id = c.id AND l.name = 'Winerage')`,
  // Claim the default in two statements, so the partial unique index can never see
  // two rows holding it at once.
  `UPDATE locations SET is_default_inventory = false WHERE is_default_inventory`,
  `UPDATE locations SET is_default_inventory = true WHERE name = 'Winerage' AND deleted_at IS NULL`,
  // Moving wine between buildings is a MOVEMENT, not two counts. Recorded as two
  // counts it reads as wine vanishing here and appearing there — the same
  // signature as a miscount, and indistinguishable from one afterwards. That
  // ambiguity is what made 23 Legacy +34 and Cerceau +29 unexplainable.
  `CREATE TABLE IF NOT EXISTS product.inventory_transfers (
     id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id       UUID NOT NULL,
     product_id       UUID NOT NULL,
     from_location_id UUID NOT NULL,
     to_location_id   UUID NOT NULL,
     bottles          INT  NOT NULL CHECK (bottles > 0),
     is_library       BOOLEAN NOT NULL DEFAULT false,
     moved_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     moved_by         UUID,
     note             TEXT,
     CHECK (from_location_id <> to_location_id)
   )`,
  `CREATE INDEX IF NOT EXISTS inventory_transfers_company_moved_idx
     ON product.inventory_transfers (company_id, moved_at DESC)`,
  `CREATE INDEX IF NOT EXISTS inventory_transfers_product_idx
     ON product.inventory_transfers (product_id, moved_at DESC)`,
  // One locations table was serving three different questions — where do we store
  // wine, where do customers visit, where do people work — and every picker got
  // every answer. That is why adding a wine warehouse offered it as a venue for
  // events and a place to record food waste. Say what each location IS.
  // web_slug was already doing is_venue's job informally, which is why the website
  // and the phone agent stayed clean while food waste and events did not.
  // (Append-only — add at the very end.)
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_inventory_site BOOLEAN NOT NULL DEFAULT true`,
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_venue          BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_work_site      BOOLEAN NOT NULL DEFAULT false`,
  // Backfill from the only signal that already existed: a location with a web_slug
  // is a place customers go, and therefore also a place people work.
  `UPDATE locations SET is_venue = true, is_work_site = true
     WHERE web_slug IS NOT NULL AND is_venue = false`,
  // The library lives in the cellar, so the CELLAR is the location and library is
  // simply what is kept there. Modelling it as a "Library" location would have put
  // a stock category into a table that means physical place — the same conflation
  // the is_venue / is_work_site flags above exist to undo.
  //
  // This replaces three mechanisms doing one job: product_inventory.library_bottles,
  // locations.allows_library, and the Library toggle on the count card. A wine whose
  // stock was entirely library (23 Homestead: 0 regular, 126 library) appeared on the
  // count screen with nothing to count, which is what prompted it.
  // (Append-only — add at the very end.)
  `INSERT INTO locations (company_id, name, web_slug, allows_library, is_default_inventory,
                          is_inventory_site, is_venue, is_work_site)
     SELECT c.id, 'Cellar', NULL, false, false, true, false, false FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.company_id = c.id AND l.name = 'Cellar')`,
  // Move existing library stock to the Cellar as ordinary bottles. Summed, not
  // overwritten, in case the Cellar already holds some of that wine.
  `INSERT INTO product.product_inventory
     (product_id, location_id, company_id, total_bottles, library_bottles, last_counted_at, last_counted_by)
   SELECT pi.product_id, cel.id, pi.company_id, pi.library_bottles, 0,
          pi.last_counted_at, pi.last_counted_by
     FROM product.product_inventory pi
     JOIN locations cel ON cel.company_id = pi.company_id AND cel.name = 'Cellar'
    WHERE COALESCE(pi.library_bottles, 0) > 0
   ON CONFLICT (product_id, location_id) DO UPDATE
     SET total_bottles = product.product_inventory.total_bottles + EXCLUDED.total_bottles`,
  // Mirror it into the log so an as-of-date snapshot after this point agrees with
  // the live figures — the ABC filing reconstructs from the log.
  `INSERT INTO product.product_inventory_log
     (product_id, location_id, company_id, total_bottles, library_bottles, counted_by, counted_at)
   SELECT pi.product_id, cel.id, pi.company_id, pi.total_bottles, 0, NULL, NOW()
     FROM product.product_inventory pi
     JOIN locations cel ON cel.company_id = pi.company_id AND cel.name = 'Cellar'
    WHERE pi.location_id = cel.id AND pi.total_bottles > 0`,
  // Zero the old column LAST. physicalCount() sums total_bottles + library_bottles
  // across every location, so leaving both populated would double-count those
  // bottles in the ABC total.
  `UPDATE product.product_inventory SET library_bottles = 0 WHERE COALESCE(library_bottles,0) > 0`,
  `UPDATE locations SET allows_library = false WHERE allows_library`,
  // A library location holds only old vintages, so it needs its own list of wines
  // — before this the Cellar page showed the 13 current releases and hid both
  // wines actually on its racks (282 bottles). See productInventory.js GET.
  `ALTER TABLE locations ADD COLUMN IF NOT EXISTS is_library_only BOOLEAN NOT NULL DEFAULT false`,
  `UPDATE locations SET is_library_only = true WHERE name = 'Cellar'`,
  // Deliberately NOT is_active = false. Being in the library and being for sale
  // are independent: a library wine gets pulled out for a special event and is
  // then both at once, which one flag cannot express. is_active also gates the
  // products list and availability, so overloading it would move those too.
  `ALTER TABLE product.products ADD COLUMN IF NOT EXISTS is_library BOOLEAN NOT NULL DEFAULT false`,
  // Seed from physical fact rather than from is_active: the wines that actually
  // have stock recorded at a library location are library wines by definition.
  `UPDATE product.products p SET is_library = true
     WHERE EXISTS (SELECT 1 FROM product.product_inventory pi
                    JOIN locations l ON l.id = pi.location_id
                   WHERE pi.product_id = p.id AND l.is_library_only
                     AND COALESCE(pi.total_bottles, 0) > 0)`,
  // last_counted_at was answering two questions: when was this last counted, and
  // does it still need counting today. Undo broke on the overlap — undoing a wine
  // counted TWICE in one day restores the earlier of the two, which is still
  // today, so the wine stayed marked counted-today and never came back to the
  // Uncompleted list to be recounted. This separates the workflow question from
  // the historical fact, so the restored figure and its real date both survive.
  `ALTER TABLE product.product_inventory
     ADD COLUMN IF NOT EXISTS recount_requested BOOLEAN NOT NULL DEFAULT false`,
  // Undo originally DELETED the rows it popped, to keep a mis-keyed figure from
  // distorting the ABC filing that reconstructs counts from this log. That was the
  // wrong trade: it destroyed history that cannot be recovered, and a second undo
  // on an already-undone count fell into a branch that deleted every row for the
  // product and location, leaving product_inventory claiming a count with no log
  // behind it. Voiding reaches the same goal — every reader filters voided rows, so
  // the filing still ignores the mistake — without losing the evidence.
  `ALTER TABLE product.product_inventory_log
     ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ`,
  `ALTER TABLE product.product_inventory_log
     ADD COLUMN IF NOT EXISTS voided_by UUID`,
  `CREATE INDEX IF NOT EXISTS product_inventory_log_live_idx
     ON product.product_inventory_log (product_id, location_id, counted_at DESC)
     WHERE voided_at IS NULL`,
  // Repair the one row the delete-based undo orphaned: 25 A Souvenir at the
  // Winerage reads 12 bottles counted 2026-10-02 with zero log rows, so the filing
  // cannot see it. Re-create the missing log row from the live figure rather than
  // clearing the live figure, which was a real count. Guarded so it only ever
  // touches genuinely orphaned rows and cannot run twice.
  `INSERT INTO product.product_inventory_log
     (product_id, location_id, company_id, total_bottles, library_bottles,
      counted_by, counted_at)
   SELECT pi.product_id, pi.location_id, pi.company_id,
          pi.total_bottles, COALESCE(pi.library_bottles, 0),
          pi.last_counted_by, pi.last_counted_at
     FROM product.product_inventory pi
    WHERE pi.last_counted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM product.product_inventory_log g
                       WHERE g.product_id = pi.product_id
                         AND g.location_id = pi.location_id)`,

  // ── Winery -> Winerage: the building was renamed, not duplicated ────────────
  // Craig, 2026-10-02: "winery is now winerage... it was renamed to winerage" and
  // "the winery is going to have a very small inventory - it is just for the
  // tasting room. Those values stayed and should be under winerage."
  //
  // Winerage was added as a NEW location on 2026-10-02, so for one day the same
  // shelves existed under two names and the ABC physical total read 16,207 bottles
  // against a reality of ~6,800. Every count filed under "Winery" before today was
  // taken in the winerage building, so those rows are RE-POINTED rather than zeroed
  // — that way Winerage inherits the 5 Aug and 2 Sep history and the August and
  // September as-of reports become correct instead of merely quiet.
  //
  // The 2026-10-02 06:00Z cutoff is local midnight in America/Boise. Craig counted
  // the Winerage that morning and was counting the Winery tasting room while this
  // was written, so NOTHING dated today is touched by any of these statements,
  // whichever order they land in. Those are real counts of their real locations.

  // Log rows first: no unique constraint here, so the whole history moves and
  // Winerage ends up with 5 Aug -> 2 Sep -> 2 Oct in order.
  `UPDATE product.product_inventory_log g
      SET location_id = (SELECT id FROM locations WHERE name = 'Winerage'
                          AND company_id = g.company_id AND deleted_at IS NULL)
    WHERE g.location_id = (SELECT id FROM locations WHERE name = 'Winery'
                            AND company_id = g.company_id AND deleted_at IS NULL)
      AND g.counted_at < '2026-10-02T06:00:00Z'
      AND EXISTS (SELECT 1 FROM locations WHERE name = 'Winerage'
                   AND company_id = g.company_id AND deleted_at IS NULL)`,

  // product_inventory has UNIQUE (product_id, location_id), so the two cases split.
  // Case 1 - a Winerage row already exists: Craig recounted that wine today, so his
  // count wins outright and the stale Winery row is dropped. Dropping, not summing:
  // adding 9,410 to his 6,082 is exactly the double-count this fixes.
  `DELETE FROM product.product_inventory pi
    WHERE pi.location_id = (SELECT id FROM locations WHERE name = 'Winery'
                             AND company_id = pi.company_id AND deleted_at IS NULL)
      AND (pi.last_counted_at IS NULL OR pi.last_counted_at < '2026-10-02T06:00:00Z')
      AND EXISTS (SELECT 1 FROM product.product_inventory w
                   JOIN locations l ON l.id = w.location_id
                  WHERE l.name = 'Winerage' AND l.company_id = pi.company_id
                    AND l.deleted_at IS NULL AND w.product_id = pi.product_id)`,

  // Case 2 - no Winerage row: the wine was never counted there, usually because it
  // is inactive and so invisible on the count sheet (23 Estate Moonlit Cello 366,
  // 23 Legacy 34). Move the row and keep its figure; zeroing would silently delete
  // real wine nobody has had the chance to count.
  `UPDATE product.product_inventory pi
      SET location_id = (SELECT id FROM locations WHERE name = 'Winerage'
                          AND company_id = pi.company_id AND deleted_at IS NULL)
    WHERE pi.location_id = (SELECT id FROM locations WHERE name = 'Winery'
                             AND company_id = pi.company_id AND deleted_at IS NULL)
      AND (pi.last_counted_at IS NULL OR pi.last_counted_at < '2026-10-02T06:00:00Z')
      AND EXISTS (SELECT 1 FROM locations WHERE name = 'Winerage'
                   AND company_id = pi.company_id AND deleted_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM product.product_inventory w
                       JOIN locations l ON l.id = w.location_id
                      WHERE l.name = 'Winerage' AND l.company_id = pi.company_id
                        AND l.deleted_at IS NULL AND w.product_id = pi.product_id)`,

  // ── Unbottling: wine that went back in the barrel ───────────────────────────
  // Recorded on the run that bottled it, because one projects row IS one bottling
  // run (24 Viognier CS has two rows for two runs), so a separate events table
  // would invent structure the schema does not need.
  //
  // These are HISTORY, not a production event. Craig, 2026-10-02: "I can't report a
  // negative production." The ABC form has no line for a reversal, so nothing here
  // is ever subtracted from the production figure — exclude_from_abc takes the whole
  // run out of the filing instead, on both the production and the bottle side.
  `ALTER TABLE vintly.projects ADD COLUMN IF NOT EXISTS unbottled_on DATE`,
  `ALTER TABLE vintly.projects ADD COLUMN IF NOT EXISTS unbottled_bottles INTEGER`,
  `ALTER TABLE vintly.projects
     ADD COLUMN IF NOT EXISTS exclude_from_abc BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE vintly.projects ADD COLUMN IF NOT EXISTS abc_exclusion_reason TEXT`,

  // ── Talent: act size, genre and rating ──────────────────────────────────────
  // NOT the existing `type` column, which is talent-kind (every row is 'musician')
  // and distinguishes a musician from other acts. act_type is how big the act is,
  // which is what actually drives the fee and the stage.
  `ALTER TABLE musicians ADD COLUMN IF NOT EXISTS act_type VARCHAR(10)`,
  `ALTER TABLE musicians ADD COLUMN IF NOT EXISTS genre VARCHAR(80)`,
  `ALTER TABLE musicians ADD COLUMN IF NOT EXISTS rating SMALLINT`,
  // Constrained rather than left free: a 1-5 rating that silently accepts 10 sorts
  // wrong forever. Left nullable because most of the 44 acts are unrated.
  `ALTER TABLE musicians DROP CONSTRAINT IF EXISTS musicians_rating_range`,
  `ALTER TABLE musicians ADD CONSTRAINT musicians_rating_range
     CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5))`,
  `ALTER TABLE musicians DROP CONSTRAINT IF EXISTS musicians_act_type_valid`,
  `ALTER TABLE musicians ADD CONSTRAINT musicians_act_type_valid
     CHECK (act_type IS NULL OR act_type IN ('solo', 'duo', 'band'))`,

  // Sticky events stay on the venue's events page however far down the date
  // order they fall. The list is capped at events_list_count (10), which is
  // right for "what's on soon" and wrong for the one thing we want seen all
  // year — a harvest party announced in spring sits at position 30 until it is
  // nearly here.
  //
  // NOTE `events` is a VIEW over `events_all` (the rows with deleted_at IS NULL),
  // so a column is added to the base table and the view is then widened to carry
  // it. Writing `ALTER TABLE events` here instead throws "events is not a table",
  // and because a failing migration aborts the whole loop, that mistake takes
  // every later migration down with it. Add columns to events_all.
  `ALTER TABLE events_all ADD COLUMN IF NOT EXISTS sticky BOOLEAN NOT NULL DEFAULT FALSE`,
  // CREATE OR REPLACE VIEW can only append columns, never reorder or remove, so
  // sticky goes last and the rest of the list must stay exactly as it was.
  `CREATE OR REPLACE VIEW events AS
     SELECT events_all.id, events_all.company_id, events_all.location_id, events_all.musician_id,
            events_all.title, events_all.description, events_all.start_at, events_all.end_at,
            events_all.all_day, events_all.cost, events_all.event_url, events_all.image_url,
            events_all.category, events_all.status, events_all.wp_event_id, events_all.wp_synced_at,
            events_all.source, events_all.reminder_week_sent_at, events_all.reminder_day_sent_at,
            events_all.created_by, events_all.created_at, events_all.updated_at,
            events_all.reminder_month_sent_at, events_all.internal_notes, events_all.social_image_url,
            events_all.slug, events_all.app_notify, events_all.announce_lead_days,
            events_all.publish_warned_at, events_all.fb_image_url, events_all.deleted_at,
            events_all.deleted_by, events_all.stage, events_all.submitted_at, events_all.submitted_by,
            events_all.review_notes, events_all.review_by, events_all.review_at,
            events_all.review_notified_at, events_all.approved_notified_at,
            events_all.sticky
       FROM events_all
      WHERE events_all.deleted_at IS NULL`,

  // Every menu edit from the UI failed with "value too long for type character
  // varying(40)". actorOf() falls back to `user:${req.userId}` because the auth
  // middleware never populates req.user, and "user:" plus a 36-character uuid is
  // exactly 41. The audit insert blew up and took the whole save down with it, which
  // is why no UI edit had ever succeeded - the only four rows in the table came from
  // scripts. An audit actor has no business being length-capped anyway.
  `ALTER TABLE menu_item_changes ALTER COLUMN actor TYPE TEXT`,

  // ── Private Events ─────────────────────────────────────────────────────────
  // See docs/PRIVATE_EVENTS.md. A booking is confirmed when every requirement its
  // rules generated has been met - contract, deposit and insurance are all rule
  // effects, not fixed stages, so a 15-person daytime event confirms on acceptance
  // while a 150-person Saturday waits on four things.

  // The enquiry had no time and no venue, which meant no hours-based rule could
  // ever run and nothing could detect a double-booking. A window, not a point:
  // "is this during business hours" cannot be answered from a start time alone.
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS start_time TIME`,
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS end_time TIME`,
  // FK to the real venue rows rather than a creek|winery enum, which would diverge
  // from locations immediately. Winery/Creek both carry is_venue.
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS location_id UUID`,

  // The outcome of rule evaluation, frozen. deposit_required already exists as a
  // boolean; these say WHICH rule decided, so "no deposit" reads as a decision
  // rather than as something nobody got round to.
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS rules_evaluated_at TIMESTAMPTZ`,
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS requirements JSONB`,

  `CREATE TABLE IF NOT EXISTS kindred_web.event_rules (
     id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id   UUID NOT NULL,
     name         TEXT NOT NULL,
     active       BOOLEAN NOT NULL DEFAULT true,
     priority     INTEGER NOT NULL DEFAULT 100,
     min_guests   INTEGER,
     max_guests   INTEGER,
     location_id  UUID,
     during_business_hours BOOLEAN,
     day_of_week_mask      INTEGER,
     lead_days_min INTEGER,
     lead_days_max INTEGER,
     effect_type  TEXT NOT NULL,
     amount_cents INTEGER,
     amount_pct   NUMERIC(5,2),
     due_offset_days INTEGER,
     customer_text TEXT,
     created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // Constrained so a typo cannot produce an effect nothing handles - the evaluator
  // switches on this and would silently drop an unknown one.
  `ALTER TABLE kindred_web.event_rules DROP CONSTRAINT IF EXISTS event_rules_effect_valid`,
  `ALTER TABLE kindred_web.event_rules ADD CONSTRAINT event_rules_effect_valid
     CHECK (effect_type IN ('deposit','payment','contract','insurance','staffing','surcharge','block'))`,
  `ALTER TABLE kindred_web.event_rules DROP CONSTRAINT IF EXISTS event_rules_guest_range`,
  `ALTER TABLE kindred_web.event_rules ADD CONSTRAINT event_rules_guest_range
     CHECK (min_guests IS NULL OR max_guests IS NULL OR max_guests >= min_guests)`,
  `CREATE INDEX IF NOT EXISTS event_rules_lookup
     ON kindred_web.event_rules (company_id, active, effect_type, priority)`,

  // Contract clauses, maintained rather than hard-coded, so which sections a
  // contract carries can vary by booking. See docs/PRIVATE_EVENTS.md.
  //
  // `key` is the stable handle the terms reference. Renaming a title is harmless;
  // changing a key orphans every rule pointing at it, which is why they are
  // separate columns.
  //
  // Editing a section never alters a contract already signed: the contract is
  // rendered to an immutable snapshot with a hash of exactly what was shown. This
  // table is the SOURCE for future contracts, not the record of past ones.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_contract_sections (
     id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id     UUID NOT NULL,
     key            TEXT NOT NULL,
     title          TEXT NOT NULL,
     body           TEXT NOT NULL DEFAULT '',
     sort_order     INTEGER NOT NULL DEFAULT 0,
     always_include BOOLEAN NOT NULL DEFAULT false,
     active         BOOLEAN NOT NULL DEFAULT true,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // One key per company — a duplicate key makes "which clause did this rule mean"
  // unanswerable.
  `CREATE UNIQUE INDEX IF NOT EXISTS event_contract_sections_key
     ON kindred_web.event_contract_sections (company_id, key)`,

  // Setup steps — "water station", "put out the long tables". Same shape as the
  // contract sections and for the same reason: which steps apply varies by size and
  // by whether the event is in or out of hours, and that condition belongs in ONE
  // place (the terms band), not repeated on every task. A task says WHAT to do; the
  // band says WHEN it applies.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_setup_tasks (
     id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id     UUID NOT NULL,
     key            TEXT NOT NULL,
     title          TEXT NOT NULL,
     instructions   TEXT NOT NULL DEFAULT '',
     area           TEXT,                -- bar / grounds / kitchen, for grouping the sheet
     lead_minutes   INTEGER,             -- how long before doors it needs doing
     sort_order     INTEGER NOT NULL DEFAULT 0,
     always_include BOOLEAN NOT NULL DEFAULT false,
     active         BOOLEAN NOT NULL DEFAULT true,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS event_setup_tasks_key
     ON kindred_web.event_setup_tasks (company_id, key)`,

  // "Type of event" is on the contract header Craig supplied but was collected
  // nowhere — not on the form, not in the table.
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS event_type TEXT`,
  // His header also allows "both" for the venue, which a single location_id cannot
  // express. A flag beside it rather than a second FK: the booking is still
  // primarily somewhere, and every rule that keys on a venue still has one to read.
  `ALTER TABLE kindred_web.event_requests ADD COLUMN IF NOT EXISTS both_venues BOOLEAN NOT NULL DEFAULT false`,

  // The clause that opens every contract. Seeded rather than hard-coded so it can
  // be edited like any other section; {{tokens}} are filled from the booking at
  // render time and frozen into the signed snapshot.
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'parties_and_event_details', '1. Parties and Event Details',
     'This agreement is between Kindred Vineyards ("Kindred") and the person or organization named below ("Renter"), and covers the single event described here.' || chr(10) || chr(10) ||
     '| Item | Details |' || chr(10) ||
     '| --- | --- |' || chr(10) ||
     '| Renter name | {{renter_name}} |' || chr(10) ||
     '| Phone / email | {{renter_phone}} / {{renter_email}} |' || chr(10) ||
     '| Event date | {{event_date}} |' || chr(10) ||
     '| Event start and end time | {{event_times}} |' || chr(10) ||
     '| Location | {{location}} |' || chr(10) ||
     '| Rental type | {{rental_type}} |' || chr(10) ||
     '| Number of guests | {{guests}} |' || chr(10) ||
     '| Type of event | {{event_type}} |',
     10, true, true
     FROM companies c
    WHERE NOT EXISTS (
      SELECT 1 FROM kindred_web.event_contract_sections s
       WHERE s.company_id = c.id AND s.key = 'parties_and_event_details')`,

  // ── Contract body: Craig's sections 2-10, with the variable parts tokenised ──
  // Editable business constants behind the contract's {{tokens}}. Rates, the drink
  // minimum, the curfew and the parking threshold are the SAME for every booking, so
  // they belong in one place rather than retyped into each clause. The renderer
  // merges these under the per-booking tokens, so a terms band can later override a
  // rate for one event without touching the wording.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_contract_values (
     id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id UUID NOT NULL,
     key        TEXT NOT NULL,
     value      TEXT NOT NULL DEFAULT '',
     label      TEXT,
     sort_order INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS event_contract_values_key
     ON kindred_web.event_contract_values (company_id, key)`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'bh_capacity', '30', 'Business-hours capacity (guests)', 0 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'bh_capacity')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'bh_tables', 'four', 'Business-hours tables included', 10 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'bh_tables')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'bh_chairs', '30', 'Business-hours chairs included', 20 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'bh_chairs')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'after_hours_availability', 'Friday after 6:00 pm, and Saturday and Sunday after 7:00 pm', 'When after-hours rentals are available', 30 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'after_hours_availability')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'curfew_time', '10:00 pm', 'Everything finished by', 40 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'curfew_time')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'drink_minimum', '$300', 'Drink minimum per rental type', 50 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'drink_minimum')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'bh_rate', '$150', 'Business-hours hourly rate', 60 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'bh_rate')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'ah_rate', '$250', 'After-hours hourly rate', 70 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'ah_rate')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'free_setup_hours', 'one', 'Free setup hours included', 80 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'free_setup_hours')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'first_payment_pct', '50%', 'First installment', 90 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'first_payment_pct')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'second_payment_pct', '50%', 'Second installment', 100 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'second_payment_pct')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'balance_due_days', '30', 'Second payment due this many days before', 110 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'balance_due_days')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'security_deposit', '$500', 'Refundable security deposit', 120 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'security_deposit')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'gratuity_pct', '20%', 'Automatic gratuity', 130 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'gratuity_pct')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'pizza_max_guests', '80', 'Pizza by the slice available up to', 140 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'pizza_max_guests')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'parking_attendant_threshold', '75', 'Parking attendant required above this many guests', 150 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'parking_attendant_threshold')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'cancellation_terms', '[to be added]', 'Cancellation and rescheduling terms', 160 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'cancellation_terms')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'rental_types', '2. Rental Types', 'Kindred offers two kinds of rental, and one agreement can cover either or both. The difference that matters most: business-hours rentals are shared, not exclusive.

**Business-hours rental (shared space).** The Renter is reserving seating and tables, not the building. Kindred stays open to the public, so other guests will be present in the same building during the event. The Renter does not get exclusive use, privacy, or control over music, noise level, or who enters. Capacity is up to {{bh_capacity}} guests, and the rental includes up to {{bh_tables}} 6-foot tables and up to {{bh_chairs}} chairs.

**After-hours rental (exclusive use).** Once Kindred closes to the public, the Renter has exclusive use of the reserved space for the booked time. After-hours events are available {{after_hours_availability}}. All events end, and all setup and teardown is finished, by {{curfew_time}}.

**Combined rental.** If the Renter books both, the shared-space terms apply until the business closes to the public. The exclusive-use terms apply only from that point on. Hours of each type are listed separately on the booking and billed at their own rates.', 20, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'rental_types')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'rates_and_minimum', '3. Rates and Drink Minimum', 'Rental is billed per booked hour, and each rental type carries a {{drink_minimum}} drink minimum.

| Rental type | Hourly rate | Drink minimum | Use of space |
| --- | --- | --- | --- |
| Business hours | {{bh_rate}}/hr | {{drink_minimum}} | Shared with other guests |
| After hours | {{ah_rate}}/hr | {{drink_minimum}} | Exclusive |

Tables, chairs and servers are included, and there are no cleaning fees. Each event includes {{free_setup_hours}} free hour of setup. Wine club members receive their club discount on the rental.

If the drink minimum is not met, Kindred sells the difference to the Renter in unopened bottles. The minimum can be met with a hosted tab or with individual guest purchases.', 30, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'rates_and_minimum')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'payment_in_advance', '4. Payment in Advance', 'The event must be paid in full before it takes place, in two installments. The event total is the rental fee for all booked hours plus the drink minimum.

| Installment | Amount | Due |
| --- | --- | --- |
| First payment | {{first_payment_pct}} of the event total | At booking, to hold the date |
| Second payment | {{second_payment_pct}} of the event total | Before the event, no later than {{balance_due_days}} days prior |

The date is not held until the first payment and the security deposit are received. If the second payment is not received by its due date, Kindred may release the date. The drink minimum paid in advance is credited toward food and drinks on the day of the event. A valid card must be on file.', 40, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'payment_in_advance')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'security_deposit', '5. Security Deposit', 'A {{security_deposit}} refundable security deposit is due at booking, in addition to the rental payments above. Kindred returns the deposit after the event if the space is left in the condition it was found, nothing is damaged, the event ends on time, and all other terms of this agreement were followed. Kindred may deduct the cost of any damage, missing items, or overtime from the deposit, and will bill the Renter for any amount beyond it.', 50, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'security_deposit')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'gratuity_food_beverage', '6. Gratuity, Food and Beverage', '- A {{gratuity_pct}} gratuity for staff is added automatically to the final bill.
- Outside food and non-alcoholic beverages are allowed, and outside caterers are welcome.
- Outside alcohol is not permitted. Wine and other alcohol must be purchased from Kindred.
- Kindred offers pizza by the slice for groups up to {{pizza_max_guests}}, and Italian sodas and a water machine are available on site.
- No open flames or BBQs.', 60, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'gratuity_food_beverage')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'parking_attendant', '7. Parking Attendant', 'If the event has more than {{parking_attendant_threshold}} guests, the Renter must provide a parking attendant for the duration of the event to direct arriving and departing vehicles. The Renter is responsible for arranging and paying for the attendant, and must confirm the arrangement with Kindred before the event. Kindred may require an attendant for a smaller event if parking or traffic conditions call for it.', 70, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'parking_attendant')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'setup_teardown_noise', '8. Setup, Teardown and Noise', 'The Renter and their guests handle their own setup and teardown. Each event includes {{free_setup_hours}} free hour of setup. Because of a strict local noise ordinance, the event, setup and teardown must all be finished by {{curfew_time}}. Time beyond {{curfew_time}} may be deducted from the security deposit.', 80, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'setup_teardown_noise')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'damages_liability', '9. Damages, Liability and General Terms', '- The Renter is responsible for any damage to the property, furnishings or equipment caused by the Renter, their guests, or their vendors.
- The Renter is responsible for the conduct of their guests. Kindred may end the event without refund if guests are unsafe, over-served, or violate this agreement.
- Kindred serves alcohol only to guests of legal drinking age and may decline service at its discretion.
- Cancellation and rescheduling terms: {{cancellation_terms}}
- This agreement is the full understanding between the parties, and changes must be made in writing.', 90, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'damages_liability')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
     SELECT c.id, 'signatures', '10. Signatures', 'By signing, the Renter agrees to the terms above, including that business-hours rentals share the space with other guests and do not include exclusive use.', 100, true, true
       FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections s
                         WHERE s.company_id = c.id AND s.key = 'signatures')`,

  // after_hours_availability is computed per venue from the hours table now, so the
  // seeded constant is dead. Removed rather than left to be edited with no effect.
  `DELETE FROM kindred_web.event_contract_values WHERE key = 'after_hours_availability'`,

  // ── Terms replace the rules table ──────────────────────────────────────────
  // The rules model was wrong and Craig said so: one row per EFFECT meant "over 50
  // at the Creek after hours" needed eight near-identical rows whose conditions could
  // silently drift apart. His model is one condition set producing a whole package of
  // terms, which is event_tiers with two more dimensions.
  `DROP TABLE IF EXISTS kindred_web.event_rules`,

  `CREATE TABLE IF NOT EXISTS kindred_web.event_terms (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL,
     name          TEXT NOT NULL,
     active        BOOLEAN NOT NULL DEFAULT true,

     -- conditions; NULL means "any"
     min_guests    INTEGER,
     max_guests    INTEGER,
     location_id   UUID,
     during_business_hours BOOLEAN,

     -- outcomes
     -- Every outcome is NULLABLE and NULL means "this row says nothing about it", so
     -- a narrow row can override one amount and inherit the rest. A NOT NULL boolean
     -- would make every row silently assert contract_required = false.
     availability  TEXT,
     base_price_cents        INTEGER,   -- flat rental fee, as event_tiers already prices it
     min_wine_purchase_cents INTEGER,
     security_deposit_cents  INTEGER,   -- refundable, damage
     booking_deposit_cents   INTEGER,   -- flat; wins over the pct when both are set
     booking_deposit_pct     NUMERIC(5,2),
     balance_due_days_before INTEGER,
     planning_meeting_days   INTEGER,
     insurance_required      BOOLEAN,
     contract_required      BOOLEAN,
     contract_section_keys   TEXT[],
     setup_task_keys         TEXT[],
     parking_attendant_over  INTEGER,
     notes_to_customer       TEXT,

     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // Three states, not a boolean: "we will not host that" and "ring us, we are not
  // quoting it online" are different answers and need different handling.
  `ALTER TABLE kindred_web.event_terms DROP CONSTRAINT IF EXISTS event_terms_availability`,
  `ALTER TABLE kindred_web.event_terms ADD CONSTRAINT event_terms_availability
     CHECK (availability IS NULL OR availability IN ('available','on_request','unavailable'))`,
  `ALTER TABLE kindred_web.event_terms DROP CONSTRAINT IF EXISTS event_terms_guest_range`,
  `ALTER TABLE kindred_web.event_terms ADD CONSTRAINT event_terms_guest_range
     CHECK (min_guests IS NULL OR max_guests IS NULL OR max_guests >= min_guests)`,
  `CREATE INDEX IF NOT EXISTS event_terms_lookup
     ON kindred_web.event_terms (company_id, active)`,
  // Seeded FROM the live event_tiers rows rather than retyped, so the starting numbers
  // are Craig's real prices and nothing here is invented. The tiers carry no venue and
  // no hours condition, which is exactly what they were missing.
  //
  // One deliberate change: the tiers overlap at exactly 25 guests (10-25 and 25-50), so
  // a 25-person booking matched both and the narrower band would have won it for the
  // cheaper tier. The upper bound drops by one where another tier starts on it.
  `INSERT INTO kindred_web.event_terms
     (company_id, name, min_guests, max_guests, base_price_cents, min_wine_purchase_cents,
      booking_deposit_cents, insurance_required, contract_required, planning_meeting_days,
      notes_to_customer)
   SELECT c.id, t.title, t.min_guests,
          CASE WHEN EXISTS (SELECT 1 FROM kindred_web.event_tiers n
                             WHERE n.id <> t.id AND n.min_guests = t.max_guests)
               THEN t.max_guests - 1 ELSE t.max_guests END,
          t.base_price_cents, t.min_alcohol_cents,
          CASE WHEN t.deposit_required THEN t.deposit_cents ELSE 0 END,
          t.insurance_required,
          true,               -- the tiers predate the question; a tiered booking gets a contract
          t.planning_meeting_days, t.rules
     FROM companies c CROSS JOIN kindred_web.event_tiers t
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_terms x WHERE x.company_id = c.id)`,

  // Craig: "If the event only has 15 people and it's during business hours, no deposit
  // will be requested" and "15 people may not even need a contract." It pins two
  // dimensions (guests and hours) where the tiers pin one, so it wins both fields and
  // leaves the rental fee to whichever tier the headcount lands in.
  `INSERT INTO kindred_web.event_terms
     (company_id, name, max_guests, during_business_hours, availability,
      booking_deposit_cents, security_deposit_cents, insurance_required, contract_required)
   SELECT c.id, 'Small gathering during open hours', 15, true, 'available',
          0, 0, false, false
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_terms x
                       WHERE x.company_id = c.id AND x.name = 'Small gathering during open hours')`,


  // ── Contract tracking on a request ─────────────────────────────────────────
  // The client already branched on contract_executed_at and
  // contract_customer_signed_at. Neither column existed, so those tests read
  // undefined and the contract stage could never be reached — a booking went
  // straight from approved to confirmed however the terms read.
  //
  // Three timestamps because three different people are waiting at each point:
  // us to send it, them to sign it, us to counter-sign. Collapsing them into one
  // "signed" flag loses whose move it is, which is the whole question the board
  // exists to answer.
  `ALTER TABLE kindred_web.event_requests
     ADD COLUMN IF NOT EXISTS contract_sent_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS contract_customer_signed_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS contract_executed_at TIMESTAMPTZ`,

  // ── Venue fee becomes a per-hour rate ──────────────────────────────────────
  // Craig: "Venue fee on the website tiers should be per hour." A flat fee cannot
  // express a four-hour booking costing more than a two-hour one, which is what the
  // form now has the data to know — it collects a start and an end time.
  //
  // base_price_cents is KEPT, not dropped or divided. Converting $550 flat into an
  // hourly rate needs a number of hours nobody has stated, and inventing one would
  // silently reprice every enquiry. The evaluator prefers the hourly rate and falls
  // back to the flat fee, so pricing keeps working untouched until each rate is set.
  `ALTER TABLE kindred_web.event_terms
     ADD COLUMN IF NOT EXISTS hourly_rate_cents INTEGER`,

  // ── Online contract signing ────────────────────────────────────────────────
  // Craig: "the contract should be online and they sign and we collect their
  // signature online."
  //
  // contract_snapshot is the point of this table. The clause library is editable, so
  // a signature that merely points at event_contract_sections would mean the agreed
  // text changes under it — and the one question that matters later is "what exactly
  // did they agree to". The rendered sections are frozen here at the moment of
  // signing, with a sha256 over them so a later edit to this row is detectable.
  //
  // One row per party: the renter signs, then we counter-sign, and
  // contract_executed_at is set only when both exist.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_contract_signatures (
     id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id  UUID NOT NULL,
     request_id  UUID NOT NULL REFERENCES kindred_web.event_requests(id) ON DELETE CASCADE,
     party       TEXT NOT NULL,
     signed_name TEXT NOT NULL,
     signature_data TEXT,
     signed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
     ip          TEXT,
     user_agent  TEXT,
     contract_snapshot JSONB NOT NULL,
     contract_sha256   TEXT NOT NULL,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE kindred_web.event_contract_signatures DROP CONSTRAINT IF EXISTS event_sig_party`,
  `ALTER TABLE kindred_web.event_contract_signatures ADD CONSTRAINT event_sig_party
     CHECK (party IN ('renter','kindred'))`,
  // One signature per party per booking: a second POST must not create a second
  // renter signature, whether from a double tap or a replayed link.
  `CREATE UNIQUE INDEX IF NOT EXISTS event_sig_one_per_party
     ON kindred_web.event_contract_signatures (request_id, party)`,

  // ── The contract states the deal, not just the rules ───────────────────────
  // Craig: the contract needs tokens for everything shown on the form — price, wine
  // minimum, deposit, insurance — plus the gratuity, the card on file, what happens
  // when the guest count rises, and no credit for no-shows.
  //
  // Section 3 carried a generic rate card: two rows of list prices that said nothing
  // about THIS booking. A contract is for one event, so it now states that event's
  // agreed figures, which come from the frozen snapshot rather than the live terms.
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'overage_per_person', '$15',
            'Minimum wine purchase increases per extra guest', 130 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'overage_per_person')`,

  `UPDATE kindred_web.event_contract_sections
      SET body = $BODY$
Rental is billed per booked hour, and the event carries a minimum wine purchase.

| Your event | |
| --- | --- |
| Venue | {{location}} |
| Date | {{event_date}} |
| Time | {{event_times}} ({{hours}} hours) |
| Guests | {{guests}} |
| Rental type | {{rental_type}} |
| Venue fee | {{venue_fee}} |
| Minimum wine purchase | {{min_wine_purchase}} |
| Deposit to hold the date | {{due_to_confirm}} |
| Proof of insurance required | {{insurance_required}} |

Tables, chairs and servers are included, and there are no cleaning fees. Each event includes {{free_setup_hours}} free hour of setup. Wine club members receive their club discount on the rental.

If the minimum wine purchase is not met, Kindred sells the difference to the Renter in unopened bottles. The minimum can be met with a hosted tab or with individual guest purchases.
$BODY$, updated_at = now()
    WHERE key = 'rates_and_minimum'`,

  `UPDATE kindred_web.event_contract_sections
      SET body = $BODY$
- A {{gratuity_pct}} gratuity for staff is collected with the final payment on the day of the event, charged to the card held on file.
- Outside food and non-alcoholic beverages are allowed, and outside caterers are welcome.
- Outside alcohol is not permitted. Wine and other alcohol must be purchased from Kindred.
- Kindred offers pizza by the slice for groups up to {{pizza_max_guests}}, and Italian sodas and a water machine are available on site.
- No open flames or BBQs.
$BODY$, updated_at = now()
    WHERE key = 'gratuity_food_beverage'`,

  // The card on file was already required for payment; it now also carries the
  // gratuity, so the obligation and its use are stated in the same breath.
  `UPDATE kindred_web.event_contract_sections
      SET body = replace(body,
            'A valid card must be on file.',
            'A valid card must be kept on file for the duration of the booking. It is used for the final payment and for the gratuity on the day of the event.'),
          updated_at = now()
    WHERE key = 'payment_in_advance'`,

  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'guest_numbers', '4. Guest Numbers', $BODY$The venue fee above is based on {{guests}} guests, and covers up to {{tier_max_guests}}.

If the final guest count goes above {{tier_max_guests}}, the venue fee moves to the rate for the larger group, and the minimum wine purchase increases by {{overage_per_person}} for each guest above the number this agreement is based on.

Kindred plans staffing, seating and stock against the agreed guest count. No credit or refund is given for guests who do not attend, because the minimum has already been planned and bought against.$BODY$, 35, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'guest_numbers')`,


  // Inserting Guest Numbers at position 4 left two sections numbered 4 and every
  // later heading off by one. The numbers are part of the title text, so they have
  // to be rewritten — a contract that jumps 4, 4, 6 reads as a document nobody
  // checked, which is the opposite of what a contract is for.
  `UPDATE kindred_web.event_contract_sections SET title = '5. Payment in Advance',
     sort_order = 50, updated_at = now() WHERE key = 'payment_in_advance'`,
  `UPDATE kindred_web.event_contract_sections SET title = '6. Security Deposit',
     sort_order = 60, updated_at = now() WHERE key = 'security_deposit'`,
  `UPDATE kindred_web.event_contract_sections SET title = '7. Gratuity, Food and Beverage',
     sort_order = 70, updated_at = now() WHERE key = 'gratuity_food_beverage'`,
  `UPDATE kindred_web.event_contract_sections SET title = '8. Parking Attendant',
     sort_order = 80, updated_at = now() WHERE key = 'parking_attendant'`,
  `UPDATE kindred_web.event_contract_sections SET title = '9. Setup, Teardown and Noise',
     sort_order = 90, updated_at = now() WHERE key = 'setup_teardown_noise'`,
  `UPDATE kindred_web.event_contract_sections SET title = '10. Damages, Liability and General Terms',
     sort_order = 100, updated_at = now() WHERE key = 'damages_liability'`,
  `UPDATE kindred_web.event_contract_sections SET title = '11. Signatures',
     sort_order = 110, updated_at = now() WHERE key = 'signatures'`,
  `UPDATE kindred_web.event_contract_sections SET sort_order = 40, updated_at = now()
    WHERE key = 'guest_numbers'`,

  // Titles stop carrying their own number; the contract numbers them by position.
  // Storing the number in the title meant every insertion was a silent renumbering
  // bug waiting to happen, and one already got through.
  `UPDATE kindred_web.event_contract_sections
      SET title = regexp_replace(title, '^[0-9]+\\.\\s*', ''), updated_at = now()
    WHERE title ~ '^[0-9]+\\.'`,

  // ── Craig's clauses: date changes, cancellations, decorations, insurance,
  //    alcohol, conduct ────────────────────────────────────────────────────────
  // Supplied as prose and reworded to fit Kindred: the source text referred to an
  // Estate House, a bridal suite and groom's quarters, which these two venues do not
  // have, so the wording speaks to the property generally. Every policy number is a
  // constant rather than prose, so a threshold can be changed without reopening a
  // legal clause and risking the sentence around it.
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'insurance_min_guests', '50', 'Insurance required at this guest count and above', 140 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'insurance_min_guests')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'insurance_amount', '$1,000,000', 'Liability cover required', 150 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'insurance_amount')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'insurance_days_before', '30', 'Certificate of insurance due this many days before', 160 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'insurance_days_before')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'cancellation_fee', '$100', 'Kept when a cancelled date is re-booked', 170 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'cancellation_fee')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'decorate_hours_prior', 'one', 'Hours before the event the Renter may decorate', 180 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'decorate_hours_prior')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'decorations_out_by', 'midnight', 'Decorations removed by', 190 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'decorations_out_by')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'bar_closes_before', 'one hour', 'Bar closes this long before the music ends', 200 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'bar_closes_before')`,
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'supervise_under_age', '16', 'Children under this age must be supervised', 210 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'supervise_under_age')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'date_changes', 'Date Changes', $BODY$If the Renter has to move the date, Kindred Vineyards will make every effort to transfer the booking and its reservations to the new date.

Any costs that are non-refundable or non-transferable remain the responsibility of the Renter.

The Renter understands that late changes can affect what Kindred is able to deliver, and that Kindred is not responsible for any compromise in quality that results from them.$BODY$, 65, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'date_changes')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'cancellations', 'Cancellations', $BODY$All payments made to date are non-refundable.

Cancellations and changes to a reservation must be made in writing. The Renter is responsible for confirming that Kindred Vineyards has received them.

Kindred will make every effort to re-book the date. If it is re-booked and that payment has cleared, the rental, taxes and the security deposit are refunded, less a {{cancellation_fee}} cancellation fee. If it is not re-booked, all monies paid are forfeited.$BODY$, 68, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'cancellations')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'alcohol_substances', 'Alcohol and Other Substances', $BODY$All beer and wine is served by Kindred Vineyards. Hard alcohol is not permitted.

Beer is keg only and must be purchased through Kindred Vineyards. Bottles and cans are not permitted.

The bar closes {{bar_closes_before}} before the music ends. At that point all alcoholic drinks are collected and held securely until they leave the premises.

Illegal substances are not permitted anywhere on the property at any time.

Red wine is not permitted indoors.$BODY$, 75, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'alcohol_substances')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'decorations', 'Decorations', $BODY$The Renter may decorate their own reserved space from {{decorate_hours_prior}} hour before the event with flowers, electric lanterns or lights. Anything beyond that needs Kindred's approval in advance. Artificial rose petals are not permitted.

Nothing may be hung using tape, wire, nails or screws anywhere on the property.

All decorations must be removed by {{decorations_out_by}} on the night of the event and without leaving damage, unless other arrangements have been agreed in writing.

Birdseed and bubbles are permitted outdoors only, for farewells. Rice, confetti, flower petals, balloons, glitter, pyrotechnics and sparklers are not permitted indoors or outdoors without prior written approval.$BODY$, 78, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'decorations')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'insurance', 'Insurance', $BODY$Insurance required for this booking: {{insurance_required}}.

Where the guest count is {{insurance_min_guests}} or more, the Renter shall maintain Commercial General Liability Insurance, including Host Liquor Liability, of not less than {{insurance_amount}} combined single limit for bodily injury and property damage.

The policy shall name Kindred Vineyards as an additional insured. A certificate of insurance with the endorsement must be provided at least {{insurance_days_before}} days before the event.$BODY$, 85, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'insurance')`,
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'guests_conduct', 'Guests and Conduct', $BODY$Children under {{supervise_under_age}} must be supervised at all times.

Kindred Vineyards is a non-smoking venue. Smoking is permitted only in the designated areas outside.

Kindred uses live, video and still photography to promote the venue. Photographs taken at Kindred by the Renter's photographer are the shared property of Kindred Vineyards and may be used for promotion. Boudoir and nude photography are not permitted anywhere on the property.$BODY$, 95, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'guests_conduct')`,
  // Payment methods and the card's role, folded into the section that already
  // covers payment rather than added as a competing one.
  `UPDATE kindred_web.event_contract_sections
      SET body = body || E'\n\nPayment may be made by cash, certified check or credit card. A card is kept on file for the deposit and for settlement of the final bill. The card used for the final payment may be changed on the day.',
          updated_at = now()
    WHERE key = 'payment_in_advance'
      AND body NOT LIKE '%certified check%'`,

  // Damage responsibility belongs with the liability clause, not with cancellations.
  `UPDATE kindred_web.event_contract_sections
      SET body = body || E'\n\nDamage caused by any guest, outside service provider or other attendee is the responsibility of the person booking the facility.',
          updated_at = now()
    WHERE key = 'damages_liability'
      AND body NOT LIKE '%outside service provider%'`,

  // "for farewells" was the last of the wedding wording to survive the rewrite.
  `UPDATE kindred_web.event_contract_sections
      SET body = replace(body, 'permitted outdoors only, for farewells.', 'permitted outdoors only.'),
          updated_at = now()
    WHERE key = 'decorations'`,

  // ── The back and forth: overrides, notes, special requests, proposals ──────
  //
  // overrides holds ONLY the fields staff changed for this one booking, kept apart
  // from the evaluated requirements rather than written over them. A single edited
  // blob cannot answer "why was this one $400 less" six months later; two layers can,
  // because what the terms said and what we agreed are both still there.
  `ALTER TABLE kindred_web.event_requests
     ADD COLUMN IF NOT EXISTS overrides JSONB,
     ADD COLUMN IF NOT EXISTS staff_notes TEXT,
     ADD COLUMN IF NOT EXISTS proposal_sent_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS proposal_accepted_at TIMESTAMPTZ`,

  // Special requests go through approval. A customer asking for something is not the
  // same as us agreeing to it, and only what we agreed may reach the contract —
  // which is why the wording that goes into the agreement is its own column: a
  // request approved "with modifications" is OUR sentence, not theirs.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_special_requests (
     id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id  UUID NOT NULL,
     request_id  UUID NOT NULL REFERENCES kindred_web.event_requests(id) ON DELETE CASCADE,
     source      TEXT NOT NULL DEFAULT 'customer',
     body        TEXT NOT NULL,
     status      TEXT NOT NULL DEFAULT 'pending',
     agreed_text TEXT,
     decision_note TEXT,
     decided_at  TIMESTAMPTZ,
     decided_by  UUID,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE kindred_web.event_special_requests DROP CONSTRAINT IF EXISTS esr_status`,
  `ALTER TABLE kindred_web.event_special_requests ADD CONSTRAINT esr_status
     CHECK (status IN ('pending','approved','modified','rejected'))`,
  `ALTER TABLE kindred_web.event_special_requests DROP CONSTRAINT IF EXISTS esr_source`,
  `ALTER TABLE kindred_web.event_special_requests ADD CONSTRAINT esr_source
     CHECK (source IN ('customer','staff'))`,
  `CREATE INDEX IF NOT EXISTS esr_by_request
     ON kindred_web.event_special_requests (request_id, created_at)`,

  // The note a guest typed on the form is the first special request they made. It is
  // carried in as one, so it goes through the same approval as anything they ask for
  // later instead of sitting in a field nobody ever decided on.
  `INSERT INTO kindred_web.event_special_requests (company_id, request_id, source, body, status)
   SELECT c.id, r.id, 'customer', r.notes, 'pending'
     FROM kindred_web.event_requests r CROSS JOIN companies c
    WHERE r.notes IS NOT NULL AND btrim(r.notes) <> ''
      AND r.status NOT IN ('declined','withdrawn')
      AND NOT EXISTS (SELECT 1 FROM kindred_web.event_special_requests x
                       WHERE x.request_id = r.id)`,

  // Carries what was actually agreed into the agreement. Not always_include: it is
  // added only when there is something to put in it.
  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'agreed_additions', 'Agreed Additions', $BODY$The following were agreed between Kindred Vineyards and the Renter for this event:

{{agreed_items}}

Anything not listed here has not been agreed, and remains subject to Kindred's approval.$BODY$, 45, false, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'agreed_additions')`,

  // A proposal can be turned down, and a turned-down proposal needs a reason —
  // otherwise the next move is a guess. Declining is not withdrawing: the booking
  // stays live and the answer comes back to us to revise.
  `ALTER TABLE kindred_web.event_requests
     ADD COLUMN IF NOT EXISTS proposal_declined_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS proposal_decline_reason TEXT`,

  // ── A journal for every private event, and the ResOS step ──────────────────
  //
  // Craig: "We need to log a journal of all actions and make that journal available
  // for each event. If someone forgets to book resos, we could be screwed."
  //
  // Both halves of that are the same problem. The journal is the record of what was
  // done and by whom; the ResOS flag is the one action whose absence is invisible
  // until the day, when twenty people arrive and there are no tables. So it becomes
  // a step the board asks for rather than something somebody is supposed to remember.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_request_activity (
     id         BIGSERIAL PRIMARY KEY,
     company_id UUID NOT NULL,
     request_id UUID NOT NULL REFERENCES kindred_web.event_requests(id) ON DELETE CASCADE,
     action     TEXT NOT NULL,
     detail     TEXT,
     meta       JSONB,
     actor_id   UUID,
     actor_name TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS event_request_activity_by_request
     ON kindred_web.event_request_activity (request_id, created_at DESC)`,

  `ALTER TABLE kindred_web.event_requests
     ADD COLUMN IF NOT EXISTS resos_booked_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS resos_booked_by UUID,
     ADD COLUMN IF NOT EXISTS resos_reference TEXT`,

  // Who hears about what. One row per person per action, so somebody can take the
  // contract signings without also taking every new enquiry — a single "notify the
  // managers" list is how people end up muting the lot.
  `CREATE TABLE IF NOT EXISTS kindred_web.event_notify (
     company_id UUID NOT NULL,
     user_id    UUID NOT NULL,
     action     TEXT NOT NULL,
     PRIMARY KEY (company_id, user_id, action)
   )`,

  // ── How long a quote stands ────────────────────────────────────────────────
  // Craig: terms at time of request are good for 7 days and are secured at deposit.
  //
  // Both halves matter. Without the first, a quote from March binds us in October;
  // without the second, somebody who paid a deposit could find the price moved under
  // them. The window is a constant so it can change, and it is read from the FROZEN
  // constants, so a booking quoted under a 7-day window keeps it if the window is
  // later widened.
  `INSERT INTO kindred_web.event_contract_values (company_id, key, value, label, sort_order)
     SELECT c.id, 'quote_valid_days', '7', 'Quoted terms hold for this many days', 220 FROM companies c
      WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_values x
                         WHERE x.company_id = c.id AND x.key = 'quote_valid_days')`,

  `INSERT INTO kindred_web.event_contract_sections
     (company_id, key, title, body, sort_order, always_include, active)
   SELECT c.id, 'quote_validity', 'How Long These Terms Hold', $BODY$The figures above are the terms that applied when this enquiry was made on {{request_date}}.

They hold for {{quote_valid_days}} days from that date — until {{quote_valid_until}} — and are secured once the deposit is received. Kindred's rates and terms may change at any time; a booking already secured by a deposit is not affected.

If the deposit is not received by that date, or if the date, guest count, venue or times change, the event is re-quoted at the rates and terms current at that point.$BODY$, 35, true, true
     FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM kindred_web.event_contract_sections x
                       WHERE x.company_id = c.id AND x.key = 'quote_validity')`,

  // "Not a request" — the note was information, not something to rule on.
  //
  // Distinct from rejected, which means we considered it and said no. A birthday
  // mentioned in passing is neither, and lumping the two together would make the
  // record of what we declined untrue.
  `ALTER TABLE kindred_web.event_special_requests DROP CONSTRAINT IF EXISTS esr_status`,
  `ALTER TABLE kindred_web.event_special_requests ADD CONSTRAINT esr_status
     CHECK (status IN ('pending','approved','modified','rejected','dismissed'))`,

  // A reworded agreement is not an agreement until they have seen the rewording.
  //
  // "Agree with changes" is us answering a different question from the one asked —
  // they wanted noodles, we said noodles from your caterer. Treating that as settled
  // because WE settled it is how a contract ends up containing a term the customer
  // never accepted.
  `ALTER TABLE kindred_web.event_special_requests
     ADD COLUMN IF NOT EXISTS customer_accepted_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS customer_declined_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS customer_note TEXT`,

  // Per-person-per-hour charge for private events, and the flag that turns it on.
  //
  // Two columns rather than one, because a rate of NULL already means "this row
  // has no opinion" in the narrowest-match-wins resolution -- it cannot also
  // mean "off". An explicit flag lets a narrow row switch the model off again
  // for, say, a small daytime booking, which a nullable rate alone could not do.
  //
  // When the flag is on it REPLACES the minimum beer/wine purchase: the event is
  // charged head-count x hours x rate instead of being held to a bar minimum.
  // That substitution happens once, in resolveTerms, so the website quote, the
  // contract, the board total and the screen cannot disagree about it.
  `ALTER TABLE kindred_web.event_terms
     ADD COLUMN IF NOT EXISTS per_person_hour_cents integer`,
  `ALTER TABLE kindred_web.event_terms
     ADD COLUMN IF NOT EXISTS per_person_hourly boolean`,

  // "Card on file required" — modelled exactly like insurance_required:
  // nullable, so a row can decline to have an opinion and a broader row
  // decides, with false as the resolved default.
  `ALTER TABLE kindred_web.event_terms
     ADD COLUMN IF NOT EXISTS card_on_file_required boolean`,

  // Events that book through a ResOS "experience" instead of ordinary opening
  // hours. An experience is a separate product in ResOS with its own prepayment,
  // and it is NOT returned by the bookingFlow/times API our reservation picker
  // reads — ResOS exposes no experiences endpoint at all, so the picker cannot
  // see such an event's times and shows the guest a day with no evening slot.
  // An event using one therefore has to send people to ResOS's own page, and
  // this column holds that link.
  //
  // Full URL rather than a bare id: it is what staff already have in hand from
  // ResOS, and it carries the host with it. Its presence is also the signal that
  // this event books elsewhere — see reserveLink() on the website.
  //
  // `events` is a VIEW over events_all, so the column goes on the base table and
  // the view is replaced to carry it. Writing ALTER TABLE events here throws, and
  // a throwing migration aborts every migration after it.
  `ALTER TABLE events_all ADD COLUMN IF NOT EXISTS resos_experience_url TEXT`,
  `CREATE OR REPLACE VIEW events AS
     SELECT events_all.id, events_all.company_id, events_all.location_id, events_all.musician_id,
            events_all.title, events_all.description, events_all.start_at, events_all.end_at,
            events_all.all_day, events_all.cost, events_all.event_url, events_all.image_url,
            events_all.category, events_all.status, events_all.wp_event_id, events_all.wp_synced_at,
            events_all.source, events_all.reminder_week_sent_at, events_all.reminder_day_sent_at,
            events_all.created_by, events_all.created_at, events_all.updated_at,
            events_all.reminder_month_sent_at, events_all.internal_notes, events_all.social_image_url,
            events_all.slug, events_all.app_notify, events_all.announce_lead_days,
            events_all.publish_warned_at, events_all.fb_image_url, events_all.deleted_at,
            events_all.deleted_by, events_all.stage, events_all.submitted_at, events_all.submitted_by,
            events_all.review_notes, events_all.review_by, events_all.review_at,
            events_all.review_notified_at, events_all.approved_notified_at,
            events_all.sticky, events_all.resos_experience_url
       FROM events_all
      WHERE events_all.deleted_at IS NULL`,

  // Some events are booked somewhere other than our own picker: a ResOS
  // experience, a Square ticket link, whatever comes next. resos_experience_url
  // named one vendor and was immediately used for another — a Square link was
  // pasted into it, where it did nothing, because the code only recognised a
  // ResOS url. A per-vendor column would just repeat that next time.
  //
  // So: one column for "this event books here", and the code decides what the
  // link is by looking at it. Renaming would mean dropping and recreating the
  // events view, and a failed CREATE after a successful DROP leaves Team with
  // no events view at all — not worth it for a two-day-old column, so the new
  // one is added alongside and the old values are carried over.
  `ALTER TABLE events_all ADD COLUMN IF NOT EXISTS booking_url TEXT`,
  `UPDATE events_all SET booking_url = resos_experience_url
     WHERE booking_url IS NULL AND resos_experience_url IS NOT NULL`,
  `CREATE OR REPLACE VIEW events AS
     SELECT events_all.id, events_all.company_id, events_all.location_id, events_all.musician_id,
            events_all.title, events_all.description, events_all.start_at, events_all.end_at,
            events_all.all_day, events_all.cost, events_all.event_url, events_all.image_url,
            events_all.category, events_all.status, events_all.wp_event_id, events_all.wp_synced_at,
            events_all.source, events_all.reminder_week_sent_at, events_all.reminder_day_sent_at,
            events_all.created_by, events_all.created_at, events_all.updated_at,
            events_all.reminder_month_sent_at, events_all.internal_notes, events_all.social_image_url,
            events_all.slug, events_all.app_notify, events_all.announce_lead_days,
            events_all.publish_warned_at, events_all.fb_image_url, events_all.deleted_at,
            events_all.deleted_by, events_all.stage, events_all.submitted_at, events_all.submitted_by,
            events_all.review_notes, events_all.review_by, events_all.review_at,
            events_all.review_notified_at, events_all.approved_notified_at,
            events_all.sticky, events_all.resos_experience_url, events_all.booking_url
       FROM events_all
      WHERE events_all.deleted_at IS NULL`,
  // ── Talent self-service ──────────────────────────────────────────────────
  // A performer gets a short-lived link, fills in what we are missing, and the
  // result lands as a proposal for staff to accept. See docs/TALENT_SELF_SERVICE.md.
  //
  // Legal identity is kept apart from `name`, which is the booking name the
  // events, the website and Bandsintown all reference. A 1099 wants the legal
  // name, which is routinely different — hence the existing write_check_to.
  // Letting a performer edit `name` would detach the history behind their act.
  `ALTER TABLE musicians
     ADD COLUMN IF NOT EXISTS legal_first_name TEXT,
     ADD COLUMN IF NOT EXISTS legal_last_name  TEXT,
     ADD COLUMN IF NOT EXISTS business_name    TEXT,
     ADD COLUMN IF NOT EXISTS tax_entity       TEXT,
     ADD COLUMN IF NOT EXISTS instagram_url    TEXT,
     ADD COLUMN IF NOT EXISTS youtube_url      TEXT,
     ADD COLUMN IF NOT EXISTS facebook_url     TEXT,
     ADD COLUMN IF NOT EXISTS performer_notes  TEXT`,
  // Deliberately no taxpayer-ID column. A 1099 needs one, but a TIN in a web
  // form makes this app a store of government identifiers, with the encryption,
  // access control and retention duties that follow. It is collected by phone
  // alongside the bank details, and lives in the accounting system.
  `COMMENT ON COLUMN musicians.tax_entity IS 'individual | business — never the TIN itself'`,

  // The exact wording, kept so an acceptance can be read back verbatim rather
  // than reconstructed from whatever the template says today.
  `CREATE TABLE IF NOT EXISTS terms_versions (
     version        VARCHAR(40) PRIMARY KEY,
     company_id     UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     body_md        TEXT NOT NULL,
     effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
     created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  // Stores the version, not a copy of the text.
  `CREATE TABLE IF NOT EXISTS talent_terms_acceptances (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     musician_id   UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
     terms_version VARCHAR(40) NOT NULL REFERENCES terms_versions(version),
     accepted_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     channel       VARCHAR(12),
     submission_id UUID,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_tta_musician ON talent_terms_acceptances(musician_id, accepted_at DESC)`,

  // The token is hashed, never stored raw — same rule as service_tokens. It is
  // shown once, at send, and cannot be recovered afterwards.
  `CREATE TABLE IF NOT EXISTS talent_update_links (
     id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     musician_id  UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
     token_hash   TEXT NOT NULL UNIQUE,
     channel      VARCHAR(12) NOT NULL,
     sent_to      TEXT,
     sent_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     expires_at   TIMESTAMPTZ NOT NULL,
     opened_at    TIMESTAMPTZ,
     submitted_at TIMESTAMPTZ,
     revoked_at   TIMESTAMPTZ,
     created_by   UUID REFERENCES users(id) ON DELETE SET NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_tul_musician ON talent_update_links(musician_id, sent_at DESC)`,

  // Submissions are proposals. A 1099 address or legal name is something you
  // file against, so it does not get overwritten by whatever someone typed on
  // their phone without a human seeing the diff.
  `CREATE TABLE IF NOT EXISTS talent_submissions (
     id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id    UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
     musician_id   UUID NOT NULL REFERENCES musicians(id) ON DELETE CASCADE,
     link_id       UUID REFERENCES talent_update_links(id) ON DELETE SET NULL,
     payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
     status        VARCHAR(12) NOT NULL DEFAULT 'pending',
     terms_version VARCHAR(40),
     reviewed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
     reviewed_at   TIMESTAMPTZ,
     review_notes  TEXT,
     created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_ts_pending ON talent_submissions(status, created_at DESC)`,

  // A performer uploading their own photo. Counted on the link rather than the
  // musician so the cap resets when we send a fresh link, instead of locking
  // somebody out months later because of three bad attempts last season.
  `ALTER TABLE talent_update_links ADD COLUMN IF NOT EXISTS photo_count INTEGER NOT NULL DEFAULT 0`,

  // DJ. The column was described as "how big the act is", and a DJ is not a
  // size -- but a venue booking the night thinks in one list (solo, duo, band,
  // DJ) and splitting that across two fields to satisfy the original comment
  // would make the booker's job worse to make the schema tidier.
  `ALTER TABLE musicians DROP CONSTRAINT IF EXISTS musicians_act_type_valid`,
  `ALTER TABLE musicians ADD CONSTRAINT musicians_act_type_valid
     CHECK (act_type IS NULL OR act_type IN ('solo', 'duo', 'band', 'dj'))`,

  // Private Events became a capability. Back-fill the grant to exactly the
  // people who can reach it today.
  //
  // `requireManager` meant owner OR manager and nothing else -- not admin, not
  // marketing -- so that is what is granted here. Five people: Craig, Elisha,
  // Elaine, Jack, Macy.
  //
  // This has to land WITH the client change, not after it. The server still has
  // the legacy fallback and would let a manager through on their role alone, but
  // the client's `can()` has no fallback at all -- so without these rows the
  // menu entry and the route would vanish for people the API still admits.
  //
  // APPENDED AT THE END, which matters more here than it looks: versions are
  // this array's positions, so a migration inserted mid-array lands on a version
  // the database has already recorded and is skipped in silence, forever.
  // company_id is NOT NULL with no default, so it comes from the user's own row
  // -- leaving it out fails the whole migration on a not-null violation, and
  // granted_by stays NULL because no person granted this.
  `INSERT INTO user_capabilities (user_id, company_id, capability)
   SELECT id, company_id, 'events.private' FROM users WHERE role IN ('owner', 'manager')
   ON CONFLICT (user_id, capability) DO NOTHING`,

  // Freeze today's EFFECTIVE access into real grants, so deleting the legacy
  // role fallback takes nothing away from anybody.
  //
  // Until now `requireCapability` asked two questions: do you hold the grant,
  // and failing that, would your old ROLE have allowed it? The second question
  // is what has to go -- while it stands, revoking a capability from a manager
  // does nothing, so the permissions screen grants honestly and revokes
  // theatrically. But deleting it as-is would have taken 18 things from Elaine,
  // 14 from Jack, and locked four people out of the API completely.
  //
  // So: grant everyone everything they can already reach. After this the
  // fallback is dead weight rather than load-bearing, and revoking starts
  // working -- on a screen that can then be used deliberately, one person at a
  // time, instead of a silent cliff for five people at once.
  //
  // Two consequences, both intended and neither reversible by accident:
  //
  //  - Elaine and Jack become full managers on paper. Someone had unchecked
  //    boxes for them; that intention was never enforced, and this records
  //    reality rather than the intention. Narrowing them is now a deliberate
  //    act that will actually hold. Note it also hands Elaine `users.assist`
  //    explicitly -- the one capability in the fallback log, which she has been
  //    reaching since September regardless.
  //
  //  - Elizabeth, Ivan, Kayla and Nayeli get the member baseline. They were
  //    created AFTER the capability conversion and no creation path ever
  //    granted anything (see lib/provisionUser.js, which fixes the cause), so
  //    they have been logging in to an empty sidebar. The API let them in on
  //    the fallback; the client's can() has no fallback at all.
  //
  // The role table below is a FROZEN COPY of LEGACY_ROLE_GRANTS as it stands
  // today, written out in full on purpose. A migration that imported the live
  // map would silently change meaning the next time that map was edited, which
  // is the one thing a migration must never do.
  `INSERT INTO user_capabilities (user_id, company_id, capability)
   SELECT u.id, u.company_id, cap
     FROM users u
     JOIN (VALUES
       ('member', ARRAY['crew.profile', 'kitchen.shopping', 'policies.read', 'tasks.own']),
       ('manager', ARRAY['ai.use', 'announcements.manage', 'betty.use', 'crew.profile', 'dashboard.view', 'events.private', 'gateway.use', 'groundcontrol.use', 'kindredapp.manage', 'kitchen.catalog', 'kitchen.ingredients', 'kitchen.inventory', 'kitchen.receipts', 'kitchen.receipts.scan', 'kitchen.recipes', 'kitchen.settings', 'kitchen.shopping', 'marketing.campaigns', 'marketing.events', 'marketing.hours', 'marketing.loyalty', 'marketing.media', 'marketing.website', 'policies.read', 'reports.operational', 'reports.scheduled', 'scheduling.manage', 'skynet.view', 'sms.send', 'tasks.manage', 'tasks.own', 'tastingroom.menus', 'tastingroom.reservations', 'users.assist', 'wine.inventory', 'wine.lines', 'wine.products', 'wine.reports']),
       ('admin', ARRAY['ai.use', 'announcements.manage', 'betty.use', 'crew.profile', 'dashboard.view', 'events.private', 'gateway.use', 'groundcontrol.use', 'kindredapp.manage', 'kitchen.catalog', 'kitchen.ingredients', 'kitchen.inventory', 'kitchen.receipts', 'kitchen.receipts.scan', 'kitchen.recipes', 'kitchen.settings', 'kitchen.shopping', 'marketing.campaigns', 'marketing.events', 'marketing.hours', 'marketing.loyalty', 'marketing.media', 'marketing.website', 'policies.read', 'reports.operational', 'reports.scheduled', 'scheduling.manage', 'skynet.view', 'sms.send', 'tasks.manage', 'tasks.own', 'tastingroom.menus', 'tastingroom.reservations', 'users.assist', 'wine.inventory', 'wine.lines', 'wine.products', 'wine.reports']),
       ('marketing', ARRAY['ai.use', 'announcements.manage', 'crew.profile', 'kindredapp.manage', 'kitchen.shopping', 'marketing.campaigns', 'marketing.events', 'marketing.hours', 'marketing.loyalty', 'marketing.media', 'marketing.website', 'policies.read', 'reports.scheduled', 'tasks.own']),
       ('owner', ARRAY['ai.use', 'announcements.manage', 'betty.use', 'crew.profile', 'dashboard.view', 'events.private', 'gateway.use', 'groundcontrol.use', 'kindredapp.manage', 'kitchen.catalog', 'kitchen.ingredients', 'kitchen.inventory', 'kitchen.receipt_sources', 'kitchen.receipts', 'kitchen.receipts.scan', 'kitchen.recipes', 'kitchen.settings', 'kitchen.shopping', 'marketing.campaigns', 'marketing.events', 'marketing.hours', 'marketing.loyalty', 'marketing.media', 'marketing.website', 'policies.read', 'reports.operational', 'reports.scheduled', 'scheduling.manage', 'skynet.view', 'sms.send', 'tasks.manage', 'tasks.own', 'tastingroom.menus', 'tastingroom.reservations', 'users.assist', 'users.manage', 'wine.inventory', 'wine.lines', 'wine.products', 'wine.reports']),
       ('inventory', ARRAY['crew.profile', 'kitchen.inventory', 'kitchen.shopping', 'policies.read', 'tasks.own', 'wine.inventory', 'wine.reports']),
       ('schedule', ARRAY['crew.profile', 'kitchen.shopping', 'marketing.events', 'policies.read', 'scheduling.manage', 'tasks.own']),
       ('gc', ARRAY['crew.profile', 'groundcontrol.use', 'kitchen.shopping', 'policies.read', 'tasks.own'])
     ) AS r(role, caps) ON r.role = u.role
     CROSS JOIN LATERAL UNNEST(r.caps) AS cap
   ON CONFLICT (user_id, capability) DO NOTHING`,

  // The legacy roles are retired. `inventory` was the only one anybody held --
  // Tristan and Zoe -- and it stopped meaning anything when requireInventoryAccess
  // was deleted and the fallback went with it. They keep all seven of their
  // explicit grants; only the label on the row changes, so `isCustomized` can
  // finally tell the truth about them (seven grants against a baseline of four).
  //
  // `schedule` and `gc` are here for completeness. Nobody holds either.
  //
  // The client gate that made this unsafe is fixed in the same commit:
  // FoodLayout read `user.role === 'inventory'` to show Shopping Lists, so this
  // UPDATE on its own would have taken that tab away from exactly the two people
  // it is supposed to leave alone.
  `UPDATE users SET role = 'member' WHERE role IN ('inventory', 'schedule', 'gc')`,
  // RSVP read-back from Eventbrite. Appended, never inserted: `version` in this
  // runner is the array index + 1, so putting a statement in the middle would
  // renumber every migration after it and re-run them against a live schema.
  `ALTER TABLE eventbrite_event_posts
     ADD COLUMN IF NOT EXISTS rsvp_count     INTEGER,
     ADD COLUMN IF NOT EXISTS rsvp_capacity  INTEGER,
     ADD COLUMN IF NOT EXISTS rsvp_synced_at TIMESTAMPTZ`,

  // Two ticket prices. `cost` keeps its name in the database -- it is read by
  // the feeds, the app, the website payload and a dozen queries, and renaming a
  // live column to improve a form label would be a poor trade. The FORM calls it
  // "Ticket Price"; club_cost is the members' price beside it.
  `ALTER TABLE events_all ADD COLUMN IF NOT EXISTS club_cost NUMERIC`,
  // events is a view over events_all. CREATE OR REPLACE VIEW accepts new columns
  // only at the END of the select list, so club_cost is appended rather than
  // placed next to cost where it would read better.
  `CREATE OR REPLACE VIEW events AS
     SELECT events_all.id, events_all.company_id, events_all.location_id, events_all.musician_id,
            events_all.title, events_all.description, events_all.start_at, events_all.end_at,
            events_all.all_day, events_all.cost, events_all.event_url, events_all.image_url,
            events_all.category, events_all.status, events_all.wp_event_id, events_all.wp_synced_at,
            events_all.source, events_all.reminder_week_sent_at, events_all.reminder_day_sent_at,
            events_all.created_by, events_all.created_at, events_all.updated_at,
            events_all.reminder_month_sent_at, events_all.internal_notes, events_all.social_image_url,
            events_all.slug, events_all.app_notify, events_all.announce_lead_days,
            events_all.publish_warned_at, events_all.fb_image_url, events_all.deleted_at,
            events_all.deleted_by, events_all.stage, events_all.submitted_at, events_all.submitted_by,
            events_all.review_notes, events_all.review_by, events_all.review_at,
            events_all.review_notified_at, events_all.approved_notified_at, events_all.sticky,
            events_all.resos_experience_url, events_all.booking_url, events_all.club_cost
       FROM events_all
      WHERE events_all.deleted_at IS NULL`,

  // Remembering which image we pushed is what lets an update tell "the artwork
  // changed" from "the artwork is the same". Without it a refresh either
  // re-uploads every time or never replaces a stale picture.
  `ALTER TABLE eventbrite_event_posts ADD COLUMN IF NOT EXISTS image_source_url TEXT`,


  // The wine menu puts the SAME wine on two sides: Paso a Paso is a $9 glass
  // pour on the tasting side and a $26 bottle on the bottle side. One row per
  // (menu, product) could not express that, so the key gains the section.
  //
  // Widening a UNIQUE is backward compatible -- every existing row stays unique
  // under the longer key -- so creek, winery and tasting are untouched.
  `ALTER TABLE menu_wines DROP CONSTRAINT IF EXISTS menu_wines_company_id_menu_key_product_id_key`,
  `CREATE UNIQUE INDEX IF NOT EXISTS menu_wines_company_menu_product_section_key
     ON menu_wines(company_id, menu_key, product_id, section)`,

  // A lot that went back to barrel and later came back. `unbottled_on` could
  // say it left; nothing could say it returned, so `exclude_from_abc` stayed on
  // for good and the bottles were struck from every count from then on -- a
  // phantom loss the size of the run, every month, for as long as the wine sat
  // on the shelf. 24 Into the Mystic: unbottled 2026-08-26, rebottled
  // 2026-09-02, and 772 of its bottles were still being deleted in November.
  `ALTER TABLE vintly.projects ADD COLUMN IF NOT EXISTS rebottled_on DATE`,

  // ── 833–854: RESERVED for the Projects work (not yet on main) ───────────────
  // Versions are this array's positions. The shared database already recorded
  // 833–854 from the Projects branch (projects, project_templates, event_tasks
  // columns, the Event template) when it ran locally, and 855–857 below were
  // applied right after. Each slot here is a no-op that holds the numbering so
  // 855–857 mean the same thing in code as in the database, and so the next
  // migration appended on main lands on 858 rather than on a version already
  // recorded and skipped in silence. When Projects merges, its 22 entries
  // REPLACE these 22 placeholders, one for one, in order.
  `SELECT 1 /* 833: reserved for Projects */`,
  `SELECT 1 /* 834: reserved for Projects */`,
  `SELECT 1 /* 835: reserved for Projects */`,
  `SELECT 1 /* 836: reserved for Projects */`,
  `SELECT 1 /* 837: reserved for Projects */`,
  `SELECT 1 /* 838: reserved for Projects */`,
  `SELECT 1 /* 839: reserved for Projects */`,
  `SELECT 1 /* 840: reserved for Projects */`,
  `SELECT 1 /* 841: reserved for Projects */`,
  `SELECT 1 /* 842: reserved for Projects */`,
  `SELECT 1 /* 843: reserved for Projects */`,
  `SELECT 1 /* 844: reserved for Projects */`,
  `SELECT 1 /* 845: reserved for Projects */`,
  `SELECT 1 /* 846: reserved for Projects */`,
  `SELECT 1 /* 847: reserved for Projects */`,
  `SELECT 1 /* 848: reserved for Projects */`,
  `SELECT 1 /* 849: reserved for Projects */`,
  `SELECT 1 /* 850: reserved for Projects */`,
  `SELECT 1 /* 851: reserved for Projects */`,
  `SELECT 1 /* 852: reserved for Projects */`,
  `SELECT 1 /* 853: reserved for Projects */`,
  `SELECT 1 /* 854: reserved for Projects */`,

  // ── 855+: Area winery sales (other wineries' public ABC reports) ───────────
  // Every Idaho beer/wine licensee files the same monthly report we do, and the
  // ISP publishes them at apps.isp.idaho.gov/AbcReporting. This holds the WINE
  // column of the ones we track, one row per organization per month, loaded by
  // scripts/import-abc-market.mjs. Public data; company_id is who tracks it.
  //
  // Keyed on the organization rather than a license because one report can
  // cover several licenses: Fujishin files ONE report for Fujishin Estate
  // (34246) and Free Dog Wines (8371) together, so license_ids is an array and
  // the figures are the combined operation. Re-importing a month overwrites it
  // (an amended report replaces the original).
  `CREATE TABLE IF NOT EXISTS abc_market_reports (
     id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     company_id                 UUID NOT NULL,
     organization               TEXT NOT NULL,
     license_ids                INTEGER[] NOT NULL,
     period_month               DATE NOT NULL,
     isp_report_id              BIGINT NOT NULL,
     submitted_on               DATE,
     beginning_inventory        NUMERIC(12,2) NOT NULL DEFAULT 0,
     purchases                  NUMERIC(12,2) NOT NULL DEFAULT 0,
     production                 NUMERIC(12,2) NOT NULL DEFAULT 0,
     spoilage_samples           NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_instate_wholesale    NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_outofstate_wholesale NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_retail               NUMERIC(12,2) NOT NULL DEFAULT 0,
     sales_consumers            NUMERIC(12,2) NOT NULL DEFAULT 0,
     returned_product           NUMERIC(12,2) NOT NULL DEFAULT 0,
     ending_inventory           NUMERIC(12,2) NOT NULL DEFAULT 0,
     fetched_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     UNIQUE (company_id, organization, period_month)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_abc_market_reports_company_month
     ON abc_market_reports(company_id, period_month DESC)`,

  // wine.market is in the manager/admin/owner presets (OPERATIONAL), but a
  // preset only stamps NEW assignments -- today's owners and managers need the
  // row written. Owner OR manager, nobody else, as asked. Appended at the end:
  // versions are array positions.
  `INSERT INTO user_capabilities (user_id, company_id, capability)
   SELECT id, company_id, 'wine.market' FROM users
    WHERE role IN ('owner', 'manager') AND deleted_at IS NULL
   ON CONFLICT (user_id, capability) DO NOTHING`,

];

export async function runMigrations() {
  const schema = process.env.DB_SCHEMA || 'teamtask_hub';

  // Ensure the tracking table exists (always safe to run)
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER     PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Find which versions are already applied
  const applied = await query(`SELECT version FROM schema_migrations ORDER BY version`);
  const appliedSet = new Set(applied.rows.map((r) => r.version));

  let ran = 0;
  for (let i = 0; i < MIGRATIONS.length; i++) {
    const version = i + 1;
    if (appliedSet.has(version)) continue; // already applied — skip

    try {
      await query(MIGRATIONS[i]);
      await query(`INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING`, [version]);
      console.log(`  Migration ${version} applied.`);
      ran++;
    } catch (err) {
      console.error(`  Migration ${version} failed:`, err.message);
      throw err;
    }
  }

  if (ran === 0) {
    console.log('Migrations: schema is up to date.');
  } else {
    console.log(`Migrations: ${ran} applied.`);
  }
}

// Allow running directly: node scripts/run-migrations.js
if (process.argv[1]?.endsWith('run-migrations.js')) {
  runMigrations().then(() => process.exit(0)).catch(() => process.exit(1));
}
