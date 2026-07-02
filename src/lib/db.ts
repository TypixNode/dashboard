// Data access for the dashboard against the shared typixnode-orders D1.

export interface Product {
  sku: string;
  name_en: string;
  name_zh: string;
  name_ja: string;
  usd: number;
  img: string | null;
  active: number;
  sort: number;
  /** Limited-time sale price (whole USD). null = no promo. Must be < usd to apply. */
  promo_usd: number | null;
  /** ISO 8601 datetime the promo ends (UTC). null = no expiry (still needs promo_usd). */
  promo_ends: string | null;
  updated_at: string | null;
}

export interface Order {
  id: string;
  provider: string | null;
  status: string;
  email: string | null;
  customer_name: string | null;
  amount_total: number;
  currency: string;
  items: string;
  shipping: string | null;
  created_at: string;
  paid_at: string | null;
  shipping_status: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  shipped_at: string | null;
}

// ---- Product options (configurable SKUs: deltas live in D1, not hard-coded) ----
export interface OptionValueRow {
  product_sku: string;
  group_key: string;
  value_key: string;
  group_label_en: string;
  group_label_zh: string;
  group_label_ja: string;
  label_en: string;
  label_zh: string;
  label_ja: string;
  delta_usd: number;
  note_en: string | null;
  note_zh: string | null;
  note_ja: string | null;
  required: number;
  is_default: number;
  sort: number;
  active: number;
  updated_at: string | null;
}

export async function listOptionValues(db: D1Database, sku?: string): Promise<OptionValueRow[]> {
  const q = sku
    ? db.prepare('SELECT * FROM product_option_values WHERE product_sku = ? ORDER BY group_key, sort, value_key').bind(sku)
    : db.prepare('SELECT * FROM product_option_values ORDER BY product_sku, group_key, sort, value_key');
  const rs = await q.all();
  return (rs.results ?? []) as unknown as OptionValueRow[];
}

