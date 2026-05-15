/**
 * Route guards for role-based access control.
 *
 * Usage on a Fastify route:
 *
 *   app.post("/accounts/:id/cancel", {
 *     onRequest: [app.authenticate, requireRole("operator")],
 *     schema: ...,
 *   }, async (request, reply) => { ... });
 *
 * The base `app.authenticate` runs first and decorates request.user
 * with the JWT payload. requireRole(role) then checks the role
 * hierarchy (admin > operator > read_only) and returns 403 if the
 * user's role is below the required level.
 *
 * Convenience: `requireOperator` and `requireAdmin` cover the two
 * most common levels.
 *
 * requireCustomer enforces role === 'customer' and attaches
 * request.customerAccountId for use in downstream handlers.
 */

import type { FastifyReply, FastifyRequest } from "fastify";

import { hasRole, type Role, type JwtPayload } from "./services/auth.js";
import type { CustomerJwtPayload } from "./services/customer-auth.js";

// Module augmentation so handlers can type-safely read customerAccountId.
declare module "fastify" {
  interface FastifyRequest {
    customerAccountId?: string;
  }
}

export function requireRole(required: Role) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    const payload = (request as FastifyRequest & { user?: JwtPayload }).user;
    if (!payload) return reply.unauthorized("Not authenticated");
    if (!hasRole(payload.role, required)) {
      return reply.forbidden(
        `Role '${payload.role}' is below required level '${required}'`,
      );
    }
  };
}

export const requireOperator = requireRole("operator");
export const requireAdmin = requireRole("admin");

/**
 * Attaches request.customerAccountId for downstream handlers.
 * Returns 403 if the token is not a customer token.
 */
export async function requireCustomer(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const payload = (request as FastifyRequest & { user?: CustomerJwtPayload }).user;
  if (!payload) return reply.unauthorized("Not authenticated");
  if (payload.role !== "customer") {
    return reply.forbidden("Customer token required");
  }
  request.customerAccountId = payload.account_id;
}

/**
 * Helper for activity-log writes: pulls a stable "actor" string from
 * the JWT payload to record on the activity row. Falls back to "system"
 * if the request isn't authenticated (e.g. internal webhook handlers).
 */
export function actorFromRequest(request: FastifyRequest): string {
  const payload = (request as FastifyRequest & { user?: JwtPayload }).user;
  if (!payload) return "system";
  // email is more readable in audit reports than the UUID; both available
  // if needed via the JWT payload, but the activity table only stores
  // one TEXT column, so we use email.
  return payload.email;
}
