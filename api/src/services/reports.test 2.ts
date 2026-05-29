import { describe, expect, it, vi } from "vitest";

import {
  monthlyPnl,
  arAging,
  dunningConversion,
  daysToActivate,
  dispatchByTech,
} from "./reports.js";

function makePool(rows: Record<string, unknown>[]) {
  return { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) } as any;
}

function makePoolSeq(...rowSets: Record<string, unknown>[][]) {
  const mock = vi.fn();
  for (const rows of rowSets) {
    mock.mockResolvedValueOnce({ rows, rowCount: rows.length });
  }
  return { query: mock } as any;
}

describe("monthlyPnl", () => {
  it("aggregates revenue, refunds, and dunning loss for the month", async () => {
    const db = makePool([{
      revenue_cents: "150000",
      refunds_cents: "5000",
      dunning_loss_cents: "10000",
    }]);
    const result = await monthlyPnl(db, { year: 2026, month: 5 });
    expect(result.rows[0].revenue_cents).toBe(150000);
    expect(result.rows[0].refunds_cents).toBe(5000);
    expect(result.rows[0].net_revenue_cents).toBe(145000);
    expect(result.rows[0].dunning_loss_cents).toBe(10000);
    expect(result.metadata.year).toBe(2026);
    expect(result.metadata.month).toBe(5);
  });

  it("returns zeros when no data in window", async () => {
    const db = makePool([{ revenue_cents: "0", refunds_cents: "0", dunning_loss_cents: "0" }]);
    const result = await monthlyPnl(db, { year: 2026, month: 1 });
    expect(result.rows[0].net_revenue_cents).toBe(0);
  });
});

describe("arAging", () => {
  it("assigns correct bucket for each days_overdue band", async () => {
    const db = makePool([
      { account_id: "a1", account_number: "ACT-001", customer_name: "Alice Smith", invoice_id: "i1", invoice_number: "INV-001", balance_cents: "10000", days_overdue: "15" },
      { account_id: "a2", account_number: "ACT-002", customer_name: "Bob Jones", invoice_id: "i2", invoice_number: "INV-002", balance_cents: "20000", days_overdue: "45" },
      { account_id: "a3", account_number: "ACT-003", customer_name: "Carol Brown", invoice_id: "i3", invoice_number: "INV-003", balance_cents: "30000", days_overdue: "75" },
      { account_id: "a4", account_number: "ACT-004", customer_name: "Dave Green", invoice_id: "i4", invoice_number: "INV-004", balance_cents: "40000", days_overdue: "120" },
    ]);
    const result = await arAging(db, { asOf: new Date("2026-05-15") });
    expect(result.rows[0].bucket).toBe("current");
    expect(result.rows[1].bucket).toBe("31-60");
    expect(result.rows[2].bucket).toBe("61-90");
    expect(result.rows[3].bucket).toBe("91+");
    expect(result.rows[3].balance_cents).toBe(40000);
  });

  it("returns empty rows when no overdue invoices", async () => {
    const db = makePool([]);
    const result = await arAging(db, { asOf: new Date() });
    expect(result.rows).toHaveLength(0);
  });
});

describe("dunningConversion", () => {
  it("calculates conversion_pct per month", async () => {
    const db = makePool([
      { month: "2026-04", paid_count: "7", abandoned_count: "3" },
      { month: "2026-05", paid_count: "4", abandoned_count: "6" },
    ]);
    const result = await dunningConversion(db, { from: new Date("2026-04-01"), to: new Date("2026-06-01") });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].conversion_pct).toBeCloseTo(70);
    expect(result.rows[1].conversion_pct).toBeCloseTo(40);
  });

  it("returns 0 conversion_pct when no runs in month", async () => {
    const db = makePool([{ month: "2026-05", paid_count: "0", abandoned_count: "0" }]);
    const result = await dunningConversion(db, { from: new Date("2026-05-01"), to: new Date("2026-06-01") });
    expect(result.rows[0].conversion_pct).toBe(0);
  });
});

describe("daysToActivate", () => {
  it("returns rows with correct days_elapsed and summary stats", async () => {
    const db = makePoolSeq(
      [
        { account_id: "a1", account_number: "ACT-001", started_at: "2026-04-01T00:00:00Z", resolved_at: "2026-04-04T00:00:00Z", days_elapsed: "3", resolution: "activated" },
        { account_id: "a2", account_number: "ACT-002", started_at: "2026-04-05T00:00:00Z", resolved_at: "2026-04-12T00:00:00Z", days_elapsed: "7", resolution: "activated" },
      ],
      [{ avg_days: "5", median_days: "5", p95_days: "7", total_count: "2" }],
    );
    const result = await daysToActivate(db, { from: new Date("2026-04-01"), to: new Date("2026-05-01") });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].days_elapsed).toBe(3);
    expect(result.summary.avg_days).toBe(5);
    expect(result.summary.p95_days).toBe(7);
    expect(result.summary.total_count).toBe(2);
  });

  it("returns zero summary when no data", async () => {
    const db = makePoolSeq(
      [],
      [{ avg_days: null, median_days: null, p95_days: null, total_count: "0" }],
    );
    const result = await daysToActivate(db, { from: new Date(), to: new Date() });
    expect(result.summary.avg_days).toBe(0);
    expect(result.summary.total_count).toBe(0);
  });
});

describe("dispatchByTech", () => {
  it("calculates completion_pct and avg_duration_minutes per technician", async () => {
    const db = makePool([
      {
        technician_id: "t1",
        first_name: "Jane",
        last_name: "Doe",
        employee_number: "EMP-001",
        scheduled_count: "10",
        completed_count: "8",
        no_show_count: "1",
        cancelled_count: "1",
        avg_duration_seconds: "3600",
      },
    ]);
    const result = await dispatchByTech(db, { from: new Date("2026-05-01"), to: new Date("2026-06-01") });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].completion_pct).toBeCloseTo(80);
    expect(result.rows[0].avg_duration_minutes).toBe(60);
    expect(result.rows[0].name).toBe("Jane Doe");
  });

  it("handles zero scheduled count without division error", async () => {
    const db = makePool([{
      technician_id: "t1",
      first_name: "Joe",
      last_name: "Smith",
      employee_number: "EMP-002",
      scheduled_count: "0",
      completed_count: "0",
      no_show_count: "0",
      cancelled_count: "0",
      avg_duration_seconds: null,
    }]);
    const result = await dispatchByTech(db, { from: new Date(), to: new Date() });
    expect(result.rows[0].completion_pct).toBe(0);
    expect(result.rows[0].avg_duration_minutes).toBe(0);
  });
});
