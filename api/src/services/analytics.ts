/**
 * Analytics service -- centralised KPI queries.
 *
 * Each function receives a pg Pool and, where applicable, a date window.
 * Return shape is always { value, unit?, breakdown? } or a typed variant.
 *
 * MRR trend methodology: we recompute MRR for each day in the window by
 * summing subscriptions that were active on that day (started_at <= day end
 * AND (cancelled_at IS NULL OR cancelled_at > day end)). This is a point-
 * in-time snapshot scan, not a stored time-series. For ISP scale it is fast
 * enough; if row counts grow past ~100k subscriptions, add a materialised view.
 */

import type { Pool } from "pg";

export interface DateWindow {
  from: Date;
  to: Date;
}

function defaultWindow(): DateWindow {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 30);
  return { from, to };
}

export async function mrr(db: Pool): Promise<{ value: number }> {
  const r = await db.query<{ mrr_cents: string }>(`
    SELECT COALESCE(SUM(
      CASE p.billing_period
        WHEN 'monthly' THEN COALESCE(s.override_price_cents, p.price_cents)
        WHEN 'annual'  THEN COALESCE(s.override_price_cents, p.price_cents) / 12
        ELSE 0
      END
    ), 0) AS mrr_cents
    FROM subscription s
    JOIN product p ON p.id = s.product_id
    WHERE s.status = 'active'
  `);
  return { value: Number(r.rows[0].mrr_cents) };
}

export async function activeCustomers(db: Pool): Promise<{ value: number }> {
  const r = await db.query<{ cnt: string }>(
    "SELECT COUNT(*) AS cnt FROM account WHERE status = 'active'",
  );
  return { value: Number(r.rows[0].cnt) };
}

export async function arpu(db: Pool): Promise<{ value: number }> {
  const [m, a] = await Promise.all([mrr(db), activeCustomers(db)]);
  if (a.value === 0) return { value: 0 };
  return { value: Math.round(m.value / a.value) };
}

export async function churnRate(
  db: Pool,
  window?: DateWindow,
): Promise<{ value: number }> {
  const { from, to } = window ?? defaultWindow();
  const r = await db.query<{ cancelled: string; active_at_start: string }>(`
    SELECT
      (SELECT COUNT(*) FROM account
        WHERE cancelled_at >= $1 AND cancelled_at <= $2) AS cancelled,
      (SELECT COUNT(*) FROM account
        WHERE status != 'lead'
          AND created_at < $1
          AND (cancelled_at IS NULL OR cancelled_at > $1)) AS active_at_start
  `, [from, to]);
  const cancelled = Number(r.rows[0].cancelled);
  const base = Number(r.rows[0].active_at_start);
  if (base === 0) return { value: 0 };
  return { value: cancelled / base };
}

export async function slaHitRate(
  db: Pool,
  window?: DateWindow,
): Promise<{ value: number }> {
  const { from, to } = window ?? defaultWindow();
  const r = await db.query<{ hit: string; total: string }>(`
    SELECT
      COUNT(*) FILTER (WHERE resolved_at <= sla_resolution_due) AS hit,
      COUNT(*) AS total
    FROM ticket
    WHERE status IN ('resolved', 'closed')
      AND resolved_at >= $1
      AND resolved_at <= $2
  `, [from, to]);
  const total = Number(r.rows[0].total);
  if (total === 0) return { value: 0 };
  return { value: Number(r.rows[0].hit) / total };
}

export async function dunningConversion(
  db: Pool,
  window?: DateWindow,
): Promise<{ value: number }> {
  const { from, to } = window ?? defaultWindow();
  const r = await db.query<{ paid: string; total: string }>(`
    SELECT
      COUNT(*) FILTER (WHERE resolution = 'paid') AS paid,
      COUNT(*) AS total
    FROM dunning_run
    WHERE status = 'completed'
      AND resolved_at >= $1
      AND resolved_at <= $2
  `, [from, to]);
  const total = Number(r.rows[0].total);
  if (total === 0) return { value: 0 };
  return { value: Number(r.rows[0].paid) / total };
}

