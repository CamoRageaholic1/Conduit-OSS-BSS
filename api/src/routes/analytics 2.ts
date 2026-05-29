/**
 * Analytics routes -- read-only KPI and trend endpoints.
 *
 *   GET /analytics/kpis?from=YYYY-MM-DD&to=YYYY-MM-DD
 *   GET /analytics/trends?days=30
 *
 * Authentication required; no RBAC beyond "must be logged in" since
 * analytics is read-only.
 */

import { FastifyInstance } from "fastify";

import {
  analyticsKpisQuerySchema,
  analyticsTrendsQuerySchema,
} from "../schemas.js";
import {
  activeCustomers,
  arpu,
  churnRate,
  daysToActivate,
  dispatchCompletionRate,
  dunningConversion,
  mrr,
  mrrTrend,
  openTicketsByPriority,
  slaHitRate,
  ticketVolumeTrend,
} from "../services/analytics.js";

export async function analyticsRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  app.get(
    "/analytics/kpis",
    { schema: analyticsKpisQuerySchema, onRequest: [authenticate] },
    async (request) => {
      const q = request.query as { from?: string; to?: string };
      const window = q.from && q.to
        ? { from: new Date(q.from), to: new Date(q.to) }
        : undefined;

      const [mrrVal, custVal, arpuVal, churnVal, slaVal, dunningVal, daysVal, dispatchVal, openTickets] =
        await Promise.all([
          mrr(db),
          activeCustomers(db),
          arpu(db),
          churnRate(db, window),
          slaHitRate(db, window),
          dunningConversion(db, window),
          daysToActivate(db, window),
          dispatchCompletionRate(db, window),
          openTicketsByPriority(db),
        ]);

      return {
        data: {
          mrr: mrrVal.value,
          active_customers: custVal.value,
          arpu: arpuVal.value,
          churn_rate: churnVal.value,
          sla_hit_rate: slaVal.value,
          dunning_conversion: dunningVal.value,
          days_to_activate: daysVal.value,
          dispatch_completion_rate: dispatchVal.value,
          open_tickets_by_priority: openTickets,
        },
      };
    },
  );

  app.get(
    "/analytics/trends",
    { schema: analyticsTrendsQuerySchema, onRequest: [authenticate] },
    async (request) => {
      const q = request.query as { days?: number };
      const days = Math.min(q.days ?? 30, 365);

      const [mrrT, ticketT] = await Promise.all([
        mrrTrend(db, { days }),
        ticketVolumeTrend(db, { days }),
      ]);

      return {
        data: {
          mrr_trend: mrrT,
          ticket_volume_trend: ticketT,
        },
      };
    },
  );
}
