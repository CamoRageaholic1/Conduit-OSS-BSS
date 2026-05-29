import type { Pool } from "pg";

export interface DateWindow {
  from: Date;
  to: Date;
}

export interface MonthWindow {
  year: number;
  month: number;
}

export interface ReportMeta {
  generated_at: string;
}

export interface MonthlyPnlResult {
  metadata: ReportMeta & { year: number; month: number };
  rows: [{
    revenue_cents: number;
    refunds_cents: number;
    net_revenue_cents: number;
    dunning_loss_cents: number;
  }];
}

export interface ArAgingRow {
  account_id: string;
  account_number: string;
  customer_name: string;
  invoice_id: string;
  invoice_number: string;
  balance_cents: number;
  days_overdue: number;
  bucket: "current" | "31-60" | "61-90" | "91+";
}

export interface ArAgingResult {
  metadata: ReportMeta & { as_of: string };
  rows: ArAgingRow[];
}

export interface DunningConversionRow {
  month: string;
  paid_count: number;
  abandoned_count: number;
  conversion_pct: number;
}

export interface DunningConversionResult {
  metadata: ReportMeta & { from: string; to: string };
  rows: DunningConversionRow[];
}

export interface DaysToActivateRow {
  account_id: string;
  account_number: string;
  started_at: string;
  completed_at: string;
  days_elapsed: number;
  resolution: string;
}

export interface DaysToActivateSummary {
  avg_days: number;
  median_days: number;
  p95_days: number;
  total_count: number;
}

export interface DaysToActivateResult {
  metadata: ReportMeta & { from: string; to: string };
  rows: DaysToActivateRow[];
  summary: DaysToActivateSummary;
}

export interface DispatchByTechRow {
  technician_id: string;
  name: string;
  employee_number: string;
  scheduled_count: number;
  completed_count: number;
  no_show_count: number;
  cancelled_count: number;
  completion_pct: number;
  avg_duration_minutes: number;
}

export interface DispatchByTechResult {
  metadata: ReportMeta & { from: string; to: string };
  rows: DispatchByTechRow[];
}

function windowStart(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
}

function windowEnd(year: number, month: number): Date {
  return new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
}

export async function monthlyPnl(
  db: Pool,
  { year, month }: MonthWindow,
): Promise<MonthlyPnlResult> {
  const from = windowStart(year, month);
  const to = windowEnd(year, month);

  const r = await db.query<{
    revenue_cents: string;
    refunds_cents: string;
    dunning_loss_cents: string;
  }>(`
    SELECT
      COALESCE(SUM(CASE WHEN i.status = 'paid' THEN i.total_cents ELSE 0 END), 0) AS revenue_cents,
      COALESCE(SUM(CASE WHEN t.txn_type = 'refund' AND t.status = 'completed' THEN t.amount_cents ELSE 0 END), 0) AS refunds_cents,
      COALESCE(SUM(CASE WHEN i.status = 'written_off' THEN i.balance_cents ELSE 0 END), 0) AS dunning_loss_cents
    FROM invoice i
    LEFT JOIN transaction t ON t.invoice_id = i.id AND t.created_at >= $1 AND t.created_at < $2
    WHERE i.updated_at >= $1 AND i.updated_at < $2
  `, [from, to]);

  const row = r.rows[0];
  const revenue = Number(row.revenue_cents);
  const refunds = Number(row.refunds_cents);
  const dunningLoss = Number(row.dunning_loss_cents);

  return {
    metadata: { generated_at: new Date().toISOString(), year, month },
    rows: [{
      revenue_cents: revenue,
      refunds_cents: refunds,
      net_revenue_cents: revenue - refunds,
      dunning_loss_cents: dunningLoss,
    }],
  };
}

export async function arAging(
  db: Pool,
  { asOf }: { asOf: Date },
): Promise<ArAgingResult> {
  const r = await db.query<{
    account_id: string;
    account_number: string;
    customer_name: string;
    invoice_id: string;
    invoice_number: string;
    balance_cents: string;
    days_overdue: string;
  }>(`
    SELECT
      a.id AS account_id,
      a.account_number,
      COALESCE(c.first_name || ' ' || c.last_name, a.account_number) AS customer_name,
      i.id AS invoice_id,
      i.invoice_number,
      i.balance_cents,
      GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - i.due_date::timestamptz)) / 86400)::int AS days_overdue
    FROM invoice i
    JOIN account a ON a.id = i.account_id
    LEFT JOIN contact c ON c.account_id = a.id AND c.is_primary = true
    WHERE i.status IN ('overdue', 'partial', 'issued')
      AND i.due_date <= $1
      AND i.balance_cents > 0
    ORDER BY days_overdue DESC
  `, [asOf]);

  const rows: ArAgingRow[] = r.rows.map((row) => {
    const days = Number(row.days_overdue);
    let bucket: ArAgingRow["bucket"];
    if (days <= 30) bucket = "current";
    else if (days <= 60) bucket = "31-60";
    else if (days <= 90) bucket = "61-90";
    else bucket = "91+";

    return {
      account_id: row.account_id,
      account_number: row.account_number,
      customer_name: row.customer_name,
      invoice_id: row.invoice_id,
      invoice_number: row.invoice_number,
      balance_cents: Number(row.balance_cents),
      days_overdue: days,
      bucket,
    };
  });

  return {
    metadata: { generated_at: new Date().toISOString(), as_of: asOf.toISOString() },
    rows,
  };
}

