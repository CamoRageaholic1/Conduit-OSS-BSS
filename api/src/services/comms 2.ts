/**
 * Communications service: render templates + send via transport.
 *
 * renderTemplate -- pure mustache-style {{var}} substitution.
 * sendCommunication -- full pipeline: look up template, render, pick
 *   transport, persist send row, call transport, update status.
 */

import type { Pool } from "pg";
import { getTransport } from "./comms-transport.js";

export interface RenderResult {
  subject: string | null;
  body: string;
}

export interface SendOptions {
  db: Pool;
  templateKey: string;
  context: Record<string, string>;
  to: string;
  accountId?: string;
  triggeredBy: string;
}

/** Replace all {{var}} occurrences. Unknown vars resolve to empty string. */
export function renderTemplate(
  template: { subject: string | null; body: string },
  context: Record<string, string>,
): RenderResult {
  const replace = (src: string): string =>
    src.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
      if (!(key in context)) {
        process.stderr.write(`[comms] warn: template variable '{{${key}}}' not in context\n`);
        return "";
      }
      return context[key];
    });

  return {
    subject: template.subject ? replace(template.subject) : null,
    body: replace(template.body),
  };
}

/** Full send pipeline. Returns the final communication_send row. */
export async function sendCommunication(opts: SendOptions): Promise<Record<string, unknown>> {
  const { db, templateKey, context, to, accountId, triggeredBy } = opts;

  // 1. Look up template
  const tmplRes = await db.query(
    `SELECT * FROM communication_template WHERE key = $1 AND is_active = true`,
    [templateKey],
  );
  if (tmplRes.rowCount === 0) {
    throw Object.assign(new Error(`Template '${templateKey}' not found or inactive`), { statusCode: 404 });
  }
  const template = tmplRes.rows[0] as {
    id: string;
    key: string;
    channel: "email" | "sms" | "webhook";
    subject: string | null;
    body: string;
    from_name: string | null;
    from_email: string | null;
  };

  // 2. Render
  const { subject, body } = renderTemplate(template, context);

  // 3. Resolve from-name/from-email (template overrides, then org_settings)
  const settingsRes = await db.query(
    `SELECT bills_from_name, bills_from_email FROM org_settings LIMIT 1`,
  );
  const settings = settingsRes.rows[0] ?? {};
  const fromName: string = template.from_name ?? settings.bills_from_name ?? "Conduit";
  const fromEmail: string = template.from_email ?? settings.bills_from_email ?? "noreply@example.com";

  // 4. Pick transport
  const transport = getTransport(template.channel);

  // 5. Insert pending send row
  const insertRes = await db.query(
    `INSERT INTO communication_send
       (account_id, template_id, channel, to_address, subject, rendered_body,
        status, transport, context_json, triggered_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9)
     RETURNING *`,
    [
      accountId ?? null,
      template.id,
      template.channel,
      to,
      subject,
      body,
      transport.name,
      JSON.stringify(context),
      triggeredBy,
    ],
  );
  const sendRow = insertRes.rows[0] as Record<string, unknown>;
  const sendId = sendRow.id as string;

  // 6. Call transport
  const result = await transport.send({ to, subject: subject ?? undefined, body, fromName, fromEmail });

  // 7. Update status
  const status = result.error ? "failed" : result.simulated ? "simulated" : "sent";
  const updRes = await db.query(
    `UPDATE communication_send
     SET status = $1,
         provider_message_id = $2,
         error_message = $3,
         delivered_at = CASE WHEN $1 = 'sent' THEN now() ELSE NULL END
     WHERE id = $4
     RETURNING *`,
    [status, result.providerMessageId ?? null, result.error ?? null, sendId],
  );

  return updRes.rows[0] as Record<string, unknown>;
}
