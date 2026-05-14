/**
 * Authentication service -- password verification + user lookup.
 *
 * Stateless: no session table, no refresh tokens. The JWT is signed
 * by the API with JWT_SECRET (env), carries {sub, email, role}, and
 * is verified on each request by the Fastify auth hook.
 *
 * If/when we need token rotation or revocation, add an `app_session`
 * table and a `jti` claim that gets checked against it.
 */

import bcrypt from "bcryptjs";
import type { Pool } from "pg";

const BCRYPT_ROUNDS = 12;

export type Role = "admin" | "operator" | "read_only";

export interface AppUser {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
  status: "active" | "disabled";
}

export interface JwtPayload {
  sub: string;      // user id
  email: string;
  role: Role;
}

export async function findUserByEmail(
  db: Pool,
  email: string,
): Promise<AppUser & { password_hash: string } | null> {
  const result = await db.query(
    `SELECT id, email, display_name, role, status, password_hash
       FROM app_user WHERE email = $1`,
    [email],
  );
  if (result.rowCount === 0) return null;
  return result.rows[0];
}

export async function findUserById(
  db: Pool,
  id: string,
): Promise<AppUser | null> {
  const result = await db.query(
    `SELECT id, email, display_name, role, status FROM app_user WHERE id = $1`,
    [id],
  );
  if (result.rowCount === 0) return null;
  return result.rows[0];
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/** Record a successful login for audit / "last seen". */
export async function recordLogin(db: Pool, userId: string): Promise<void> {
  await db.query(
    `UPDATE app_user SET last_login_at = now(), updated_at = now() WHERE id = $1`,
    [userId],
  );
}

/**
 * Role hierarchy check: returns true if `userRole` has at least the
 * privilege of `required`. Used by route guards in pass 4.
 */
export function hasRole(userRole: Role, required: Role): boolean {
  const order: Record<Role, number> = {
    read_only: 0,
    operator: 1,
    admin: 2,
  };
  return order[userRole] >= order[required];
}
