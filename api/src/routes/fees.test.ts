import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const PASSWORD = "test-password-1234";

describe("fees", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await closeTestApp(ctx.app, ctx.db); });
  afterEach(async () => { await resetDb(ctx.db); });

  async function asOperator(email = "op@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly() {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, "ro@example.com", PASSWORD);
  }

  it("401 without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/fees" });
    expect(res.statusCode).toBe(401);
  });

  it("read_only can list but cannot create", async () => {
    const token = await asReadOnly();
    const list = await ctx.app.inject({
      method: "GET", url: "/api/v1/fees", headers: authHeader(token),
    });
    expect(list.statusCode).toBe(200);

    const create = await ctx.app.inject({
      method: "POST", url: "/api/v1/fees",
      headers: authHeader(token),
      payload: { name: "Activation Fee", fee_type: "activation", amount_cents: 9999 },
    });
    expect(create.statusCode).toBe(403);
  });

  it("create + fetch round-trip", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/fees",
      headers: authHeader(token),
      payload: { name: "Equipment Rental", fee_type: "equipment", amount_cents: 1500, is_taxable: true },
    });
    expect(created.statusCode).toBe(201);
    const fee = created.json<{ data: { id: string; name: string; amount_cents: number } }>().data;
    expect(fee.name).toBe("Equipment Rental");
    expect(fee.amount_cents).toBe(1500);

    const fetched = await ctx.app.inject({
      method: "GET", url: `/api/v1/fees/${fee.id}`, headers: authHeader(token),
    });
    expect(fetched.statusCode).toBe(200);
  });

  it("patch updates fields", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/fees",
      headers: authHeader(token),
      payload: { name: "Late Fee", fee_type: "late_payment", amount_cents: 2500 },
    });
    const id = created.json<{ data: { id: string } }>().data.id;

    const patched = await ctx.app.inject({
      method: "PATCH", url: `/api/v1/fees/${id}`,
      headers: authHeader(token),
      payload: { amount_cents: 3500, is_active: false },
    });
    expect(patched.statusCode).toBe(200);
    const row = patched.json<{ data: { amount_cents: number; is_active: boolean } }>().data;
    expect(row.amount_cents).toBe(3500);
    expect(row.is_active).toBe(false);
  });

  it("delete blocked when referenced by invoice lines", async () => {
    const token = await asOperator();
    const created = await ctx.app.inject({
      method: "POST", url: "/api/v1/fees",
      headers: authHeader(token),
      payload: { name: "Old Install Fee", fee_type: "activation", amount_cents: 5000 },
    });
    const feeId = created.json<{ data: { id: string } }>().data.id;

    // Seed invoice line referencing this fee
    await ctx.db.query(
      "INSERT INTO service_location (address_line1, city, state, zip) VALUES ('2 Main St', 'Portland', 'ME', '04101')",
    );
    const acctR = await ctx.db.query(
      "INSERT INTO account (account_number, status, account_type) VALUES ('F-001', 'active', 'residential') RETURNING id",
    );
    const invR = await ctx.db.query(
      `INSERT INTO invoice (account_id, invoice_number, status, period_start, period_end, due_date)
       VALUES ($1, 'INV-F001', 'draft', '2026-01-01', '2026-01-31', '2026-02-01') RETURNING id`,
      [acctR.rows[0].id],
    );
    await ctx.db.query(
      `INSERT INTO invoice_line (invoice_id, fee_id, description, unit_price_cents, total_cents)
       VALUES ($1, $2, 'Activation', 5000, 5000)`,
      [invR.rows[0].id, feeId],
    );

    const del = await ctx.app.inject({
      method: "DELETE", url: `/api/v1/fees/${feeId}`, headers: authHeader(token),
    });
    expect(del.statusCode).toBe(409);
  });
});
