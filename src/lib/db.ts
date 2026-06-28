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

// ---- Products ----
export async function listProducts(db: D1Database): Promise<Product[]> {
  const rs = await db.prepare('SELECT * FROM products ORDER BY sort, sku').all();
  return (rs.results ?? []) as unknown as Product[];
}

export async function getProduct(db: D1Database, sku: string): Promise<Product | null> {
  const r = await db.prepare('SELECT * FROM products WHERE sku = ?').bind(sku).first();
  return (r as unknown as Product) ?? null;
}

export async function upsertProduct(db: D1Database, p: Partial<Product> & { sku: string }): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO products (sku, name_en, name_zh, name_ja, usd, img, active, sort, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sku) DO UPDATE SET
         name_en=excluded.name_en, name_zh=excluded.name_zh, name_ja=excluded.name_ja,
         usd=excluded.usd, img=excluded.img, active=excluded.active, sort=excluded.sort,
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
