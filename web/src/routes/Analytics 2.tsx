import { useKpis, useTrends } from "../api/hooks";
import type { MrrTrendPoint, TicketVolumePoint } from "../api/types";

function fmt(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

interface KpiCardProps {
  title: string;
  value: string;
  accent?: "good" | "warn" | "bad" | "neutral";
}

function KpiCard({ title, value, accent = "neutral" }: KpiCardProps) {
  const cls = accent === "neutral" ? "" : ` kpi-${accent}`;
  return (
    <div className={`kpi-card${cls}`}>
      <div className="kpi-title">{title}</div>
      <div className="kpi-value">{value}</div>
    </div>
  );
}

function priorityAccent(rate: number): "good" | "warn" | "bad" {
  if (rate >= 0.9) return "good";
  if (rate >= 0.7) return "warn";
  return "bad";
}

function churnAccent(rate: number): "good" | "warn" | "bad" {
  if (rate <= 0.02) return "good";
  if (rate <= 0.05) return "warn";
  return "bad";
}

// ── SVG line chart ────────────────────────────────────────────────────

interface LineChartProps {
  points: MrrTrendPoint[];
}

function LineChart({ points }: LineChartProps) {
  const W = 480;
  const H = 160;
  const PAD = 8;
  if (points.length === 0) return <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} />;

  const maxVal = Math.max(...points.map((p) => p.mrr_cents), 1);
  const xs = points.map((_, i) => PAD + (i / (points.length - 1 || 1)) * (W - PAD * 2));
  const ys = points.map((p) => H - PAD - (p.mrr_cents / maxVal) * (H - PAD * 2));

  const path = xs.map((x, i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const area = `${path} L${xs[xs.length - 1].toFixed(1)},${H - PAD} L${xs[0].toFixed(1)},${H - PAD} Z`;

  const topY = Math.min(...ys);
  const topIdx = ys.indexOf(topY);

  return (
    <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id="mrr-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.25" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#mrr-fill)" />
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.5" />
      {xs[topIdx] !== undefined && (
        <circle cx={xs[topIdx]} cy={ys[topIdx]} r="3" fill="var(--accent)" />
      )}
    </svg>
  );
}

// ── SVG bar chart ─────────────────────────────────────────────────────

interface BarChartProps {
  points: TicketVolumePoint[];
}

function BarChart({ points }: BarChartProps) {
  const W = 480;
  const H = 160;
  const PAD = 8;
  if (points.length === 0) return <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} />;

  const maxVal = Math.max(...points.map((p) => Math.max(p.opened, p.resolved)), 1);
  const barW = Math.max(2, ((W - PAD * 2) / points.length) * 0.4);
  const gap = (W - PAD * 2) / points.length;

  return (
    <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      {points.map((p, i) => {
        const x = PAD + i * gap;
        const openH = (p.opened / maxVal) * (H - PAD * 2);
        const resoH = (p.resolved / maxVal) * (H - PAD * 2);
        return (
          <g key={p.date}>
            <rect
              x={x}
              y={H - PAD - openH}
              width={barW}
              height={openH}
              fill="var(--accent)"
              opacity="0.7"
            />
            <rect
              x={x + barW + 1}
              y={H - PAD - resoH}
              width={barW}
              height={resoH}
              fill="var(--good)"
              opacity="0.7"
            />
          </g>
        );
      })}
    </svg>
  );
}

// ── Priority bar ──────────────────────────────────────────────────────

interface PriorityBarProps {
  urgent: number;
  high: number;
  normal: number;
  low: number;
}

function PriorityBar({ urgent, high, normal, low }: PriorityBarProps) {
  const total = urgent + high + normal + low || 1;
  const segments: Array<{ label: string; count: number; color: string }> = [
    { label: "Urgent", count: urgent, color: "var(--bad)" },
    { label: "High", count: high, color: "var(--warn)" },
    { label: "Normal", count: normal, color: "var(--accent)" },
    { label: "Low", count: low, color: "var(--muted)" },
  ];
  return (
    <div>
      <div style={{ display: "flex", height: "1.5rem", borderRadius: "0.25rem", overflow: "hidden", gap: "2px" }}>
        {segments.filter((s) => s.count > 0).map((s) => (
          <div
            key={s.label}
            style={{ flex: s.count / total, background: s.color, opacity: 0.85 }}
            title={`${s.label}: ${s.count}`}
          />
        ))}
      </div>
      <div style={{ display: "flex", gap: "1.5rem", marginTop: "0.5rem", flexWrap: "wrap" }}>
        {segments.map((s) => (
          <span key={s.label} className="small muted">
            <span style={{ color: s.color, fontWeight: 700 }}>{s.count}</span> {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────

export function Analytics() {
  const kpis = useKpis();
  const trends = useTrends({ days: 30 });

  const k = kpis.data?.data;
  const t = trends.data?.data;

  return (
    <div>
      <h1>Analytics</h1>
      <p className="muted">Last 30 days</p>

      {kpis.isLoading && <p className="muted">Loading KPIs...</p>}
      {kpis.error && <p className="muted">Could not load KPIs.</p>}

      {k && (
        <>
          <div className="kpi-card-strip">
            <KpiCard title="MRR" value={fmt(k.mrr)} accent="neutral" />
            <KpiCard title="Active Customers" value={String(k.active_customers)} accent="neutral" />
            <KpiCard title="ARPU" value={fmt(k.arpu)} accent="neutral" />
            <KpiCard title="SLA Hit Rate" value={pct(k.sla_hit_rate)} accent={priorityAccent(k.sla_hit_rate)} />
          </div>

          <div className="kpi-card-strip" style={{ marginTop: "1rem" }}>
            <KpiCard title="Churn Rate" value={pct(k.churn_rate)} accent={churnAccent(k.churn_rate)} />
            <KpiCard title="Dunning Conversion" value={pct(k.dunning_conversion)} accent={priorityAccent(k.dunning_conversion)} />
            <KpiCard title="Days to Activate" value={k.days_to_activate.toFixed(1)} accent="neutral" />
            <KpiCard title="Dispatch Completion" value={pct(k.dispatch_completion_rate)} accent={priorityAccent(k.dispatch_completion_rate)} />
          </div>

          <h2>Open Tickets by Priority</h2>
          <div className="kpi-card" style={{ padding: "1rem" }}>
            <PriorityBar {...k.open_tickets_by_priority} />
          </div>
        </>
      )}

      <div className="chart-row">
        <div>
          <h2>MRR Trend</h2>
          <div className="kpi-card" style={{ padding: "0.5rem" }}>
            {t ? <LineChart points={t.mrr_trend} /> : <p className="muted small">Loading...</p>}
          </div>
        </div>
        <div>
          <h2>Ticket Volume</h2>
          <p className="small muted" style={{ margin: 0 }}>
            <span style={{ color: "var(--accent)" }}>blue</span> = opened,{" "}
            <span style={{ color: "var(--good)" }}>green</span> = resolved
          </p>
          <div className="kpi-card" style={{ padding: "0.5rem" }}>
            {t ? <BarChart points={t.ticket_volume_trend} /> : <p className="muted small">Loading...</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
