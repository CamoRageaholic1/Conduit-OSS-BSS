/**
 * Knowledge Base routes.
 *
 *   GET    /kb/articles                list (filters: tag, q, published, limit, offset)
 *   POST   /kb/articles                create
 *   GET    /kb/articles/:slug          detail (increments view_count async)
 *   PATCH  /kb/articles/:slug          update
 *   DELETE /kb/articles/:slug          hard delete
 *   POST   /kb/articles/:slug/tags     add tag
 *   DELETE /kb/articles/:slug/tags/:tagSlug  remove tag
 *   POST   /kb/articles/:slug/publish  publish
 *   POST   /kb/articles/:slug/unpublish unpublish
 *   GET    /kb/tags                    list tags with article counts
 *   POST   /kb/tags                    create tag
 *   DELETE /kb/tags/:slug              delete tag (only if no articles)
 *   GET    /kb/search?q=              FTS search across published articles
 */

import { FastifyInstance } from "fastify";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
}

async function uniqueSlug(db: any, base: string): Promise<string> {
  const r = await db.query(
    "SELECT slug FROM kb_article WHERE slug = $1 OR slug LIKE $2 ORDER BY slug",
    [base, `${base}-%`],
  );
  if (r.rowCount === 0) return base;
  const existing = new Set<string>(r.rows.map((row: any) => row.slug));
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

export async function kbRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── Tags ──────────────────────────────────────────────────────────────

  app.get("/kb/tags", { onRequest: [authenticate] }, async (_req, reply) => {
    const r = await db.query(`
      SELECT t.id, t.slug, t.name,
             count(at.article_id)::int AS article_count
        FROM kb_tag t
        LEFT JOIN kb_article_tag at ON at.tag_id = t.id
       GROUP BY t.id
       ORDER BY t.name
    `);
    return reply.send({ data: r.rows, count: r.rowCount });
  });

  app.post("/kb/tags", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const body = req.body as { slug?: string; name: string };
    if (!body.name) return reply.badRequest("name is required");
    const slug = body.slug ?? slugify(body.name);
    const r = await db.query(
      `INSERT INTO kb_tag (slug, name) VALUES ($1, $2)
       ON CONFLICT (slug) DO NOTHING
       RETURNING *`,
      [slug, body.name],
    );
    if (r.rowCount === 0) return reply.conflict("Tag slug already exists");
    return reply.code(201).send({ data: r.rows[0] });
  });

  app.delete("/kb/tags/:slug", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const tag = await db.query("SELECT id FROM kb_tag WHERE slug = $1", [slug]);
    if (tag.rowCount === 0) return reply.notFound("Tag not found");
    const linked = await db.query(
      "SELECT 1 FROM kb_article_tag WHERE tag_id = $1 LIMIT 1",
      [tag.rows[0].id],
    );
    if (linked.rowCount > 0) return reply.conflict("Tag has articles; remove associations first");
    await db.query("DELETE FROM kb_tag WHERE id = $1", [tag.rows[0].id]);
    return reply.code(204).send();
  });

  // ── Articles -- list ──────────────────────────────────────────────────

  app.get("/kb/articles", { onRequest: [authenticate] }, async (req, reply) => {
    const q = req.query as {
      tag?: string; q?: string; published?: string;
      limit?: string; offset?: string;
    };
    const limit = Math.min(parseInt(q.limit ?? "50", 10) || 50, 200);
    const offset = parseInt(q.offset ?? "0", 10) || 0;

    // published filter: default true, accepts "false" or "all"
    let publishedFilter: boolean | null = true;
    if (q.published === "false") publishedFilter = false;
    else if (q.published === "all") publishedFilter = null;

    const params: unknown[] = [];
    const conditions: string[] = [];

    if (publishedFilter !== null) {
      params.push(publishedFilter);
      conditions.push(`a.is_published = $${params.length}`);
    }
    if (q.tag) {
      params.push(q.tag);
      conditions.push(`EXISTS (
        SELECT 1 FROM kb_article_tag at2
        JOIN kb_tag t2 ON t2.id = at2.tag_id
        WHERE at2.article_id = a.id AND t2.slug = $${params.length}
      )`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    if (q.q && q.q.trim()) {
      params.push(q.q.trim());
      const qIdx = params.length;
      params.push(limit);
      params.push(offset);
      const rows = await db.query(`
        SELECT a.id, a.slug, a.title, a.summary, a.is_published, a.author,
               a.view_count, a.created_at, a.updated_at,
               ts_rank(a.search_tsv, plainto_tsquery('english', $${qIdx})) AS rank,
               COALESCE(json_agg(json_build_object('slug', t.slug, 'name', t.name))
                 FILTER (WHERE t.id IS NOT NULL), '[]') AS tags
          FROM kb_article a
          LEFT JOIN kb_article_tag at ON at.article_id = a.id
          LEFT JOIN kb_tag t ON t.id = at.tag_id
         ${where}
           AND a.search_tsv @@ plainto_tsquery('english', $${qIdx})
         GROUP BY a.id
         ORDER BY rank DESC
         LIMIT $${qIdx + 1} OFFSET $${qIdx + 2}
      `, params);
      const countR = await db.query(`
        SELECT count(*)::int AS n FROM kb_article a
        ${where} AND a.search_tsv @@ plainto_tsquery('english', $${qIdx})
      `, params.slice(0, qIdx));
      return reply.send({ data: rows.rows, count: countR.rows[0].n });
    }

    params.push(limit);
    params.push(offset);
    const rows = await db.query(`
      SELECT a.id, a.slug, a.title, a.summary, a.is_published, a.author,
             a.view_count, a.created_at, a.updated_at,
             COALESCE(json_agg(json_build_object('slug', t.slug, 'name', t.name))
               FILTER (WHERE t.id IS NOT NULL), '[]') AS tags
        FROM kb_article a
        LEFT JOIN kb_article_tag at ON at.article_id = a.id
        LEFT JOIN kb_tag t ON t.id = at.tag_id
       ${where}
       GROUP BY a.id
       ORDER BY a.updated_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);
    const countR = await db.query(
      `SELECT count(*)::int AS n FROM kb_article a ${where}`,
      params.slice(0, params.length - 2),
    );
    return reply.send({ data: rows.rows, count: countR.rows[0].n });
  });

  // ── Articles -- create ────────────────────────────────────────────────

  app.post("/kb/articles", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const body = req.body as {
      slug?: string; title: string; summary?: string; body: string;
      tag_slugs?: string[]; is_published?: boolean;
    };
    if (!body.title) return reply.badRequest("title is required");
    if (!body.body) return reply.badRequest("body is required");

    const author = actorFromRequest(req);
    const base = body.slug ? body.slug : slugify(body.title);
    const slug = await uniqueSlug(db, base);

    const r = await db.query(
      `INSERT INTO kb_article (slug, title, summary, body, is_published, author)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [slug, body.title, body.summary ?? null, body.body, body.is_published ?? false, author],
    );
    const article = r.rows[0];

    if (body.tag_slugs?.length) {
      const tags = await db.query(
        `SELECT id FROM kb_tag WHERE slug = ANY($1)`,
        [body.tag_slugs],
      );
      for (const tag of tags.rows) {
        await db.query(
          `INSERT INTO kb_article_tag (article_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [article.id, tag.id],
        );
      }
    }

    return reply.code(201).send({ data: article });
  });

  // ── Articles -- detail ────────────────────────────────────────────────

  app.get("/kb/articles/:slug", { onRequest: [authenticate] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const r = await db.query(`
      SELECT a.*, COALESCE(json_agg(json_build_object('slug', t.slug, 'name', t.name))
               FILTER (WHERE t.id IS NOT NULL), '[]') AS tags
        FROM kb_article a
        LEFT JOIN kb_article_tag at ON at.article_id = a.id
        LEFT JOIN kb_tag t ON t.id = at.tag_id
       WHERE a.slug = $1
       GROUP BY a.id
    `, [slug]);
    if (r.rowCount === 0) return reply.notFound("Article not found");
    // Fire-and-forget view count increment
    db.query("UPDATE kb_article SET view_count = view_count + 1 WHERE slug = $1", [slug])
      .catch(() => { /* ignore */ });
    return reply.send({ data: r.rows[0] });
  });

  // ── Articles -- patch ─────────────────────────────────────────────────

  app.patch("/kb/articles/:slug", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const body = req.body as {
      title?: string; summary?: string; body?: string; is_published?: boolean; slug?: string;
    };
    const existing = await db.query("SELECT id FROM kb_article WHERE slug = $1", [slug]);
    if (existing.rowCount === 0) return reply.notFound("Article not found");

    const author = actorFromRequest(req);
    const sets: string[] = ["author = $1"];
    const vals: unknown[] = [author];

    if (body.title !== undefined)        { vals.push(body.title);        sets.push(`title = $${vals.length}`); }
    if (body.summary !== undefined)      { vals.push(body.summary);      sets.push(`summary = $${vals.length}`); }
    if (body.body !== undefined)         { vals.push(body.body);         sets.push(`body = $${vals.length}`); }
    if (body.is_published !== undefined) { vals.push(body.is_published); sets.push(`is_published = $${vals.length}`); }
    if (body.slug !== undefined && body.slug !== slug) {
      const newSlug = await uniqueSlug(db, body.slug);
      vals.push(newSlug);
      sets.push(`slug = $${vals.length}`);
    }

    vals.push(slug);
    const r = await db.query(
      `UPDATE kb_article SET ${sets.join(", ")} WHERE slug = $${vals.length} RETURNING *`,
      vals,
    );
    return reply.send({ data: r.rows[0] });
  });

  // ── Articles -- publish / unpublish ───────────────────────────────────

  app.post("/kb/articles/:slug/publish", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const r = await db.query(
      "UPDATE kb_article SET is_published = true WHERE slug = $1 RETURNING *",
      [slug],
    );
    if (r.rowCount === 0) return reply.notFound("Article not found");
    return reply.send({ data: r.rows[0] });
  });

  app.post("/kb/articles/:slug/unpublish", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const r = await db.query(
      "UPDATE kb_article SET is_published = false WHERE slug = $1 RETURNING *",
      [slug],
    );
    if (r.rowCount === 0) return reply.notFound("Article not found");
    return reply.send({ data: r.rows[0] });
  });

  // ── Articles -- tags ──────────────────────────────────────────────────

  app.post("/kb/articles/:slug/tags", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const body = req.body as { tag_slug: string };
    if (!body.tag_slug) return reply.badRequest("tag_slug is required");

    const art = await db.query("SELECT id FROM kb_article WHERE slug = $1", [slug]);
    if (art.rowCount === 0) return reply.notFound("Article not found");

    const tag = await db.query("SELECT id FROM kb_tag WHERE slug = $1", [body.tag_slug]);
    if (tag.rowCount === 0) return reply.notFound("Tag not found");

    await db.query(
      `INSERT INTO kb_article_tag (article_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [art.rows[0].id, tag.rows[0].id],
    );
    return reply.code(204).send();
  });

  app.delete("/kb/articles/:slug/tags/:tagSlug", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug, tagSlug } = req.params as { slug: string; tagSlug: string };
    const art = await db.query("SELECT id FROM kb_article WHERE slug = $1", [slug]);
    if (art.rowCount === 0) return reply.notFound("Article not found");
    const tag = await db.query("SELECT id FROM kb_tag WHERE slug = $1", [tagSlug]);
    if (tag.rowCount === 0) return reply.notFound("Tag not found");
    await db.query(
      "DELETE FROM kb_article_tag WHERE article_id = $1 AND tag_id = $2",
      [art.rows[0].id, tag.rows[0].id],
    );
    return reply.code(204).send();
  });

  // ── Articles -- delete ────────────────────────────────────────────────

  app.delete("/kb/articles/:slug", { onRequest: [authenticate, requireOperator] }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const r = await db.query("DELETE FROM kb_article WHERE slug = $1 RETURNING id", [slug]);
    if (r.rowCount === 0) return reply.notFound("Article not found");
    return reply.code(204).send();
  });

  // ── Search ────────────────────────────────────────────────────────────

  app.get("/kb/search", { onRequest: [authenticate] }, async (req, reply) => {
    const q = req.query as { q?: string; limit?: string };
    const query = q.q?.trim();
    if (!query) return reply.badRequest("q is required");
    const limit = Math.min(parseInt(q.limit ?? "20", 10) || 20, 50);

    const r = await db.query(`
      SELECT a.slug, a.title, a.summary,
             ts_rank(a.search_tsv, plainto_tsquery('english', $1)) AS rank,
             COALESCE(json_agg(json_build_object('slug', t.slug, 'name', t.name))
               FILTER (WHERE t.id IS NOT NULL), '[]') AS tags
        FROM kb_article a
        LEFT JOIN kb_article_tag at ON at.article_id = a.id
        LEFT JOIN kb_tag t ON t.id = at.tag_id
       WHERE a.is_published = true
         AND a.search_tsv @@ plainto_tsquery('english', $1)
       GROUP BY a.id
       ORDER BY rank DESC
       LIMIT $2
    `, [query, limit]);

    return reply.send({ data: r.rows, count: r.rowCount });
  });
}
