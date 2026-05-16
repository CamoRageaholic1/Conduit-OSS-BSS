/**
 * Org-level settings routes.
 *
 *   GET   /settings  -- requireOperator. Returns the singleton row.
 *   PATCH /settings  -- requireAdmin.    Partial update + audit write.
 *
 * In-process cache (60s TTL) so hot paths (invoice render) don't pay
 * a DB round-trip on every call. PATCH invalidates immediately.
 */

import { FastifyInstance } from "fastify";

import { patchSettingsSchema } from "../schemas.js";
import { actorFromRequest, requireAdmin, requireOperator } from "../auth-guards.js";

interface SettingsRow {
  id: number;
  org_name: string;
  bills_from_name: string | null;
  bills_from_email: string | null;
  bills_from_phone: string | null;
  support_email: string | null;
  support_phone: string | null;
  mailing_address: string | null;
  default_ticket_queue: string | null;
  business_hours: Record<string, [string, string] | null>;
  time_zone: string;
  currency: string;
  invoice_terms_days: number;
  invoice_footer_text: string | null;
  created_at: string;
  updated_at: string;
}

// 60-second in-process LRU (single-entry since there's only one settings row).
let _cache: { row: SettingsRow; expiresAt: number } | null = null;

function cacheGet(): SettingsRow | null {
  if (_cache && _cache.expiresAt > Date.now()) return _cache.row;
  return null;
}

function cacheSet(row: SettingsRow): void {
  _cache = { row, expiresAt: Date.now() + 60_000 };
}

function cacheInvalidate(): void {
  _cache = null;
}

export async function settingsRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get("/settings", {
    onRequest: [authenticate, requireOperator],
  }, async (_req, reply) => {
    const cached = cacheGet();
    if (cached) return reply.send({ data: cached });

    const r = await db.query("SELECT * FROM org_settings WHERE id = 1");
    const row: SettingsRow = r.rows[0];
    cacheSet(row);
    return reply.send({ data: row });
  });

  app.patch("/settings", {
    onRequest: [authenticate, requireAdmin],
    schema: patchSettingsSchema,
  }, async (request, reply) => {
    const body = request.body as Partial<Omit<SettingsRow, "id" | "created_at" | "updated_at">>;

    // Defense-in-depth: even though AJV with additionalProperties:false
    // rejects unknown body keys, also filter here so the SQL builder
    // can never interpolate an attacker-controlled column name if
    // schema validation is ever bypassed or relaxed.
    const ALLOWED_COLUMNS = new Set<string>([
      "org_name", "bills_from_name", "bills_from_email", "bills_from_phone",
      "support_email", "support_phone", "mailing_address",
      "default_ticket_queue", "business_hours", "time_zone",
      "currency", "invoice_terms_days", "invoice_footer_text",
    ]);
    const keys = (Object.keys(body) as (keyof typeof body)[])
      .filter((k) => ALLOWED_COLUMNS.has(k as string));
    if (keys.length === 0) {
      const r = await db.query("SELECT * FROM org_settings WHERE id = 1");
      return reply.send({ data: r.rows[0] });
    }

    const setClauses = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
    const values = keys.map((k) => {
      const v = body[k];
      return typeof v === "object" && v !== null ? JSON.stringify(v) : v;
    });

    const before = await db.query("SELECT * FROM org_settings WHERE id = 1");
    const beforeRow: SettingsRow = before.rows[0];

    const r = await db.query(
      `UPDATE org_settings SET ${setClauses} WHERE id = 1 RETURNING *`,
      values,
    );
    const updated: SettingsRow = r.rows[0];

    cacheInvalidate();

    const diff: Record<string, { before: unknown; after: unknown }> = {};
    for (const k of keys) {
      diff[k] = { before: (beforeRow as any)[k], after: (updated as any)[k] };
    }

    // entity_id is UUID-typed; org_settings is a singleton integer-key
    // row, so leave entity_id NULL and let the entity_type + details
    // describe the change.
    await db.query(
      `INSERT INTO activity (actor, action, entity_type, details)
       VALUES ($1, 'update_settings', 'org_settings', $2)`,
      [actorFromRequest(request), JSON.stringify(diff)],
    );

    return reply.send({ data: updated });
  });
}

// Exported so the invoice renderer can call it without re-importing the cache.
export { cacheInvalidate as invalidateSettingsCache };
