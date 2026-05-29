import { useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { useReport, downloadCsv } from "../api/hooks";
import { formatCents } from "../api/format";

const REPORT_CONFIGS: Record<string, ReportConfig> = {
  "monthly-pnl": {
    label: "Monthly P&L",
    params: [
      { key: "year", label: "Year", type: "number", default: String(new Date().getFullYear()) },
      { key: "month", label: "Month", type: "number", default: String(new Date().getMonth() + 1) },
    ],
  },
  "ar-aging": {
    label: "AR Aging",
    params: [
      { key: "as_of", label: "As of Date", type: "date", default: today() },
    ],
  },
  "dunning-conversion": {
    label: "Dunning Conversion",
    params: [
      { key: "from", label: "From", type: "date", default: firstOfYear() },
      { key: "to", label: "To", type: "date", default: today() },
    ],
  },
  "days-to-activate": {
    label: "Days to Activate",
    params: [
      { key: "from", label: "From", type: "date", default: firstOfYear() },
      { key: "to", label: "To", type: "date", default: today() },
    ],
  },
  "dispatch-by-tech": {
    label: "Dispatch by Tech",
    params: [
      { key: "from", label: "From", type: "date", default: firstOfYear() },
      { key: "to", label: "To", type: "date", default: today() },
    ],
  },
};

interface ParamDef {
  key: string;
  label: string;
  type: "date" | "number";
  default: string;
}

interface ReportConfig {
  label: string;
  params: ParamDef[];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function firstOfYear(): string {
  return `${new Date().getFullYear()}-01-01`;
}

function defaultParams(config: ReportConfig): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of config.params) out[p.key] = p.default;
  return out;
}

const CENTS_COLS = new Set([
  "revenue_cents", "refunds_cents", "net_revenue_cents",
  "dunning_loss_cents", "balance_cents",
]);
const PCT_COLS = new Set(["conversion_pct", "completion_pct"]);

function formatCell(key: string, value: unknown): string {
  if (value == null) return "";
  if (CENTS_COLS.has(key)) return formatCents(Number(value));
  if (PCT_COLS.has(key)) return `${Number(value).toFixed(1)}%`;
  return String(value);
}

function isNumericCol(key: string): boolean {
  return CENTS_COLS.has(key) || PCT_COLS.has(key) ||
    key.includes("count") || key.includes("days") || key.includes("minutes");
}

export function ReportDetail() {
  const { name } = useParams<{ name: string }>();
  const config = name ? REPORT_CONFIGS[name] : undefined;

  const [values, setValues] = useState<Record<string, string>>(
    config ? defaultParams(config) : {},
  );
  const [submitted, setSubmitted] = useState<Record<string, string | number>>({});
  const [downloading, setDownloading] = useState(false);

  const { data, isLoading, error } = useReport(name ?? "", submitted);

  const handleRun = useCallback(() => {
    const coerced: Record<string, string | number> = {};
    if (config) {
      for (const p of config.params) {
        coerced[p.key] = p.type === "number" ? Number(values[p.key]) : values[p.key];
      }
    }
    setSubmitted(coerced);
  }, [config, values]);

  const handleDownload = useCallback(async () => {
    if (!name) return;
    setDownloading(true);
    try {
      await downloadCsv(name, submitted);
    } finally {
      setDownloading(false);
    }
  }, [name, submitted]);

  if (!config || !name) {
    return (
      <div className="page-content">
        <p className="error-text">Unknown report: {name}</p>
        <Link to="/reports">Back to Reports</Link>
      </div>
    );
  }

  const rows = data?.rows ?? [];
  const headers = rows.length > 0 ? Object.keys(rows[0] as object) : [];
  const hasRun = Object.keys(submitted).length > 0;

  return (
    <div className="page-content">
      <div className="page-header" style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
        <div style={{ flex: 1 }}>
          <div className="breadcrumb small muted">
            <Link to="/reports">Reports</Link> / {config.label}
          </div>
          <h1 className="page-title">{config.label}</h1>
        </div>
        {hasRun && rows.length > 0 && (
          <button
            type="button"
            className="btn-secondary"
            onClick={handleDownload}
            disabled={downloading}
          >
            {downloading ? "Downloading..." : "Download CSV"}
          </button>
        )}
      </div>

      <div className="card" style={{ marginBottom: "1.5rem" }}>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          {config.params.map((p) => (
            <div key={p.key} style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
              <label className="small" htmlFor={`param-${p.key}`}>{p.label}</label>
              <input
                id={`param-${p.key}`}
                type={p.type === "date" ? "date" : "number"}
                value={values[p.key] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [p.key]: e.target.value }))}
                className="input"
                style={{ minWidth: "8rem" }}
              />
            </div>
          ))}
          <button type="button" className="btn-primary" onClick={handleRun}>
            Run Report
          </button>
        </div>
      </div>

      {isLoading && hasRun && <p className="muted">Running report...</p>}
      {error && hasRun && <p className="error-text">Error: {String(error)}</p>}

      {data?.summary && (
        <div className="card" style={{ marginBottom: "1rem" }}>
          <div className="card-title small">Summary</div>
          <div style={{ display: "flex", gap: "2rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
            {Object.entries(data.summary).map(([k, v]) => (
              <div key={k}>
                <div className="kpi-title" style={{ fontSize: "0.75rem" }}>{k.replace(/_/g, " ")}</div>
                <div className="kpi-value" style={{ fontSize: "1.25rem" }}>{formatCell(k, v)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {hasRun && !isLoading && rows.length === 0 && (
        <p className="muted">No data for the selected parameters.</p>
      )}

      {rows.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                {headers.map((h) => (
                  <th
                    key={h}
                    style={{ textAlign: isNumericCol(h) ? "right" : "left" }}
                  >
                    {h.replace(/_/g, " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(rows as Record<string, unknown>[]).map((row, i) => (
                <tr key={i}>
                  {headers.map((h) => (
                    <td
                      key={h}
                      style={{ textAlign: isNumericCol(h) ? "right" : "left" }}
                    >
                      {formatCell(h, row[h])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
