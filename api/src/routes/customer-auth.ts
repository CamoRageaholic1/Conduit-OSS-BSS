/**
 * Customer auth routes -- login, me, change-password, password reset.
 *
 *   POST  /customer/login
 *   POST  /customer/logout          (client-side token drop; 204 for parity)
 *   GET   /customer/me              (requireCustomer)
 *   POST  /customer/change-password (requireCustomer)
 *   POST  /customer/request-password-reset
 *   POST  /customer/reset-password
 */

import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";

import {
  findCustomerByEmail,
  findCustomerById,
  hashPassword,
  issueCustomerToken,
  recordCustomerLogin,
  verifyPassword,
} from "../services/customer-auth.js";
import { requireCustomer } from "../auth-guards.js";
import {
  customerLoginSchema,
  customerChangePasswordSchema,
  customerRequestResetSchema,
  customerResetPasswordSchema,
} from "../schemas.js";

export async function customerAuthRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.post(
    "/customer/login",
    { schema: customerLoginSchema },
    async (request, reply) => {
      const { email, password } = request.body as { email: string; password: string };

      const user = await findCustomerByEmail(db, email);
      if (!user || !user.is_active) {
        return reply.unauthorized("Invalid email or password");
      }

      const ok = await verifyPassword(password, user.password_hash);
      if (!ok) return reply.unauthorized("Invalid email or password");

      await recordCustomerLogin(db, user.id);
      const token = issueCustomerToken(app, user);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      return {
        data: {
          token,
          expires_at: expiresAt,
          customer: {
            id: user.id,
            email: user.email,
            account_id: user.account_id,
          },
        },
      };
    },
  );

  app.post("/customer/logout", async (_request, reply) => {
    return reply.status(204).send();
  });

  app.get(
    "/customer/me",
    { onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const payload = (request as any).user as { sub: string; account_id: string };
      const user = await findCustomerById(db, payload.sub);
      if (!user) return reply.unauthorized("Customer not found");

      const acct = await db.query(
        `SELECT id, account_number, status, billing_day FROM account WHERE id = $1`,
        [payload.account_id],
      );

      return {
        data: {
          id: user.id,
          email: user.email,
          account_id: user.account_id,
          last_login_at: user.last_login_at,
          account: acct.rows[0] ?? null,
        },
      };
    },
  );

  app.post(
    "/customer/change-password",
    { schema: customerChangePasswordSchema, onRequest: [authenticate, requireCustomer] },
    async (request, reply) => {
      const { current_password, new_password } = request.body as {
        current_password: string;
        new_password: string;
      };
      const payload = (request as any).user as { sub: string };

      const r = await db.query(
        `SELECT id, password_hash FROM customer_user WHERE id = $1`,
        [payload.sub],
      );
      if (r.rowCount === 0) return reply.unauthorized("Customer not found");
      const row = r.rows[0];

      const ok = await verifyPassword(current_password, row.password_hash);
      if (!ok) return reply.unauthorized("Current password is incorrect");

      const newHash = await hashPassword(new_password);
      await db.query(
        `UPDATE customer_user SET password_hash = $1, updated_at = now() WHERE id = $2`,
        [newHash, payload.sub],
      );

      return reply.status(204).send();
    },
  );

  app.post(
    "/customer/request-password-reset",
    { schema: customerRequestResetSchema },
    async (request, reply) => {
      const { email } = request.body as { email: string };

      // Always 204 -- don't leak whether the email exists.
      const user = await findCustomerByEmail(db, email);
      if (user && user.is_active) {
        const token = crypto.randomBytes(32).toString("hex");
        const expires = new Date(Date.now() + 60 * 60 * 1000);
        await db.query(
          `UPDATE customer_user
              SET password_reset_token = $1,
                  password_reset_token_expires = $2,
                  updated_at = now()
            WHERE id = $3`,
          [token, expires, user.id],
        );
        // TODO(email): wire Resend/SES here to deliver the reset link.
        app.log.info(
          `Password reset URL: /customer/reset-password?token=${token}`,
        );
      }

      return reply.status(204).send();
    },
  );

  app.post(
    "/customer/reset-password",
    { schema: customerResetPasswordSchema },
    async (request, reply) => {
      const { token, new_password } = request.body as {
        token: string;
        new_password: string;
      };

      const r = await db.query(
        `SELECT id FROM customer_user
          WHERE password_reset_token = $1
            AND password_reset_token_expires > now()
            AND is_active = true`,
        [token],
      );
      if (r.rowCount === 0) return reply.unauthorized("Token invalid or expired");

      const newHash = await hashPassword(new_password);
      await db.query(
        `UPDATE customer_user
            SET password_hash = $1,
                password_reset_token = NULL,
                password_reset_token_expires = NULL,
                updated_at = now()
          WHERE id = $2`,
        [newHash, r.rows[0].id],
      );

      return reply.status(204).send();
    },
  );
}
