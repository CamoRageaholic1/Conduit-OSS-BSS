/**
 * Authentication routes -- login + current-user.
 *
 *   POST /auth/login   { email, password } -> { token, user }
 *   GET  /auth/me                          -> { user }   (requires Authorization)
 *
 * The login endpoint returns a JWT (12-hour expiry by default). Clients
 * include it on subsequent requests as `Authorization: Bearer <jwt>`.
 * Fastify's preHandler hook on protected routes validates the token
 * and decorates request.user with the decoded payload.
 */

import { FastifyInstance } from "fastify";

import {
  findUserByEmail,
  findUserById,
  recordLogin,
  verifyPassword,
} from "../services/auth.js";

const loginSchema = {
  body: {
    type: "object",
    required: ["email", "password"],
    additionalProperties: false,
    properties: {
      email: { type: "string", format: "email" },
      password: { type: "string", minLength: 1 },
    },
  },
} as const;

export async function authRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  app.post("/auth/login", { schema: loginSchema }, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    const user = await findUserByEmail(db, email.toLowerCase());
    if (!user) {
      // Generic message -- don't leak whether the email exists.
      return reply.unauthorized("Invalid email or password");
    }
    if (user.status !== "active") {
      return reply.unauthorized("Account is disabled");
    }

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      return reply.unauthorized("Invalid email or password");
    }

    await recordLogin(db, user.id);

    const token = app.jwt.sign(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
      },
      { expiresIn: "12h" },
    );

    return {
      data: {
        token,
        user: {
          id: user.id,
          email: user.email,
          display_name: user.display_name,
          role: user.role,
        },
      },
    };
  });

  // Returns current user as known by the JWT (verified by the
  // preHandler hook in index.ts). Useful for the UI to bootstrap
  // its auth context on page reload.
  app.get(
    "/auth/me",
    { onRequest: [(app as any).authenticate] },
    async (request, reply) => {
      const payload = (request as any).user as { sub: string };
      const user = await findUserById(db, payload.sub);
      if (!user) return reply.unauthorized("User not found");
      return {
        data: {
          id: user.id,
          email: user.email,
          display_name: user.display_name,
          role: user.role,
        },
      };
    },
  );
}
