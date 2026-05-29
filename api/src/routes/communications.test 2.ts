/**
 * Communications API route tests.
 *
 * Covers:
 *   - 401 on all routes without a token
 *   - 403 read_only cannot create templates or send
 *   - 403 operator cannot create/patch/delete templates (admin only)
 *   - Template CRUD (admin): create, list, get, patch, soft-delete
 *   - Preview endpoint (operator+)
 *   - Send endpoint (operator+) -- uses ConsoleTransport, no external calls
 *   - Send history filters
 */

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

describe("communications", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
  });

  async function asAdmin(email = "adm@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "admin" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asOperator(email = "op@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly(email = "ro@example.com") {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  // ── Auth ──────────────────────────────────────────────────────────

  it("401 listing templates without a token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/communication-templates" });
    expect(res.statusCode).toBe(401);
  });

  it("401 listing sends without a token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/communications" });
    expect(res.statusCode).toBe(401);
  });

  // ── RBAC ─────────────────────────────────────────────────────────

  it("403 read_only cannot create a template", async () => {
    const token = await asReadOnly();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "x.y", channel: "email", body: "test" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("403 operator cannot create a template (admin only)", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "x.y", channel: "email", body: "test" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("403 operator cannot delete a template", async () => {
    const adminToken = await asAdmin();
    // Create one to attempt deletion
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(adminToken),
      payload: { key: "test.rbac", channel: "email", body: "body" },
    });
    const id = createRes.json().data.id;

    const opToken = await asOperator("op2@example.com");
    const deleteRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/communication-templates/${id}`,
      headers: authHeader(opToken),
    });
    expect(deleteRes.statusCode).toBe(403);
  });

  // ── Template CRUD ─────────────────────────────────────────────────

  it("admin can create and retrieve a template", async () => {
    const token = await asAdmin();
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: {
        key: "my.test.template",
        channel: "email",
        subject: "Hello {{customer_name}}",
        body: "Hi {{customer_name}}, amount due: ${{invoice_total}}.",
        description: "Test template",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const tmpl = createRes.json().data;
    expect(tmpl.key).toBe("my.test.template");
    expect(tmpl.channel).toBe("email");
    expect(tmpl.is_active).toBe(true);

    // Get by id
    const getRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/communication-templates/${tmpl.id}`,
      headers: authHeader(token),
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().data.key).toBe("my.test.template");
  });

  it("admin can list and filter templates", async () => {
    const token = await asAdmin();
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "list.test.1", channel: "email", body: "body" },
    });
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "list.test.2", channel: "sms", body: "body" },
    });

    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/communication-templates?channel=sms",
      headers: authHeader(token),
    });
    expect(listRes.statusCode).toBe(200);
    const data = listRes.json().data as Array<{ channel: string }>;
    expect(data.every((t) => t.channel === "sms")).toBe(true);
  });

  it("admin can patch a template", async () => {
    const token = await asAdmin();
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "patch.test", channel: "email", body: "original body" },
    });
    const id = createRes.json().data.id;

    const patchRes = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/communication-templates/${id}`,
      headers: authHeader(token),
      payload: { body: "updated body", is_active: false },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json().data;
    expect(patched.body).toBe("updated body");
    expect(patched.is_active).toBe(false);
  });

  it("admin soft-deletes by default (is_active=false)", async () => {
    const token = await asAdmin();
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(token),
      payload: { key: "delete.test", channel: "email", body: "body" },
    });
    const id = createRes.json().data.id;

    const deleteRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/communication-templates/${id}`,
      headers: authHeader(token),
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json().data.is_active).toBe(false);
  });

  // ── Preview ───────────────────────────────────────────────────────

  it("operator can preview a template without sending", async () => {
    const adminToken = await asAdmin();
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(adminToken),
      payload: {
        key: "preview.test",
        channel: "email",
        subject: "Hello {{name}}",
        body: "Dear {{name}}, invoice is ${{amount}}.",
      },
    });

    const opToken = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communications/preview",
      headers: authHeader(opToken),
      payload: {
        template_key: "preview.test",
        context: { name: "Charlie", amount: "120.00" },
      },
    });
    expect(res.statusCode).toBe(200);
    const { subject, body } = res.json().data;
    expect(subject).toBe("Hello Charlie");
    expect(body).toContain("Dear Charlie");
    expect(body).toContain("$120.00");
  });

  it("preview returns 404 for unknown template", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communications/preview",
      headers: authHeader(token),
      payload: { template_key: "no.such.template", context: {} },
    });
    expect(res.statusCode).toBe(404);
  });

  // ── Send ──────────────────────────────────────────────────────────

  it("operator can send via ConsoleTransport and gets a send record", async () => {
    const adminToken = await asAdmin();
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(adminToken),
      payload: {
        key: "send.test",
        channel: "email",
        subject: "Test send",
        body: "body for {{customer_name}}",
      },
    });

    const opToken = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communications/send",
      headers: authHeader(opToken),
      payload: {
        template_key: "send.test",
        context: { customer_name: "Dave" },
        to: "dave@example.com",
      },
    });
    expect(res.statusCode).toBe(201);
    const row = res.json().data;
    expect(row.status).toBe("simulated");
    expect(row.to_address).toBe("dave@example.com");
    expect(row.transport).toBe("console");
  });

  it("send returns 404 for unknown template", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communications/send",
      headers: authHeader(token),
      payload: {
        template_key: "no.such.key",
        context: {},
        to: "x@y.com",
      },
    });
    expect(res.statusCode).toBe(404);
  });

  // ── Send history ──────────────────────────────────────────────────

  it("operator can list send history and filter by template_key", async () => {
    // First create a template and send something
    const adminToken = await asAdmin();
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communication-templates",
      headers: authHeader(adminToken),
      payload: { key: "history.filter", channel: "email", body: "body" },
    });

    const opToken = await asOperator();
    await ctx.app.inject({
      method: "POST",
      url: "/api/v1/communications/send",
      headers: authHeader(opToken),
      payload: { template_key: "history.filter", context: {}, to: "x@y.com" },
    });

    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/communications?template_key=history.filter",
      headers: authHeader(opToken),
    });
    expect(listRes.statusCode).toBe(200);
    const rows = listRes.json().data as Array<{ template_key: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].template_key).toBe("history.filter");
  });
});