export async function upsertOptionValue(
  db: D1Database,
  r: Partial<OptionValueRow> & { product_sku: string; group_key: string; value_key: string }
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO product_option_values
        (product_sku, group_key, value_key,
         group_label_en, group_label_zh, group_label_ja,
         label_en, label_zh, label_ja, delta_usd,
         note_en, note_zh, note_ja, required, is_default, sort, active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(product_sku, group_key, value_key) DO UPDATE SET
         group_label_en=excluded.group_label_en, group_label_zh=excluded.group_label_zh, group_label_ja=excluded.group_label_ja,
         label_en=excluded.label_en, label_zh=excluded.label_zh, label_ja=excluded.label_ja,
         delta_usd=excluded.delta_usd,
         note_en=excluded.note_en, note_zh=excluded.note_zh, note_ja=excluded.note_ja,
         required=excluded.required, is_default=excluded.is_default, sort=excluded.sort,
         active=excluded.active, updated_at=excluded.updated_at`
    )
    .bind(
      r.product_sku,
      r.group_key,
      r.value_key,
      r.group_label_en ?? '',
      r.group_label_zh ?? '',
      r.group_label_ja ?? '',
      r.label_en ?? '',
      r.label_zh ?? '',
      r.label_ja ?? '',
      Math.floor(Number(r.delta_usd) || 0),
      r.note_en || null,
      r.note_zh || null,
      r.note_ja || null,
      r.required ? 1 : 0,
      r.is_default ? 1 : 0,
      Math.floor(Number(r.sort) || 0),
      r.active ? 1 : 0,
      now
    )
    .run();
  // A group has exactly one default: clear the flag on the other rows of this group.
  if (r.is_default) {
    await db
      .prepare(
        `UPDATE product_option_values SET is_default = 0, updated_at = ?
          WHERE product_sku = ? AND group_key = ? AND value_key != ?`
      )
      .bind(now, r.product_sku, r.group_key, r.value_key)
      .run();
  }
}

export async function setOptionActive(
  db: D1Database,
  sku: string,
  groupKey: string,
  valueKey: string,
  active: boolean
): Promise<void> {
  await db
    .prepare(
      `UPDATE product_option_values SET active = ?, updated_at = ?
        WHERE product_sku = ? AND group_key = ? AND value_key = ?`
    )
    .bind(active ? 1 : 0, new Date().toISOString(), sku, groupKey, valueKey)
    .run();
}

// ---- Products ----
export async function listProducts(db: D1Database): Promise<Product[]> {
  const rs = await db.prepare('SELECT * FROM products ORDER BY sort, sku').all();
  return (rs.results ?? []) as unknown as Product[];
}

/** One "base + delta = total" preview line for a configurable product's option. */
export interface PriceAdditionRow {
  group_key: string;
  value_key: string;
  label_zh: string;
  delta_usd: number;
  total_usd: number; // base (products.usd) + delta_usd
  is_default: number;
  active: number;
}

/**
 * For each product SKU, the additive price previews derived from its
 * product_option_values: base price + each option's delta = combined total
 * (e.g. typixdeck 119 + CM0 40 = 159). Used by the dashboard product table to
 * SHOW the addition instead of carrying CM0/CM4/CM5 as separate SKUs.
 * Returns a map sku -> rows[]; SKUs without options are absent from the map.
 */
export async function listPriceAdditions(
  db: D1Database
): Promise<Record<string, PriceAdditionRow[]>> {
  const rs = await db
    .prepare(
      `SELECT pov.product_sku, pov.group_key, pov.value_key, pov.label_zh,
              pov.delta_usd, pov.is_default, pov.active,
              (p.usd + pov.delta_usd) AS total_usd
         FROM product_option_values pov
         JOIN products p ON p.sku = pov.product_sku
        ORDER BY pov.product_sku, pov.group_key, pov.sort, pov.value_key`
    )
    .all();
  const rows = (rs.results ?? []) as unknown as Array<PriceAdditionRow & { product_sku: string }>;
  const map: Record<string, PriceAdditionRow[]> = {};
  for (const r of rows) {
    (map[r.product_sku] ||= []).push({
      group_key: r.group_key,
      value_key: r.value_key,
      label_zh: r.label_zh,
      delta_usd: Number(r.delta_usd) || 0,
      total_usd: Number(r.total_usd) || 0,
      is_default: r.is_default,
      active: r.active,
    });
  }
  return map;
}

export async function getProduct(db: D1Database, sku: string): Promise<Product | null> {
  const r = await db.prepare('SELECT * FROM products WHERE sku = ?').bind(sku).first();
  return (r as unknown as Product) ?? null;
}

export async function upsertProduct(db: D1Database, p: Partial<Product> & { sku: string }): Promise<void> {
  const now = new Date().toISOString();
  // Promo is optional: a positive sale price (< base is enforced downstream by
  // catalog.ts) and an optional ISO end datetime. Empty / non-positive -> no promo.
  const promoUsd = p.promo_usd != null && Number(p.promo_usd) > 0 ? Math.floor(Number(p.promo_usd)) : null;
  const promoEnds = p.promo_ends ? String(p.promo_ends) : null;
  await db
    .prepare(
      `INSERT INTO products (sku, name_en, name_zh, name_ja, usd, img, active, sort, promo_usd, promo_ends, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sku) DO UPDATE SET
         name_en=excluded.name_en, name_zh=excluded.name_zh, name_ja=excluded.name_ja,
         usd=excluded.usd, img=excluded.img, active=excluded.active, sort=excluded.sort,
         promo_usd=excluded.promo_usd, promo_ends=excluded.promo_ends,
         updated_at=excluded.updated_at`
    )
    .bind(
      p.sku,
      p.name_en ?? '',
      p.name_zh ?? '',
      p.name_ja ?? '',
      Math.max(0, Math.floor(Number(p.usd) || 0)),
      p.img ?? null,
      p.active ? 1 : 0,
      Math.floor(Number(p.sort) || 0),
      promoUsd,
      promoEnds,
      now
    )
    .run();
}

export async function setProductActive(db: D1Database, sku: string, active: boolean): Promise<void> {
  await db.prepare('UPDATE products SET active = ?, updated_at = ? WHERE sku = ?')
    .bind(active ? 1 : 0, new Date().toISOString(), sku).run();
}

// ---- Orders ----
/** Paid orders not yet shipped (the fulfilment queue). */
export async function listToShip(db: D1Database): Promise<Order[]> {
  const rs = await db
    .prepare(
      `SELECT * FROM orders
       WHERE status = 'paid'
         AND (shipping_status IS NULL OR shipping_status NOT IN ('shipped','delivered'))
       ORDER BY paid_at ASC`
    )
    .all();
  return (rs.results ?? []) as unknown as Order[];
}

export async function listRecentPaid(db: D1Database, limit = 50): Promise<Order[]> {
  const rs = await db
    .prepare(`SELECT * FROM orders WHERE status = 'paid' ORDER BY paid_at DESC LIMIT ?`)
    .bind(limit)
    .all();
  return (rs.results ?? []) as unknown as Order[];
}

export async function markShipped(
  db: D1Database,
  orderId: string,
  carrier: string,
  trackingNumber: string,
  trackingUrl: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE orders
         SET shipping_status = 'shipped', tracking_carrier = ?, tracking_number = ?,
             tracking_url = ?, shipped_at = ?
       WHERE id = ?`
    )
    .bind(carrier || null, trackingNumber || null, trackingUrl || null, new Date().toISOString(), orderId)
    .run();
}

// ---- Revenue stats ----
export interface RevenueStats {
  totalCents: number;
  weekCents: number;
  monthCents: number;
  totalCount: number;
}

export async function revenueStats(db: D1Database, nowIso: string): Promise<RevenueStats> {
  const now = new Date(nowIso);
  const weekAgo = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const monthAgo = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const total = await db
    .prepare(`SELECT COALESCE(SUM(amount_total),0) c, COUNT(*) n FROM orders WHERE status='paid'`)
    .first<{ c: number; n: number }>();
  const week = await db
    .prepare(`SELECT COALESCE(SUM(amount_total),0) c FROM orders WHERE status='paid' AND paid_at >= ?`)
    .bind(weekAgo)
    .first<{ c: number }>();
  const month = await db
    .prepare(`SELECT COALESCE(SUM(amount_total),0) c FROM orders WHERE status='paid' AND paid_at >= ?`)
    .bind(monthAgo)
    .first<{ c: number }>();
  return {
    totalCents: total?.c ?? 0,
    totalCount: total?.n ?? 0,
    weekCents: week?.c ?? 0,
    monthCents: month?.c ?? 0,
  };
}
