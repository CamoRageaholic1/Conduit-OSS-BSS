/**
 * Knowledge Base API tests.
 *
 * Covers:
 *   - 401 without token, 403 for read_only on mutations
 *   - Create + fetch + patch + publish round-trip
 *   - Slug auto-derivation from title
 *   - Slug dedupe (title collision -> slug-2)
 *   - Tag add / remove
 *   - FTS search returns expected results
 *   - view_count increments on GET detail
 *   - Tag list includes article counts
 *   - Delete article, delete tag (blocked if articles exist)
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

describe("kb", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    // Clear migration seed articles so test slug expectations hold, then
    // ensure the canonical tag set exists (idempotent re-seed).
    await resetDb(ctx.db);
    await ctx.db.query(`
      INSERT INTO kb_tag (slug, name) VALUES
        ('billing',    'Billing'),
        ('dunning',    'Dunning'),
        ('install',    'Install'),
        ('outage',     'Outage'),
        ('cpe',        'CPE / Equipment'),
        ('calix',      'Calix'),
        ('refund',     'Refunds'),
        ('onboarding', 'Onboarding')
      ON CONFLICT (slug) DO NOTHING
    `);
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
  });

  async function asOperator(email = "op@example.com"): Promise<string> {
    await createUserDirect(ctx.db, { email, password: PASSWORD, role: "operator" });
    return loginToken(ctx.app, email, PASSWORD);
  }

  async function asReadOnly(): Promise<string> {
    await createUserDirect(ctx.db, { email: "ro@example.com", password: PASSWORD, role: "read_only" });
    return loginToken(ctx.app, "ro@example.com", PASSWORD);
  }

  async function createArticle(token: string, overrides: Record<string, unknown> = {}) {
    return ctx.app.inject({
      method: "POST",
      url: "/api/v1/kb/articles",
      headers: authHeader(token),
      payload: {
        title: "Test Article",
        body: "This is the article body content for testing.",
        ...overrides,
      },
    });
  }

  // ── Auth ──────────────────────────────────────────────────────────────

  it("returns 401 on GET /kb/articles without token", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/kb/articles" });
    expect(res.statusCode).toBe(401);
  });

  it("returns 401 on POST /kb/articles without token", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/kb/articles",
      payload: { title: "x", body: "y" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 on POST /kb/articles as read_only", async () => {
    const token = await asReadOnly();
    const res = await createArticle(token);
    expect(res.statusCode).toBe(403);
  });

  it("returns 403 on PATCH as read_only", async () => {
    const opToken = await asOperator("op1@example.com");
    const create = await createArticle(opToken);
    const slug = create.json().data.slug;

    await createUserDirect(ctx.db, { email: "ro2@example.com", password: PASSWORD, role: "read_only" });
    const roToken = await loginToken(ctx.app, "ro2@example.com", PASSWORD);

    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/kb/articles/${slug}`,
      headers: authHeader(roToken),
      payload: { title: "Nope" },
    });
    expect(res.statusCode).toBe(403);
  });

  // ── Create + fetch + patch + publish round-trip ───────────────────────

  it("creates an article, fetches it, patches it, publishes it", async () => {
    const token = await asOperator();

    // Create
    const createRes = await createArticle(token, {
      title: "Fiber Cut Response",
      summary: "How to respond to a fiber cut",
      body: "Step 1: dispatch crew.",
    });
    expect(createRes.statusCode).toBe(201);
    const article = createRes.json().data;
    expect(article.slug).toBe("fiber-cut-response");
    expect(article.is_published).toBe(false);
    expect(article.author).toBe("op@example.com");

    // Fetch via list
    const listRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/articles?published=all",
      headers: authHeader(token),
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data).toHaveLength(1);

    // Fetch detail
    const detailRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/kb/articles/${article.slug}`,
      headers: authHeader(token),
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().data.title).toBe("Fiber Cut Response");

    // Patch
    const patchRes = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/kb/articles/${article.slug}`,
      headers: authHeader(token),
      payload: { summary: "Updated summary" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().data.summary).toBe("Updated summary");

    // Publish
    const publishRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${article.slug}/publish`,
      headers: authHeader(token),
    });
    expect(publishRes.statusCode).toBe(200);
    expect(publishRes.json().data.is_published).toBe(true);

    // Now visible in default list (published=true)
    const pubList = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/articles",
      headers: authHeader(token),
    });
    expect(pubList.json().data).toHaveLength(1);

    // Unpublish
    const unpubRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${article.slug}/unpublish`,
      headers: authHeader(token),
    });
    expect(unpubRes.statusCode).toBe(200);
    expect(unpubRes.json().data.is_published).toBe(false);
  });

  // ── Slug auto-derivation ──────────────────────────────────────────────

  it("auto-derives slug from title", async () => {
    const token = await asOperator();
    const res = await createArticle(token, { title: "Customer Reports No Internet!" });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.slug).toBe("customer-reports-no-internet");
  });

  it("uses provided slug over title-derived slug", async () => {
    const token = await asOperator();
    const res = await createArticle(token, { title: "Some Title", slug: "custom-slug" });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.slug).toBe("custom-slug");
  });

  // ── Slug dedupe ───────────────────────────────────────────────────────

  it("deduplicates slug when title collides", async () => {
    const token = await asOperator();
    const r1 = await createArticle(token, { title: "Billing Dispute" });
    const r2 = await createArticle(token, { title: "Billing Dispute" });
    const r3 = await createArticle(token, { title: "Billing Dispute" });
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r3.statusCode).toBe(201);
    expect(r1.json().data.slug).toBe("billing-dispute");
    expect(r2.json().data.slug).toBe("billing-dispute-2");
    expect(r3.json().data.slug).toBe("billing-dispute-3");
  });

  // ── Tags ──────────────────────────────────────────────────────────────

  it("adds and removes a tag on an article", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "Tagged Article" });
    const slug = art.json().data.slug;

    // Add tag
    const addRes = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${slug}/tags`,
      headers: authHeader(token),
      payload: { tag_slug: "billing" },
    });
    expect(addRes.statusCode).toBe(204);

    // Verify via detail
    const detail = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/kb/articles/${slug}`,
      headers: authHeader(token),
    });
    const tags = detail.json().data.tags;
    expect(tags.some((t: { slug: string }) => t.slug === "billing")).toBe(true);

    // Remove tag
    const removeRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/kb/articles/${slug}/tags/billing`,
      headers: authHeader(token),
    });
    expect(removeRes.statusCode).toBe(204);

    const detail2 = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/kb/articles/${slug}`,
      headers: authHeader(token),
    });
    expect(detail2.json().data.tags).toHaveLength(0);
  });

  it("returns 404 adding a non-existent tag", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "No Tag Article" });
    const slug = art.json().data.slug;

    const res = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${slug}/tags`,
      headers: authHeader(token),
      payload: { tag_slug: "does-not-exist" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("tag list includes article counts", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "Count Test" });
    const slug = art.json().data.slug;

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${slug}/tags`,
      headers: authHeader(token),
      payload: { tag_slug: "billing" },
    });

    const tagsRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/tags",
      headers: authHeader(token),
    });
    const billing = tagsRes.json().data.find((t: { slug: string }) => t.slug === "billing");
    expect(billing.article_count).toBe(1);
  });

  it("blocks tag deletion when articles reference it", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "Blocking Tag Test" });
    const slug = art.json().data.slug;

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${slug}/tags`,
      headers: authHeader(token),
      payload: { tag_slug: "billing" },
    });

    const delRes = await ctx.app.inject({
      method: "DELETE",
      url: "/api/v1/kb/tags/billing",
      headers: authHeader(token),
    });
    expect(delRes.statusCode).toBe(409);
  });

  // ── FTS search ────────────────────────────────────────────────────────

  it("FTS search returns matching published articles ranked by relevance", async () => {
    const token = await asOperator();

    const r1 = await createArticle(token, {
      title: "Calix provisioning guide",
      body: "Calix is the platform used for fiber provisioning on our network.",
      is_published: true,
    });
    const r2 = await createArticle(token, {
      title: "Billing dispute resolution",
      body: "Handle billing complaints by checking the invoice history.",
      is_published: true,
    });
    // Unpublished -- should NOT appear
    await createArticle(token, {
      title: "Calix internal notes",
      body: "Calix internal calix calix calix.",
      is_published: false,
    });

    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);

    const searchRes = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/search?q=calix",
      headers: authHeader(token),
    });
    expect(searchRes.statusCode).toBe(200);
    const hits = searchRes.json().data;
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].slug).toBe(r1.json().data.slug);
    // Unpublished article must not appear
    expect(hits.every((h: { slug: string }) => h.slug !== "calix-internal-notes")).toBe(true);
  });

  it("search returns 400 when q is missing", async () => {
    const token = await asOperator();
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/search",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(400);
  });

  // ── view_count ────────────────────────────────────────────────────────

  it("increments view_count on GET detail", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "View Counter" });
    const slug = art.json().data.slug;

    await ctx.app.inject({ method: "GET", url: `/api/v1/kb/articles/${slug}`, headers: authHeader(token) });
    await ctx.app.inject({ method: "GET", url: `/api/v1/kb/articles/${slug}`, headers: authHeader(token) });

    // Wait briefly for async update
    await new Promise((r) => setTimeout(r, 50));

    const r = await ctx.db.query("SELECT view_count FROM kb_article WHERE slug = $1", [slug]);
    expect(r.rows[0].view_count).toBeGreaterThanOrEqual(1);
  });

  // ── Delete ────────────────────────────────────────────────────────────

  it("deletes an article", async () => {
    const token = await asOperator();
    const art = await createArticle(token, { title: "Delete Me" });
    const slug = art.json().data.slug;

    const delRes = await ctx.app.inject({
      method: "DELETE",
      url: `/api/v1/kb/articles/${slug}`,
      headers: authHeader(token),
    });
    expect(delRes.statusCode).toBe(204);

    const fetchRes = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/kb/articles/${slug}`,
      headers: authHeader(token),
    });
    expect(fetchRes.statusCode).toBe(404);
  });

  // ── Filter by tag ─────────────────────────────────────────────────────

  it("filters articles by tag", async () => {
    const token = await asOperator();
    const r1 = await createArticle(token, { title: "Billing Article", is_published: true });
    const r2 = await createArticle(token, { title: "Outage Article", is_published: true });

    await ctx.app.inject({
      method: "POST",
      url: `/api/v1/kb/articles/${r1.json().data.slug}/tags`,
      headers: authHeader(token),
      payload: { tag_slug: "billing" },
    });

    const filtered = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/kb/articles?tag=billing",
      headers: authHeader(token),
    });
    expect(filtered.json().data).toHaveLength(1);
    expect(filtered.json().data[0].slug).toBe(r1.json().data.slug);

    // The outage article should not be in the billing-filtered list
    const slugs = filtered.json().data.map((a: { slug: string }) => a.slug);
    expect(slugs).not.toContain(r2.json().data.slug);
  });
});
