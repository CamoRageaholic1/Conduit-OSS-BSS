/**
 * Operator user management routes. All require authentication; mutations
 * require admin role. Accounts are never hard-deleted -- only disabled.
 *
 *   GET    /users                 list (filterable by role, status, email)
 *   POST   /users                 create; returns temp password when generated
 *   GET    /users/:id             detail
 *   PATCH  /users/:id             update display_name / email / role
 *   POST   /users/:id/disable     set status = 'disabled'
 *   POST   /users/:id/enable      set status = 'active'
 *   POST   /users/:id/reset-password  generate new password, return once
 */

import { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";

import { createUserSchema, patchUserSchema } from "../schemas.js";
import { actorFromRequest, requireAdmin } from "../auth-guards.js";
import { hashPassword } from "../services/auth.js";

function generatePassword(): string {
  return randomBytes(12).toString("base64url").slice(0, 16);
}

async function writeUserAudit(
  request: any,
  db: any,
  action: string,
  userId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await db.query(
    `INSERT INTO activity
         (account_id, actor, action, entity_type, entity_id, details)
     VALUES (NULL, $1, $2, 'app_user', $3, $4)`,
    [actorFromRequest(request), action, userId, JSON.stringify(details)],
  );
}

export async function userRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── GET /users ──────────────────────────────────────────────────────

  app.get("/users", { onRequest: [authenticate] }, async (request) => {
    const q = request.query as any;
    let sql = `SELECT id, email, display_name, role, status, last_login_at, created_at
                 FROM app_user WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;
    if (q.status) { sql += ` AND status = $${idx++}`; params.push(q.status); }
    if (q.role)   { sql += ` AND role = $${idx++}`;   params.push(q.role); }
    if (q.q)      { sql += ` AND email ILIKE $${idx++}`; params.push(`%${q.q}%`); }
    sql += " ORDER BY created_at DESC";
    const r = await db.query(sql, params);
    return { data: r.rows, count: r.rowCount };
  });

  // ── POST /users ─────────────────────────────────────────────────────

  app.post(
    "/users",
    { schema: createUserSchema, onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const body = request.body as any;
      const generated = !body.password;
      const plaintext = generated ? generatePassword() : body.password;
      const hash = await hashPassword(plaintext);

      const existing = await db.query(
        `SELECT id FROM app_user WHERE email = $1`,
        [body.email.toLowerCase()],
      );
      if (existing.rowCount > 0) {
        return reply.code(409).send({ error: "Email already in use" });
      }

      const r = await db.query(
        `INSERT INTO app_user (email, password_hash, display_name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, role, status, created_at`,
        [body.email.toLowerCase(), hash, body.display_name ?? null, body.role ?? "operator"],
      );
      const user = r.rows[0];
      await writeUserAudit(request, db, "create_user", user.id, { role: user.role });
      const payload: Record<string, unknown> = { data: user };
      if (generated) payload.temp_password = plaintext;
      return reply.status(201).send(payload);
    },
  );

  // ── GET /users/:id ──────────────────────────────────────────────────

  app.get("/users/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const r = await db.query(
      `SELECT id, email, display_name, role, status, last_login_at, created_at
         FROM app_user WHERE id = $1`,
      [id],
    );
    if (r.rowCount === 0) return reply.notFound("User not found");
    return { data: r.rows[0] };
  });

  // ── PATCH /users/:id ────────────────────────────────────────────────

  app.patch(
    "/users/:id",
    { schema: patchUserSchema, onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const actor = (request as any).user as { sub: string };

      if (body.role !== undefined && actor.sub === id) {
        return reply.code(403).send({ error: "Cannot change your own role" });
      }

      const existing = await db.query(
        `SELECT id FROM app_user WHERE id = $1`, [id],
      );
      if (existing.rowCount === 0) return reply.notFound("User not found");

      if (body.email) {
        const dup = await db.query(
          `SELECT id FROM app_user WHERE email = $1 AND id != $2`,
          [body.email.toLowerCase(), id],
        );
        if (dup.rowCount > 0) return reply.code(409).send({ error: "Email already in use" });
      }

      // Build SET/params in lockstep so the params order always matches
      // the SET clause positions. Normalize email at the same step it
      // gets pushed; no separate index lookup.
      const sets: string[] = [];
      const params: any[] = [];
      let idx = 1;
      for (const field of ["email", "display_name", "role"] as const) {
        if (body[field] !== undefined) {
          sets.push(`${field} = $${idx++}`);
          const value = field === "email" ? String(body.email).toLowerCase() : body[field];
          params.push(value);
        }
      }
      if (sets.length === 0) return reply.badRequest("No fields to update");

      sets.push("updated_at = now()");
      params.push(id);
      const r = await db.query(
        `UPDATE app_user SET ${sets.join(", ")} WHERE id = $${idx} RETURNING
           id, email, display_name, role, status, last_login_at, created_at`,
        params,
      );
      await writeUserAudit(request, db, "update_user", id, body);
      return { data: r.rows[0] };
    },
  );

  // ── POST /users/:id/disable ─────────────────────────────────────────

  app.post(
    "/users/:id/disable",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      // Guard against an admin disabling their own account and locking
      // themselves out of the system.
      const actor = (request as any).user;
      if (actor?.sub === id) {
        return reply.badRequest("You cannot disable your own account");
      }
      const r = await db.query(
        `UPDATE app_user SET status = 'disabled', updated_at = now()
          WHERE id = $1
          RETURNING id, email, display_name, role, status`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("User not found");
      await writeUserAudit(request, db, "disable_user", id, {});
      return { data: r.rows[0] };
    },
  );

  // ── POST /users/:id/enable ──────────────────────────────────────────

  app.post(
    "/users/:id/enable",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const r = await db.query(
        `UPDATE app_user SET status = 'active', updated_at = now()
          WHERE id = $1
          RETURNING id, email, display_name, role, status`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("User not found");
      await writeUserAudit(request, db, "enable_user", id, {});
      return { data: r.rows[0] };
    },
  );

  // ── POST /users/:id/reset-password ──────────────────────────────────

  app.post(
    "/users/:id/reset-password",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params as any;
      const existing = await db.query(
        `SELECT id FROM app_user WHERE id = $1`, [id],
      );
      if (existing.rowCount === 0) return reply.notFound("User not found");

      const plaintext = generatePassword();
      const hash = await hashPassword(plaintext);
      await db.query(
        `UPDATE app_user SET password_hash = $1, updated_at = now() WHERE id = $2`,
        [hash, id],
      );
      await writeUserAudit(request, db, "reset_user_password", id, {});
      return { temp_password: plaintext };
    },
  );
}
