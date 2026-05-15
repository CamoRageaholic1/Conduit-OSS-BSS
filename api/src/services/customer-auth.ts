/**
 * Customer authentication service.
 *
 * Mirrors services/auth.ts but uses the customer_user table.
 * Same JWT_SECRET; role='customer' distinguishes customer tokens from
 * operator tokens in route guards.
 */

import bcrypt from "bcryptjs";
import type { Pool } from "pg";
import type { FastifyInstance } from "fastify";

const BCRYPT_ROUNDS = 12;

export interface CustomerUser {
  id: string;
  account_id: string;
  email: string;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface CustomerJwtPayload {
  sub: string;        // customer_user.id
  email: string;
  account_id: string;
  role: "customer";
}

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  plaintext: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(plaintext, hash);
}

export async function findCustomerByEmail(
  db: Pool,
  email: string,
): Promise<(CustomerUser & { password_hash: string }) | null> {
  const r = await db.query(
    `SELECT id, account_id, email, password_hash, is_active,
            last_login_at, created_at
       FROM customer_user WHERE email = $1`,
    [email.toLowerCase()],
  );
  return r.rowCount === 0 ? null : r.rows[0];
}

export async function findCustomerById(
  db: Pool,
  id: string,
): Promise<CustomerUser | null> {
  const r = await db.query(
    `SELECT id, account_id, email, is_active, last_login_at, created_at
       FROM customer_user WHERE id = $1`,
    [id],
  );
  return r.rowCount === 0 ? null : r.rows[0];
}

export async function recordCustomerLogin(db: Pool, id: string): Promise<void> {
  await db.query(
    `UPDATE customer_user SET last_login_at = now(), updated_at = now() WHERE id = $1`,
    [id],
  );
}

export function issueCustomerToken(
  app: FastifyInstance,
  user: CustomerUser,
): string {
  return (app as any).jwt.sign(
    {
      sub: user.id,
      email: user.email,
      account_id: user.account_id,
      role: "customer",
    } satisfies CustomerJwtPayload,
    { expiresIn: "24h" },
  );
}

/** Decode and validate a customer JWT. Throws if missing, invalid, or not role=customer. */
export function verifyCustomerJwt(
  app: FastifyInstance,
  token: string,
): CustomerJwtPayload {
  const payload = (app as any).jwt.verify(token) as CustomerJwtPayload;
  if (payload.role !== "customer") {
    throw new Error("Not a customer token");
  }
  return payload;
}
