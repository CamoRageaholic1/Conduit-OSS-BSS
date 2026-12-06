/**
 * Build a Fastify app instance without listening on a port.
 *
 * Extracted from index.ts so tests can spin up an isolated app with a
 * test DB pool + fake Temporal client and exercise routes via
 * `app.inject()` -- no port allocation, no test ordering races.
 */

import Fastify, {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import sensible from "@fastify/sensible";
import jwt from "@fastify/jwt";
import { types as pgTypes, Pool } from "pg";
import type { Client as TemporalClient } from "@temporalio/client";

// pg returns BIGINT (OID 20) and NUMERIC (OID 1700) as strings by default
// to dodge JS precision loss. Our *_cents columns are BIGINT but never
// exceed Number.MAX_SAFE_INTEGER; routes + tests expect numbers. Parse
// as Number globally so route handlers and tests see numeric values.
pgTypes.setTypeParser(20, (v) => parseInt(v, 10));
pgTypes.setTypeParser(1700, (v) => parseFloat(v));

import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { accountRoutes } from "./routes/accounts.js";
import { productRoutes } from "./routes/products.js";
import { productCategoryRoutes } from "./routes/product-categories.js";
import { bundleRoutes } from "./routes/bundles.js";
import { discountRoutes } from "./routes/discounts.js";
import { feeRoutes } from "./routes/fees.js";
import { subscriptionRoutes } from "./routes/subscriptions.js";
import { invoiceRoutes } from "./routes/invoices.js";
import { paymentMethodRoutes } from "./routes/payment-methods.js";
import { billingRoutes } from "./routes/billing.js";
import { dunningRoutes } from "./routes/dunning.js";
import { orderRoutes } from "./routes/orders.js";
import { ticketRoutes } from "./routes/tickets.js";
import { technicianRoutes } from "./routes/technicians.js";
import { technicianScheduleRoutes } from "./routes/technician-schedule.js";
import { dispatchRoutes } from "./routes/dispatch.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { auditRoutes } from "./routes/audit.js";
import { incidentRoutes } from "./routes/incidents.js";
import { customerAuthRoutes } from "./routes/customer-auth.js";
import { customerPortalRoutes } from "./routes/customer-portal.js";
import { customerUserRoutes } from "./routes/customer-users.js";
import { settingsRoutes } from "./routes/settings.js";
import { reportRoutes } from "./routes/reports.js";
import { coverageAreaRoutes } from "./routes/coverage-areas.js";
import { userRoutes } from "./routes/users.js";
import { integrationRoutes } from "./routes/integrations.js";
import { communicationRoutes } from "./routes/communications.js";
import { kbRoutes } from "./routes/kb.js";

export interface BuildAppOptions {
  db: Pool;
  /** Production passes a real Temporal Client; tests pass a stub. */
  temporal: TemporalClient | unknown;
  jwtSecret: string;
  /** Override the Fastify logger -- tests usually pass false to silence. */
  logger?: boolean | Record<string, unknown>;
}

/** Route pattern prefix of the customer portal API (login, me, bills, tickets). */
const CUSTOMER_ROUTE_PREFIX = "/api/v1/customer/";

/**
 * True when the matched route is a customer-portal route. Reads the route
 * pattern Fastify matched, not the raw URL, so a query string or an encoded
 * path segment cannot change the answer.
 */
function isCustomerRoute(request: FastifyRequest): boolean {
  const pattern = request.routeOptions?.url ?? "";
  return pattern.startsWith(CUSTOMER_ROUTE_PREFIX);
}

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? {
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
    },
  });

  await app.register(cors, { origin: true });
  await app.register(sensible);
  await app.register(jwt, { secret: opts.jwtSecret });

  app.decorate(
    "authenticate",
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        await request.jwtVerify();
      } catch {
        return reply.unauthorized("Missing or invalid token");
      }
      // Customer-portal tokens are signed with the same secret as staff
      // tokens, and many staff read routes are guarded by `authenticate`
      // alone. Confine a customer token to the portal routes here, in the
      // one hook every guarded route runs, so a staff route cannot be
      // reached with one whether or not it also names a role guard.
      const role = (request.user as { role?: string } | undefined)?.role;
      if (role === "customer" && !isCustomerRoute(request)) {
        return reply.forbidden("Customer tokens are limited to the customer portal");
      }
    },
  );

  app.decorate("db", opts.db);
  app.decorate("temporal", opts.temporal as TemporalClient);

  await app.register(healthRoutes);
  await app.register(authRoutes, { prefix: "/api/v1" });
  await app.register(accountRoutes, { prefix: "/api/v1" });
  await app.register(productRoutes, { prefix: "/api/v1" });
  await app.register(productCategoryRoutes, { prefix: "/api/v1" });
  await app.register(bundleRoutes, { prefix: "/api/v1" });
  await app.register(discountRoutes, { prefix: "/api/v1" });
  await app.register(feeRoutes, { prefix: "/api/v1" });
  await app.register(subscriptionRoutes, { prefix: "/api/v1" });
  await app.register(invoiceRoutes, { prefix: "/api/v1" });
  await app.register(paymentMethodRoutes, { prefix: "/api/v1" });
  await app.register(billingRoutes, { prefix: "/api/v1" });
  await app.register(dunningRoutes, { prefix: "/api/v1" });
  await app.register(orderRoutes, { prefix: "/api/v1" });
  await app.register(ticketRoutes, { prefix: "/api/v1" });
  await app.register(technicianRoutes, { prefix: "/api/v1" });
  await app.register(technicianScheduleRoutes, { prefix: "/api/v1" });
  await app.register(dispatchRoutes, { prefix: "/api/v1" });
  await app.register(analyticsRoutes, { prefix: "/api/v1" });
  await app.register(auditRoutes, { prefix: "/api/v1" });
  await app.register(incidentRoutes, { prefix: "/api/v1" });
  await app.register(customerAuthRoutes, { prefix: "/api/v1" });
  await app.register(customerPortalRoutes, { prefix: "/api/v1" });
  await app.register(customerUserRoutes, { prefix: "/api/v1" });
  await app.register(settingsRoutes, { prefix: "/api/v1" });
  await app.register(reportRoutes, { prefix: "/api/v1" });
  await app.register(coverageAreaRoutes, { prefix: "/api/v1" });
  await app.register(userRoutes, { prefix: "/api/v1" });
  await app.register(integrationRoutes, { prefix: "/api/v1" });
  await app.register(communicationRoutes, { prefix: "/api/v1" });
  await app.register(kbRoutes, { prefix: "/api/v1" });

  return app;
}
