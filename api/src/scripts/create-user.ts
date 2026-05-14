/**
 * Create a Conduit admin/operator user from the command line.
 *
 * Usage:
 *   DATABASE_URL=postgresql://... \
 *     npx tsx api/src/scripts/create-user.ts \
 *       --email david@example.com \
 *       --password 'somelongrandomstring' \
 *       --role admin \
 *       --name 'David Osisek'
 *
 * Run this once on a fresh DB to make the first login possible.
 * Subsequent users can be created via the admin UI later (TODO).
 */

import { Pool } from "pg";

import { hashPassword, type Role } from "../services/auth.js";

function arg(name: string): string | undefined {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

async function main() {
  const email = arg("email");
  const password = arg("password");
  const role = (arg("role") ?? "operator") as Role;
  const displayName = arg("name");

  if (!email || !password) {
    console.error("Usage: create-user --email <e> --password <p> [--role admin|operator|read_only] [--name <name>]");
    process.exit(2);
  }
  if (!["admin", "operator", "read_only"].includes(role)) {
    console.error(`Invalid role: ${role}`);
    process.exit(2);
  }
  if (password.length < 12) {
    console.error("Password must be at least 12 characters.");
    process.exit(2);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL env var is required.");
    process.exit(2);
  }

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const hash = await hashPassword(password);
    const r = await pool.query(
      `INSERT INTO app_user (email, password_hash, display_name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             display_name  = COALESCE(EXCLUDED.display_name, app_user.display_name),
             role          = EXCLUDED.role,
             updated_at    = now()
       RETURNING id, email, role, status, created_at`,
      [email.toLowerCase(), hash, displayName ?? null, role],
    );
    console.log("User upserted:");
    console.log(JSON.stringify(r.rows[0], null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("create-user failed:", err);
  process.exit(1);
});
