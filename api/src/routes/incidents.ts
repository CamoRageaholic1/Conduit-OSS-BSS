/**
 * Incident (outage aggregation) routes.
 *
 *   GET    /incidents                  list outage tickets with child_count + affected_account_count
 *   GET    /incidents/:id              outage detail + ordered children
 *   POST   /incidents                  create a new outage ticket
 *   POST   /incidents/:id/link         link an existing ticket as a child
 *   DELETE /incidents/:id/link/:childId unlink a child ticket
 *   POST   /tickets/:id/promote        convert ticket to outage, optionally bulk-link children
 */

import { FastifyInstance } from "fastify";

import {
  createIncidentSchema,
  linkChildSchema,
  promoteToIncidentSchema,
} from "../schemas.js";
import { actorFromRequest, requireOperator } from "../auth-guards.js";

export async function incidentRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const authenticate = (app as any).authenticate;

  // ── Helpers ──────────────────────────────────────────────────────────

  async function fetchTicket(id: string) {
    const r = await db.query("SELECT * FROM ticket WHERE id = $1", [id]);
    return r.rowCount === 0 ? null : r.rows[0];
  }

  async function generateTicketNumber(): Promise<string> {
    const seq = await db.query("SELECT nextval('ticket_number_seq') AS n");
    const n = seq.rows[0].n;
    const now = new Date();
    const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    return `TKT-${yyyymm}-${String(n).padStart(6, "0")}`;
  }

  async function addComment(ticketId: string, author: string, body: string) {
    await db.query(
      `INSERT INTO ticket_comment (ticket_id, author, body, is_customer_visible)
       VALUES ($1, $2, $3, false)`,
      [ticketId, author, body],
    );
  }

  async function writeAudit(
    request: any,
    accountId: string | null,
    action: string,
    ticketId: string,
    details: Record<string, unknown>,
  ) {
    if (!accountId) return;
    await db.query(
      `INSERT INTO activity
           (account_id, actor, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, 'ticket', $4, $5)`,
      [accountId, actorFromRequest(request), action, ticketId, JSON.stringify(details)],
    );
  }

  /** Validate linking: returns an error string or null on success. */
  async function validateLink(
    parentId: string,
    childId: string,
  ): Promise<{ parent: any; child: any } | { error: string; status: number }> {
    if (parentId === childId) {
      return { error: "A ticket cannot be its own child", status: 400 };
    }
    const parent = await fetchTicket(parentId);
    if (!parent) return { error: "Parent incident not found", status: 404 };
    if (parent.type !== "outage") {
      return { error: "Parent ticket is not an outage type", status: 400 };
    }
    const child = await fetchTicket(childId);
    if (!child) return { error: "Child ticket not found", status: 404 };
    if (child.parent_ticket_id && child.parent_ticket_id !== parentId) {
      return { error: `Ticket is already linked to another incident`, status: 409 };
    }
    // Loop detection: walk up the parent chain and ensure parentId does not appear
    let cursor = parent;
    while (cursor.parent_ticket_id) {
      if (cursor.parent_ticket_id === childId) {
        return { error: "Linking would create a circular reference", status: 400 };
      }
      const up = await fetchTicket(cursor.parent_ticket_id);
      if (!up) break;
      cursor = up;
    }
    return { parent, child };
  }

  // ── GET /incidents ────────────────────────────────────────────────────

  app.get("/incidents", { onRequest: [authenticate] }, async (request) => {
    const q = request.query as any;

    let statusFilter: string;
    if (q.status) {
      statusFilter = `AND t.status = '${q.status.replace(/'/g, "''")}'`;
    } else {
      statusFilter = `AND t.status NOT IN ('resolved','closed')`;
    }

    let dateFilter = "";
    if (q.from) dateFilter += ` AND t.opened_at >= $1`;
    if (q.to) dateFilter += ` AND t.opened_at <= ${q.from ? "$2" : "$1"}`;
    const dateParams: any[] = [];
    if (q.from) dateParams.push(q.from);
    if (q.to) dateParams.push(q.to);

    const sql = `
      SELECT
        t.*,
        (SELECT COUNT(*) FROM ticket c WHERE c.parent_ticket_id = t.id)::int AS child_count,
        (SELECT COUNT(DISTINCT c.account_id) FROM ticket c
          WHERE c.parent_ticket_id = t.id AND c.account_id IS NOT NULL)::int AS affected_account_count
      FROM ticket t
      WHERE t.type = 'outage'
        ${statusFilter}
        ${dateFilter}
      ORDER BY
        CASE t.priority
          WHEN 'urgent' THEN 0
          WHEN 'high' THEN 1
          WHEN 'normal' THEN 2
          WHEN 'low' THEN 3
        END,
        t.opened_at DESC
      LIMIT 200
    `;

    const r = await db.query(sql, dateParams);
    return { data: r.rows, count: r.rowCount };
  });

  // ── GET /incidents/:id ────────────────────────────────────────────────

  app.get("/incidents/:id", { onRequest: [authenticate] }, async (request, reply) => {
    const { id } = request.params as any;
    const incident = await fetchTicket(id);
    if (!incident) return reply.notFound("Incident not found");
    if (incident.type !== "outage") return reply.badRequest("Ticket is not an outage type");

    const children = await db.query(
      `SELECT t.id, t.ticket_number, t.status, t.priority, t.subject,
              t.account_id, a.account_number, t.opened_at
         FROM ticket t
         LEFT JOIN account a ON a.id = t.account_id
        WHERE t.parent_ticket_id = $1
        ORDER BY t.opened_at DESC`,
      [id],
    );

    const comments = await db.query(
      `SELECT id, author, body, is_customer_visible, created_at
         FROM ticket_comment
        WHERE ticket_id = $1
        ORDER BY created_at`,
      [id],
    );

    return {
      data: {
        ...incident,
        children: children.rows,
        comments: comments.rows,
      },
    };
  });

  // ── POST /incidents ───────────────────────────────────────────────────

  app.post(
    "/incidents",
    {
      schema: createIncidentSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const body = request.body as any;
      const priority = body.priority ?? "urgent";
      const openedAt = new Date();
      const ticketNumber = await generateTicketNumber();
      const openedBy = actorFromRequest(request);

      const slaDefaults: Record<string, [number, number]> = {
        urgent: [15, 240],
        high: [60, 1440],
        normal: [240, 2880],
        low: [1440, 7200],
      };
      const [respMin, resoMin] = slaDefaults[priority] ?? slaDefaults.urgent;
      const response = new Date(openedAt.getTime() + respMin * 60_000);
      const resolution = new Date(openedAt.getTime() + resoMin * 60_000);

      const r = await db.query(
        `INSERT INTO ticket (
              ticket_number, type, status, priority, source,
              subject, description,
              assigned_queue, assigned_to,
              sla_response_due, sla_resolution_due,
              opened_by, opened_at)
         VALUES ($1, 'outage', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING *`,
        [
          ticketNumber,
          body.assigned_to || body.assigned_queue ? "assigned" : "new",
          priority,
          body.source ?? "internal",
          body.subject,
          body.description ?? null,
          body.assigned_queue ?? null,
          body.assigned_to ?? null,
          response,
          resolution,
          openedBy,
          openedAt,
        ],
      );
      const incident = r.rows[0];

      const childResults: Array<{ child_ticket_id: string; ok: boolean; error?: string }> = [];
      for (const childId of body.child_ticket_ids ?? []) {
        const result = await validateLink(incident.id, childId);
        if ("error" in result) {
          childResults.push({ child_ticket_id: childId, ok: false, error: result.error });
          continue;
        }
        await db.query(
          `UPDATE ticket SET parent_ticket_id = $1, updated_at = now() WHERE id = $2`,
          [incident.id, childId],
        );
        await addComment(childId, openedBy, `Linked to outage ${ticketNumber}`);
        await addComment(incident.id, openedBy, `Linked child ticket ${result.child.ticket_number}`);
        childResults.push({ child_ticket_id: childId, ok: true });
      }

      const hasFailures = childResults.some((r) => !r.ok);
      const status = childResults.length > 0 && hasFailures ? 207 : 201;
      return reply.status(status).send({ data: incident, child_results: childResults });
    },
  );

  // ── POST /incidents/:id/link ──────────────────────────────────────────

  app.post(
    "/incidents/:id/link",
    {
      schema: linkChildSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const { child_ticket_id } = request.body as any;
      const actor = actorFromRequest(request);

      const result = await validateLink(id, child_ticket_id);
      if ("error" in result) {
        return reply.code(result.status).send({ error: result.error });
      }
      const { parent, child } = result;

      await db.query(
        `UPDATE ticket SET parent_ticket_id = $1, updated_at = now() WHERE id = $2`,
        [id, child_ticket_id],
      );
      await addComment(child_ticket_id, actor, `Linked to outage ${parent.ticket_number}`);
      await addComment(id, actor, `Linked child ticket ${child.ticket_number}`);
      await writeAudit(request, child.account_id, "link_child", child_ticket_id, {
        parent_id: id,
        parent_number: parent.ticket_number,
      });

      return { data: { parent_id: id, child_id: child_ticket_id } };
    },
  );

  // ── DELETE /incidents/:id/link/:childId ───────────────────────────────

  app.delete(
    "/incidents/:id/link/:childId",
    { onRequest: [authenticate, requireOperator] },
    async (request, reply) => {
      const { id, childId } = request.params as any;
      const actor = actorFromRequest(request);

      const parent = await fetchTicket(id);
      if (!parent) return reply.notFound("Incident not found");
      if (parent.type !== "outage") return reply.badRequest("Ticket is not an outage type");

      const child = await fetchTicket(childId);
      if (!child) return reply.notFound("Child ticket not found");
      if (child.parent_ticket_id !== id) {
        return reply.badRequest("Ticket is not a child of this incident");
      }

      await db.query(
        `UPDATE ticket SET parent_ticket_id = NULL, updated_at = now() WHERE id = $1`,
        [childId],
      );
      await addComment(childId, actor, `Unlinked from outage ${parent.ticket_number}`);
      await addComment(id, actor, `Unlinked child ticket ${child.ticket_number}`);
      await writeAudit(request, child.account_id, "unlink_child", childId, {
        parent_id: id,
        parent_number: parent.ticket_number,
      });

      return { data: { parent_id: id, child_id: childId, unlinked: true } };
    },
  );

  // ── POST /tickets/:id/promote ─────────────────────────────────────────

  app.post(
    "/tickets/:id/promote",
    {
      schema: promoteToIncidentSchema,
      onRequest: [authenticate, requireOperator],
    },
    async (request, reply) => {
      const { id } = request.params as any;
      const body = request.body as any;
      const actor = actorFromRequest(request);

      const ticket = await fetchTicket(id);
      if (!ticket) return reply.notFound("Ticket not found");
      if (ticket.type === "outage") {
        return reply.badRequest("Ticket is already an outage");
      }

      const r = await db.query(
        `UPDATE ticket SET type = 'outage', updated_at = now() WHERE id = $1 RETURNING *`,
        [id],
      );
      const promoted = r.rows[0];
      await addComment(id, actor, "Promoted to outage incident");
      await writeAudit(request, ticket.account_id, "promote_to_incident", id, {
        previous_type: ticket.type,
      });

      const childResults: Array<{ child_ticket_id: string; ok: boolean; error?: string }> = [];
      for (const childId of body?.child_ticket_ids ?? []) {
        const result = await validateLink(id, childId);
        if ("error" in result) {
          childResults.push({ child_ticket_id: childId, ok: false, error: result.error });
          continue;
        }
        await db.query(
          `UPDATE ticket SET parent_ticket_id = $1, updated_at = now() WHERE id = $2`,
          [id, childId],
        );
        await addComment(childId, actor, `Linked to outage ${promoted.ticket_number}`);
        await addComment(id, actor, `Linked child ticket ${result.child.ticket_number}`);
        childResults.push({ child_ticket_id: childId, ok: true });
      }

      const hasFailures = childResults.some((cr) => !cr.ok);
      const status = childResults.length > 0 && hasFailures ? 207 : 200;
      return reply.status(status).send({ data: promoted, child_results: childResults });
    },
  );
}