export async function dunningConversion(
  db: Pool,
  { from, to }: DateWindow,
): Promise<DunningConversionResult> {
  const r = await db.query<{
    month: string;
    paid_count: string;
    abandoned_count: string;
  }>(`
    SELECT
      TO_CHAR(DATE_TRUNC('month', resolved_at), 'YYYY-MM') AS month,
      COUNT(*) FILTER (WHERE resolution = 'paid') AS paid_count,
      COUNT(*) FILTER (WHERE resolution = 'abandoned') AS abandoned_count
    FROM dunning_run
    WHERE status = 'completed'
      AND resolved_at >= $1
      AND resolved_at < $2
    GROUP BY DATE_TRUNC('month', resolved_at)
    ORDER BY month
  `, [from, to]);

  const rows: DunningConversionRow[] = r.rows.map((row) => {
    const paid = Number(row.paid_count);
    const abandoned = Number(row.abandoned_count);
    const total = paid + abandoned;
    return {
      month: row.month,
      paid_count: paid,
      abandoned_count: abandoned,
      conversion_pct: total === 0 ? 0 : Math.round((paid / total) * 10000) / 100,
    };
  });

  return {
    metadata: { generated_at: new Date().toISOString(), from: from.toISOString(), to: to.toISOString() },
    rows,
  };
}

export async function daysToActivate(
  db: Pool,
  { from, to }: DateWindow,
): Promise<DaysToActivateResult> {
  const r = await db.query<{
    account_id: string;
    account_number: string;
    started_at: string;
    resolved_at: string;
    days_elapsed: string;
    resolution: string;
  }>(`
    SELECT
      pr.account_id,
      a.account_number,
      pr.started_at,
      pr.resolved_at,
      ROUND(EXTRACT(EPOCH FROM (pr.resolved_at - pr.started_at)) / 86400.0, 2)::float AS days_elapsed,
      pr.resolution
    FROM provisioning_run pr
    JOIN account a ON a.id = pr.account_id
    WHERE pr.status = 'completed'
      AND pr.resolved_at >= $1
      AND pr.resolved_at < $2
    ORDER BY pr.resolved_at
  `, [from, to]);

  const rows: DaysToActivateRow[] = r.rows.map((row) => ({
    account_id: row.account_id,
    account_number: row.account_number,
    started_at: row.started_at,
    completed_at: row.resolved_at,
    days_elapsed: Number(row.days_elapsed),
    resolution: row.resolution,
  }));

  const sumR = await db.query<{
    avg_days: string | null;
    median_days: string | null;
    p95_days: string | null;
    total_count: string;
  }>(`
    SELECT
      AVG(EXTRACT(EPOCH FROM (resolved_at - started_at)) / 86400.0) AS avg_days,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (resolved_at - started_at)) / 86400.0) AS median_days,
      PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (resolved_at - started_at)) / 86400.0) AS p95_days,
      COUNT(*) AS total_count
    FROM provisioning_run
    WHERE status = 'completed'
      AND resolved_at >= $1
      AND resolved_at < $2
  `, [from, to]);

  const s = sumR.rows[0];
  const summary: DaysToActivateSummary = {
    avg_days: s.avg_days != null ? Number(s.avg_days) : 0,
    median_days: s.median_days != null ? Number(s.median_days) : 0,
    p95_days: s.p95_days != null ? Number(s.p95_days) : 0,
    total_count: Number(s.total_count),
  };

  return {
    metadata: { generated_at: new Date().toISOString(), from: from.toISOString(), to: to.toISOString() },
    rows,
    summary,
  };
}

export async function dispatchByTech(
  db: Pool,
  { from, to }: DateWindow,
): Promise<DispatchByTechResult> {
  const r = await db.query<{
    technician_id: string;
    first_name: string;
    last_name: string;
    employee_number: string;
    scheduled_count: string;
    completed_count: string;
    no_show_count: string;
    cancelled_count: string;
    avg_duration_seconds: string | null;
  }>(`
    SELECT
      t.id AS technician_id,
      t.first_name,
      t.last_name,
      t.employee_number,
      COUNT(*) AS scheduled_count,
      COUNT(*) FILTER (WHERE da.status = 'completed') AS completed_count,
      COUNT(*) FILTER (WHERE da.status = 'no_show') AS no_show_count,
      COUNT(*) FILTER (WHERE da.status = 'cancelled') AS cancelled_count,
      AVG(EXTRACT(EPOCH FROM (da.scheduled_end - da.scheduled_start))) FILTER (WHERE da.status = 'completed') AS avg_duration_seconds
    FROM dispatch_assignment da
    JOIN technician t ON t.id = da.technician_id
    WHERE da.created_at >= $1
      AND da.created_at < $2
    GROUP BY t.id, t.first_name, t.last_name, t.employee_number
    ORDER BY t.last_name, t.first_name
  `, [from, to]);

  const rows: DispatchByTechRow[] = r.rows.map((row) => {
    const scheduled = Number(row.scheduled_count);
    const completed = Number(row.completed_count);
    return {
      technician_id: row.technician_id,
      name: `${row.first_name} ${row.last_name}`,
      employee_number: row.employee_number,
      scheduled_count: scheduled,
      completed_count: completed,
      no_show_count: Number(row.no_show_count),
      cancelled_count: Number(row.cancelled_count),
      completion_pct: scheduled === 0 ? 0 : Math.round((completed / scheduled) * 10000) / 100,
      avg_duration_minutes: row.avg_duration_seconds != null
        ? Math.round(Number(row.avg_duration_seconds) / 60)
        : 0,
    };
  });

  return {
    metadata: { generated_at: new Date().toISOString(), from: from.toISOString(), to: to.toISOString() },
    rows,
  };
}
