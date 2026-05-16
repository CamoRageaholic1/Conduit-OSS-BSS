/**
 * Tests for API key authentication service.
 *
 * Uses the real Postgres DB via createTestApp helpers so the verify
 * path tests actual SQL lookups (index, hash comparison, revoked_at).
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { Pool } from "pg";

import { generateApiKey, verifyApiKey } from "./api-key-auth.js";

const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://conduit:conduit@localhost:5432/conduit";

let db: Pool;

beforeAll(async () => {
  db = new Pool({ connectionString: DATABASE_URL });
});

afterAll(async () => {
  await db.end();
});

beforeEach(async () => {
  await db.query("DELETE FROM api_key");
});

async function insertKey(opts: {
  plaintext: string;
  prefix: string;
  hash: string;
  scopes?: string[];
  revoked?: boolean;
  expired?: boolean;
}) {
  const expiresAt = opts.expired ? new Date(Date.now() - 1000) : null;
  const revokedAt = opts.revoked ? new Date() : null;
  await db.query(
    `INSERT INTO api_key (name, prefix, hash, scopes, created_by, expires_at, revoked_at)
     VALUES ('test', $1, $2, $3, 'test', $4, $5)`,
    [opts.prefix, opts.hash, opts.scopes ?? ["tickets:read"], expiresAt, revokedAt],
  );
}

describe("generateApiKey", () => {
  it("produces a ck_live_ prefixed plaintext token", () => {
    const { plaintext } = generateApiKey();
    expect(plaintext).toMatch(/^ck_live_/);
  });

  it("prefix is first 11 chars of plaintext", () => {
    const { plaintext, prefix } = generateApiKey();
    expect(prefix).toBe(plaintext.slice(0, 11));
  });

  it("hash is 64-char hex (sha256)", () => {
    const { hash } = generateApiKey();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("two calls produce different tokens", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.plaintext).not.toBe(b.plaintext);
  });
});

describe("verifyApiKey", () => {
  it("returns scopes for a valid active key", async () => {
    const { plaintext, prefix, hash } = generateApiKey();
    await insertKey({ plaintext, prefix, hash, scopes: ["tickets:read", "accounts:read"] });

    const result = await verifyApiKey(plaintext, db);
    expect(result).not.toBeNull();
    expect(result!.scopes).toEqual(["tickets:read", "accounts:read"]);
  });

  it("returns null for unknown prefix", async () => {
    const result = await verifyApiKey("ck_live_xxxxxxxxxx_bogus", db);
    expect(result).toBeNull();
  });

  it("returns null when hash does not match (tampered token)", async () => {
    const { plaintext, prefix, hash } = generateApiKey();
    await insertKey({ plaintext, prefix, hash });

    const tampered = plaintext.slice(0, -3) + "zzz";
    const result = await verifyApiKey(tampered, db);
    expect(result).toBeNull();
  });

  it("returns null for a revoked key", async () => {
    const { plaintext, prefix, hash } = generateApiKey();
    await insertKey({ plaintext, prefix, hash, revoked: true });

    const result = await verifyApiKey(plaintext, db);
    expect(result).toBeNull();
  });

  it("returns null for an expired key", async () => {
    const { plaintext, prefix, hash } = generateApiKey();
    await insertKey({ plaintext, prefix, hash, expired: true });

    const result = await verifyApiKey(plaintext, db);
    expect(result).toBeNull();
  });

  it("updates last_used_at after successful verify", async () => {
    const { plaintext, prefix, hash } = generateApiKey();
    await insertKey({ plaintext, prefix, hash });

    const before = await db.query(`SELECT last_used_at FROM api_key WHERE prefix = $1`, [prefix]);
    expect(before.rows[0].last_used_at).toBeNull();

    await verifyApiKey(plaintext, db);
    // Wait a tick for the async update
    await new Promise((r) => setTimeout(r, 50));

    const after = await db.query(`SELECT last_used_at FROM api_key WHERE prefix = $1`, [prefix]);
    expect(after.rows[0].last_used_at).not.toBeNull();
  });
});
