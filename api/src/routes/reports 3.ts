import { FastifyInstance } from "fastify";

import {
  reportMonthlyPnlQuerySchema,
  reportArAgingQuerySchema,
  reportDateWindowQuerySchema,
  MAX_REPORT_YEARS,
} from "../schemas.js";
import {
  monthlyPnl,
  arAging,
  dunningConversion,
  daysToActivate,
  dispatchByTech,
} from "../services/reports.js";

const FIVE_YEARS_MS = MAX_REPORT_YEARS * 365.25 * 24 * 60 * 60 * 1000;

const REPORT_INDEX = [
  { name: "monthly-pnl", description: "Monthly P&L: revenue, refunds, net revenue, dunning loss", parameters: ["year", "month"] },
  { name: "ar-aging", description: "Accounts receivable aging buckets (current, 31-60, 61-90, 91+)", parameters: ["as_of"] },
  { name: "dunning-conversion", description: "Per-month dunning resolution rates (paid vs abandoned)", parameters: ["from", "to"] },
  { name: "days-to-activate", description: "Provisioning run completion times with avg/median/p95", parameters: ["from", "to"] },
  { name: "dispatch-by-tech", description: "Per-technician dispatch completion stats", parameters: ["from", "to"] },
];

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const escape = (v: unknown): string => {
    const s = v == null ? "" : String(v);
    if (s.includes('"') || s.includes(",") || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escape(row[h])).join(","));
  }
  return lines.join("\r\n");
}

function csvFilename(name: string): string {
  const date = new Date().toISOString().slice(0, 10);
  return `${name}-${date}.csv`;
}

function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}

function validateWindow(from: Date, to: Date): boolean {
  return to.getTime() - from.getTime() <= FIVE_YEARS_MS;
}

export async function reportRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/reports", { onRequest: [authenticate] }, async () => {
    return { data: REPORT_INDEX };
  });

  app.get(
    "/reports/monthly-pnl",
    { schema: reportMonthlyPnlQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { year: number; month: number };
      const result = await monthlyPnl(db, { year: q.year, month: q.month });
      return reply.send(result);
    },
  );

  app.get(
    "/reports/monthly-pnl.csv",
    { schema: reportMonthlyPnlQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { year: number; month: number };
      const result = await monthlyPnl(db, { year: q.year, month: q.month });
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${csvFilename("monthly-pnl")}"`);
      return reply.send(toCsv(result.rows as unknown as Record<string, unknown>[]));
    },
  );

  app.get(
    "/reports/ar-aging",
    { schema: reportArAgingQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { as_of: string };
      const result = await arAging(db, { asOf: parseDate(q.as_of) });
      return reply.send(result);
    },
  );

  app.get(
    "/reports/ar-aging.csv",
    { schema: reportArAgingQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { as_of: string };
      const result = await arAging(db, { asOf: parseDate(q.as_of) });
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${csvFilename("ar-aging")}"`);
      return reply.send(toCsv(result.rows as unknown as Record<string, unknown>[]));
    },
  );

  app.get(
    "/reports/dunning-conversion",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await dunningConversion(db, { from, to });
      return reply.send(result);
    },
  );

  app.get(
    "/reports/dunning-conversion.csv",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await dunningConversion(db, { from, to });
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${csvFilename("dunning-conversion")}"`);
      return reply.send(toCsv(result.rows as unknown as Record<string, unknown>[]));
    },
  );

  app.get(
    "/reports/days-to-activate",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await daysToActivate(db, { from, to });
      return reply.send(result);
    },
  );

  app.get(
    "/reports/days-to-activate.csv",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await daysToActivate(db, { from, to });
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${csvFilename("days-to-activate")}"`);
      return reply.send(toCsv(result.rows as unknown as Record<string, unknown>[]));
    },
  );

  app.get(
    "/reports/dispatch-by-tech",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await dispatchByTech(db, { from, to });
      return reply.send(result);
    },
  );

  app.get(
    "/reports/dispatch-by-tech.csv",
    { schema: reportDateWindowQuerySchema, onRequest: [authenticate] },
    async (request, reply) => {
      const q = request.query as { from: string; to: string };
      const from = parseDate(q.from);
      const to = parseDate(q.to);
      if (!validateWindow(from, to)) return reply.badRequest("Date window exceeds 5 years");
      const result = await dispatchByTech(db, { from, to });
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${csvFilename("dispatch-by-tech")}"`);
      return reply.send(toCsv(result.rows as unknown as Record<string, unknown>[]));
    },
  );
}