export async function daysToActivate(
  db: Pool,
  window?: DateWindow,
): Promise<{ value: number }> {
  const { from, to } = window ?? defaultWindow();
  const r = await db.query<{ avg_days: string | null }>(`
    SELECT AVG(
      EXTRACT(EPOCH FROM (resolved_at - started_at)) / 86400.0
    ) AS avg_days
    FROM provisioning_run
    WHERE resolution = 'activated'
      AND resolved_at >= $1
      AND resolved_at <= $2
  `, [from, to]);
  return { value: r.rows[0].avg_days != null ? Number(r.rows[0].avg_days) : 0 };
}

export async function dispatchCompletionRate(
  db: Pool,
  window?: DateWindow,
): Promise<{ value: number }> {
  const { from, to } = window ?? defaultWindow();
  const r = await db.query<{ completed: string; total: string }>(`
    SELECT
      COUNT(*) FILTER (WHERE status = 'completed') AS completed,
      COUNT(*) AS total
    FROM dispatch_assignment
    WHERE created_at >= $1
      AND created_at <= $2
      AND status NOT IN ('scheduled', 'en_route', 'on_site')
  `, [from, to]);
  const total = Number(r.rows[0].total);
  if (total === 0) return { value: 0 };
  return { value: Number(r.rows[0].completed) / total };
}

export interface OpenTicketsByPriority {
  urgent: number;
  high: number;
  normal: number;
  low: number;
}

export async function openTicketsByPriority(
  db: Pool,
): Promise<OpenTicketsByPriority> {
  const r = await db.query<{ priority: string; cnt: string }>(`
    SELECT priority, COUNT(*) AS cnt
    FROM ticket
    WHERE status NOT IN ('resolved', 'closed')
    GROUP BY priority
  `);
  const out: OpenTicketsByPriority = { urgent: 0, high: 0, normal: 0, low: 0 };
  for (const row of r.rows) {
    const p = row.priority as keyof OpenTicketsByPriority;
    if (p in out) out[p] = Number(row.cnt);
  }
  return out;
}

export interface MrrTrendPoint {
  date: string;
  mrr_cents: number;
}

export async function mrrTrend(
  db: Pool,
  opts: { days: number },
): Promise<MrrTrendPoint[]> {
  const days = Math.min(opts.days, 365);
  const r = await db.query<{ d: string; mrr_cents: string }>(`
    WITH days AS (
      SELECT generate_series(
        (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::date,
        CURRENT_DATE,
        '1 day'
      )::date AS d
    )
    SELECT
      d::text AS d,
      COALESCE(SUM(
        CASE p.billing_period
          WHEN 'monthly' THEN COALESCE(s.override_price_cents, p.price_cents)
          WHEN 'annual'  THEN COALESCE(s.override_price_cents, p.price_cents) / 12
          ELSE 0
        END
      ), 0) AS mrr_cents
    FROM days
    LEFT JOIN subscription s
      ON s.status = 'active'
      AND s.started_at::date <= d
      AND (s.cancelled_at IS NULL OR s.cancelled_at::date > d)
    LEFT JOIN product p ON p.id = s.product_id
    GROUP BY d
    ORDER BY d
  `, [days]);
  return r.rows.map((row) => ({
    date: row.d,
    mrr_cents: Number(row.mrr_cents),
  }));
}

export interface TicketVolumePoint {
  date: string;
  opened: number;
  resolved: number;
}

export async function ticketVolumeTrend(
  db: Pool,
  opts: { days: number },
): Promise<TicketVolumePoint[]> {
  const days = Math.min(opts.days, 365);
  const r = await db.query<{ d: string; opened: string; resolved: string }>(`
    WITH days AS (
      SELECT generate_series(
        (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::date,
        CURRENT_DATE,
        '1 day'
      )::date AS d
    )
    SELECT
      d::text AS d,
      COALESCE(SUM(CASE WHEN t.opened_at::date = d THEN 1 ELSE 0 END), 0) AS opened,
      COALESCE(SUM(CASE WHEN t.resolved_at::date = d THEN 1 ELSE 0 END), 0) AS resolved
    FROM days
    LEFT JOIN ticket t ON t.opened_at::date = d OR t.resolved_at::date = d
    GROUP BY d
    ORDER BY d
  `, [days]);
  return r.rows.map((row) => ({
    date: row.d,
    opened: Number(row.opened),
    resolved: Number(row.resolved),
  }));
}
