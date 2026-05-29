/**
 * API key authentication service.
 *
 * Generates, stores, and verifies scoped API keys for inbound integrations.
 * Keys use a format of `ck_live_<22-char-random>`. The prefix (first 11 chars
 * of the full token) is stored in plaintext for quick lookup; the SHA-256 hash
 * of the full token is stored for verification.
 *
 * The plaintext token is returned only once on creation; thereafter only
 * the prefix and hash are accessible.
 */

import { createHash, randomBytes } from "crypto";
import type { Pool } from "pg";
import type { FastifyReply, FastifyRequest } from "fastify";

export interface GeneratedApiKey {
  plaintext: string;   // shown to operator once
  prefix: string;      // stored in api_key.prefix
  hash: string;        // sha256 hex digest, stored in api_key.hash
}

export interface VerifiedApiKey {
  keyId: string;
  scopes: string[];
}

/** Produce a new API key triple: plaintext, prefix, hash. */
export function generateApiKey(): GeneratedApiKey {
  // ck_live_ prefix + 22 random bytes as base64url = ~30 char token body
  const random = randomBytes(22).toString("base64url");
  const plaintext = `ck_live_${random}`;
  const prefix = plaintext.slice(0, 11);
  const hash = createHash("sha256").update(plaintext).digest("hex");
  return { plaintext, prefix, hash };
}

/**
 * Verify a plaintext API key against the database.
 * Returns the key id and scopes if active, unrevoked, and unexpired.
 * Updates last_used_at as a side effect.
 */
export async function verifyApiKey(
  plaintext: string,
  db: Pool,
): Promise<VerifiedApiKey | null> {
  const prefix = plaintext.slice(0, 11);
  const hash = createHash("sha256").update(plaintext).digest("hex");

  const r = await db.query(
    `SELECT id, hash, scopes, revoked_at, expires_at
       FROM api_key
      WHERE prefix = $1`,
    [prefix],
  );

  if (r.rowCount === 0) return null;

  const row = r.rows[0];

  if (row.hash !== hash) return null;
  if (row.revoked_at) return null;
  if (row.expires_at && new Date(row.expires_at) < new Date()) return null;

  // Update last_used_at without blocking the caller -- best effort
  void db.query(
    `UPDATE api_key SET last_used_at = now() WHERE id = $1`,
    [row.id],
  );

  return { keyId: row.id, scopes: row.scopes as string[] };
}

/**
 * Fastify preHandler hook that enforces at least one required scope is
 * present on the verified API key. Must run after API key auth has already
 * populated request.apiKeyScopes.
 */
export function requireScope(...required: string[]) {
  return async function (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const scopes = (request as any).apiKeyScopes as string[] | undefined;
    if (!scopes) {
      return reply.forbidden("API key authentication required");
    }
    const hasScope = required.some((s) => scopes.includes(s));
    if (!hasScope) {
      return reply.forbidden(
        `API key lacks required scope. Need one of: ${required.join(", ")}`,
      );
    }
  };
}
