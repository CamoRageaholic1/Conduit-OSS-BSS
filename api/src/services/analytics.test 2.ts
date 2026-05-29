/**
 * Unit tests for analytics service.
 *
 * Uses a mock Pool so no real DB is required. Each test sets up the
 * expected query rows and asserts the KPI math.
 */

import { describe, expect, it, vi } from "vitest";

import {
  activeCustomers,
  arpu,
  churnRate,
  dispatchCompletionRate,
  dunningConversion,
  mrr,
  mrrTrend,
  openTicketsByPriority,
  slaHitRate,
} from "./analytics.js";

function makePool(rows: Record<string, string>[]) {
  return { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) } as any;
}

describe("mrr", () => {
  it("sums monthly subscriptions at full price", async () => {
    const db = makePool([{ mrr_cents: "14900" }]);
    const result = await mrr(db);
    expect(result.value).toBe(14900);
  });

  it("returns 0 when no active subscriptions", async () => {
    const db = makePool([{ mrr_cents: "0" }]);
    const result = await mrr(db);
    expect(result.value).toBe(0);
  });
});

describe("activeCustomers", () => {
  it("returns the count", async () => {
    const db = makePool([{ cnt: "42" }]);
    const result = await activeCustomers(db);
    expect(result.value).toBe(42);
  });
});

describe("arpu", () => {
  it("divides mrr by customer count", async () => {
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ mrr_cents: "30000" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ cnt: "3" }], rowCount: 1 }),
    } as any;
    const result = await arpu(db);
    expect(result.value).toBe(10000);
  });

  it("returns 0 when no customers", async () => {
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ mrr_cents: "0" }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ cnt: "0" }], rowCount: 1 }),
    } as any;
    const result = await arpu(db);
    expect(result.value).toBe(0);
  });
});

describe("churnRate", () => {
  it("calculates cancelled / active_at_start", async () => {
    const db = makePool([{ cancelled: "5", active_at_start: "100" }]);
    const result = await churnRate(db, { from: new Date(), to: new Date() });
    expect(result.value).toBeCloseTo(0.05);
  });

  it("returns 0 when no base accounts", async () => {
    const db = makePool([{ cancelled: "0", active_at_start: "0" }]);
    const result = await churnRate(db);
    expect(result.value).toBe(0);
  });
});

describe("slaHitRate", () => {
  it("calculates hit / total resolved", async () => {
    const db = makePool([{ hit: "8", total: "10" }]);
    const result = await slaHitRate(db, { from: new Date(), to: new Date() });
    expect(result.value).toBeCloseTo(0.8);
  });

  it("returns 0 when no resolved tickets in window", async () => {
    const db = makePool([{ hit: "0", total: "0" }]);
    const result = await slaHitRate(db);
    expect(result.value).toBe(0);
  });
});

describe("dunningConversion", () => {
  it("calculates paid / total completed dunning runs", async () => {
    const db = makePool([{ paid: "7", total: "10" }]);
    const result = await dunningConversion(db, { from: new Date(), to: new Date() });
    expect(result.value).toBeCloseTo(0.7);
  });
});

describe("dispatchCompletionRate", () => {
  it("calculates completed / terminal dispatch assignments", async () => {
    const db = makePool([{ completed: "9", total: "12" }]);
    const result = await dispatchCompletionRate(db, { from: new Date(), to: new Date() });
    expect(result.value).toBeCloseTo(0.75);
  });

  it("returns 0 when denominator is 0", async () => {
    const db = makePool([{ completed: "0", total: "0" }]);
    const result = await dispatchCompletionRate(db);
    expect(result.value).toBe(0);
  });
});

describe("openTicketsByPriority", () => {
  it("maps rows to the priority breakdown", async () => {
    const db = makePool([
      { priority: "urgent", cnt: "3" },
      { priority: "high", cnt: "7" },
      { priority: "normal", cnt: "15" },
    ]);
    const result = await openTicketsByPriority(db);
    expect(result.urgent).toBe(3);
    expect(result.high).toBe(7);
    expect(result.normal).toBe(15);
    expect(result.low).toBe(0);
  });
});

describe("mrrTrend", () => {
  it("returns one point per day with numeric mrr_cents", async () => {
    const rows = [
      { d: "2026-05-01", mrr_cents: "10000" },
      { d: "2026-05-02", mrr_cents: "11000" },
    ];
    const db = makePool(rows);
    const result = await mrrTrend(db, { days: 2 });
    expect(result).toHaveLength(2);
    expect(result[0].mrr_cents).toBe(10000);
    expect(result[1].date).toBe("2026-05-02");
  });
});
