/**
 * Operator routes for provisioning customer logins.
 *
 *   POST   /accounts/:id/customer-users   create customer login
 *   GET    /accounts/:id/customer-users   list logins for account
 *   DELETE /customer-users/:id            deactivate
 *   POST   /customer-users/:id/reset      generate temp password
 */

import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";

import { requireOperator } from "../auth-guards.js";
import { hashPassword } from "../services/customer-auth.js";

function randomPassword(): string {
  return crypto.randomBytes(12).toString("base64url").slice(0, 16);
}

export async function customerUserRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.post(
    "/accounts/:id/customer-users",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id: accountId } = request.params as { id: string };
      const { email, password } = (request.body ?? {}) as {
        email?: string;
        password?: string;
      };

      if (!email) return reply.badRequest("email is required");

      const acct = await db.query(`SELECT id FROM account WHERE id = $1`, [accountId]);
      if (acct.rowCount === 0) return reply.notFound("Account not found");

      const plaintext = password ?? randomPassword();
      const hash = await hashPassword(plaintext);

      const r = await db.query(
        `INSERT INTO customer_user (account_id, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, account_id, email, is_active, created_at`,
        [accountId, email.toLowerCase(), hash],
      );

      const responseBody: Record<string, unknown> = { data: r.rows[0] };
      if (!password) {
        responseBody.generated_password = plaintext;
      }

      return reply.status(201).send(responseBody);
    },
  );

  app.get(
    "/accounts/:id/customer-users",
    { onRequest: [authenticate, requireOperator] },
    async (request) => {
      const { id: accountId } = request.params as { id: string };

      const r = await db.query(
        `SELECT id, account_id, email, is_active, last_login_at, created_at
           FROM customer_user
          WHERE account_id = $1
          ORDER BY created_at`,
        [accountId],
      );

      return { data: r.rows, count: r.rowCount };
    },
  );

  app.delete(
    "/customer-users/:id",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const r = await db.query(
        `UPDATE customer_user SET is_active = false, updated_at = now()
          WHERE id = $1
          RETURNING id, email, is_active`,
        [id],
      );

      if (r.rowCount === 0) return reply.notFound("Customer user not found");
      return { data: r.rows[0] };
    },
  );

  app.post(
    "/customer-users/:id/reset",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const r = await db.query(
        `SELECT id FROM customer_user WHERE id = $1`,
        [id],
      );
      if (r.rowCount === 0) return reply.notFound("Customer user not found");

      const newPassword = randomPassword();
      const hash = await hashPassword(newPassword);

      await db.query(
        `UPDATE customer_user
            SET password_hash = $1,
                password_reset_token = NULL,
                password_reset_token_expires = NULL,
                updated_at = now()
          WHERE id = $2`,
        [hash, id],
      );

      return { data: { id, generated_password: newPassword } };
    },
  );
}
