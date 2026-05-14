import { FastifyInstance } from "fastify";

export async function invoiceRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  // ── List invoices (optionally by account) ───
  app.get("/invoices", async (request) => {
    const { account_id, status, limit = 50, offset = 0 } = request.query as any;

    let query = `
      SELECT i.*, a.account_number
      FROM invoice i
      JOIN account a ON i.account_id = a.id
      WHERE 1=1`;
    const params: any[] = [];
    let idx = 1;

    if (account_id) {
      query += ` AND i.account_id = $${idx++}`;
      params.push(account_id);
    }
    if (status) {
      query += ` AND i.status = $${idx++}`;
      params.push(status);
    }

    query += ` ORDER BY i.due_date DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    return { data: result.rows, count: result.rowCount };
  });

  // ── Get single invoice with line items ──────
  app.get("/invoices/:id", async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `SELECT i.*, a.account_number,
              json_agg(jsonb_build_object(
                'id', il.id, 'description', il.description,
                'quantity', il.quantity, 'unit_price_cents', il.unit_price_cents,
                'total_cents', il.total_cents, 'subscription_id', il.subscription_id
              ) ORDER BY il.id) FILTER (WHERE il.id IS NOT NULL) AS line_items
       FROM invoice i
       JOIN account a ON i.account_id = a.id
       LEFT JOIN invoice_line il ON il.invoice_id = i.id
       WHERE i.id = $1
       GROUP BY i.id, a.account_number`,
      [id]
    );

    if (result.rowCount === 0) return reply.notFound("Invoice not found");
    return { data: result.rows[0] };
  });

  // ── Generate invoice for an account ─────────
  // Pulls all active subscriptions, creates line items, calculates totals.
  app.post("/invoices/generate", async (request, reply) => {
    const { account_id, period_start, period_end } = request.body as any;

    if (!account_id || !period_start || !period_end) {
      return reply.badRequest("account_id, period_start, and period_end are required");
    }

    const client = await db.connect();
    try {
      await client.query("BEGIN");

      // Get active subscriptions with product pricing
      const subs = await client.query(
        `SELECT s.id as subscription_id, s.quantity,
                p.name as product_name, p.price_cents
         FROM subscription s
         JOIN product p ON s.product_id = p.id
         WHERE s.account_id = $1 AND s.status = 'active'`,
        [account_id]
      );

      if (subs.rowCount === 0) {
        await client.query("ROLLBACK");
        return reply.badRequest("No active subscriptions for this account");
      }

      // Calculate total
      let subtotalCents = 0;
      for (const sub of subs.rows) {
        subtotalCents += sub.price_cents * sub.quantity;
      }

      // Generate invoice number
      const seqResult = await client.query("SELECT nextval('invoice_number_seq')");
      const seqVal = seqResult.rows[0].nextval;
      const now = new Date();
      const invoiceNumber = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${String(seqVal).padStart(6, '0')}`;

      // Create invoice
      const inv = await client.query(
        `INSERT INTO invoice (account_id, invoice_number, subtotal_cents, tax_cents,
                              total_cents, balance_cents, period_start, period_end,
                              due_date, status)
         VALUES ($1, $2, $3, 0, $3, $3, $4, $5, $5::date + interval '30 days', 'draft')
         RETURNING *`,
        [account_id, invoiceNumber, subtotalCents, period_start, period_end]
      );

      const invoiceId = inv.rows[0].id;

      // Create line items
      for (const sub of subs.rows) {
        const lineTotalCents = sub.price_cents * sub.quantity;
        await client.query(
          `INSERT INTO invoice_line (invoice_id, subscription_id, description,
                                     quantity, unit_price_cents, total_cents)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            invoiceId,
            sub.subscription_id,
            sub.product_name,
            sub.quantity,
            sub.price_cents,
            lineTotalCents,
          ]
        );
      }

      await client.query("COMMIT");

      // Re-fetch with line items
      const result = await db.query(
        `SELECT i.*, json_agg(jsonb_build_object(
           'id', il.id, 'description', il.description,
           'quantity', il.quantity, 'unit_price_cents', il.unit_price_cents,
           'total_cents', il.total_cents
         )) AS line_items
         FROM invoice i
         LEFT JOIN invoice_line il ON il.invoice_id = i.id
         WHERE i.id = $1
         GROUP BY i.id`,
        [invoiceId]
      );

      return reply.status(201).send({ data: result.rows[0] });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // ── Finalize invoice (draft → sent) ─────────
  app.post("/invoices/:id/finalize", async (request, reply) => {
    const { id } = request.params as any;

    const result = await db.query(
      `UPDATE invoice SET status = 'issued', issued_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = 'draft'
       RETURNING *`,
      [id]
    );

    if (result.rowCount === 0) {
      return reply.badRequest("Invoice not found or not in draft status");
    }

    return { data: result.rows[0] };
  });

  // ── Charge invoice via Stripe ───────────────
  app.post("/invoices/:id/charge", async (request, reply) => {
    const { id } = request.params as any;

    // Get invoice + account's Stripe customer ID
    const inv = await db.query(
      `SELECT i.*, a.stripe_customer_id
       FROM invoice i
       JOIN account a ON i.account_id = a.id
       WHERE i.id = $1`,
      [id]
    );

    if (inv.rowCount === 0) return reply.notFound("Invoice not found");

    const invoice = inv.rows[0];
    if (!invoice.stripe_customer_id) {
      return reply.badRequest("Account has no Stripe customer linked");
    }
    if (invoice.status === "paid") {
      return reply.badRequest("Invoice is already paid");
    }

    // Import Stripe service and charge
    const { chargeInvoice } = await import("../services/stripe.js");

    try {
      const pi = await chargeInvoice({
        customerId: invoice.stripe_customer_id,
        amountCents: invoice.total_cents,
        invoiceId: id,
        description: `Conduit invoice ${id}`,
      });

      // If we get here, payment succeeded (confirm: true)
      await db.query(
        `UPDATE invoice SET status = 'paid', paid_at = NOW(),
                balance_cents = 0, updated_at = NOW()
         WHERE id = $1`,
        [id]
      );

      // Record transaction
      await db.query(
        `INSERT INTO transaction
           (account_id, invoice_id, amount_cents, txn_type,
            processor, processor_txn_id, idempotency_key, status)
         VALUES ($1, $2, $3, 'payment', 'stripe', $4, $5, 'completed')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [invoice.account_id, id, invoice.total_cents, pi.id,
         `conduit-invoice-${id}`]
      );

      return { data: { invoice_id: id, payment_intent: pi.id, status: "paid" } };
    } catch (err: any) {
      // Stripe error — payment failed
      await db.query(
        `UPDATE invoice SET status = 'overdue', updated_at = NOW()
         WHERE id = $1 AND status NOT IN ('paid', 'void')`,
        [id]
      );
      return reply.status(402).send({
        error: "Payment failed",
        message: err.message,
      });
    }
  });

  // ── Manual mark-paid ────────────────────────
  // For payments that bypass Stripe: paper check, ACH transfer received
  // out-of-band, cash, wire, etc. Records a transaction with processor
  // 'manual' and idempotency key derived from invoice + sequence so a
  // double-submit (e.g. operator double-clicks) is a no-op.
  //
  // Also signals any running dunning workflow for this invoice so the
  // payment_received signal short-circuits the chain -- same UX as a
  // Stripe payment landing.
  app.post("/invoices/:id/mark-paid", async (request, reply) => {
    const { id } = request.params as any;
    const { method = "manual", reference } = (request.body ?? {}) as {
      method?: "check" | "cash" | "ach" | "wire" | "manual";
      reference?: string;
    };

    const inv = await db.query(
      `SELECT id, account_id, total_cents, status FROM invoice WHERE id = $1`,
      [id],
    );
    if (inv.rowCount === 0) return reply.notFound("Invoice not found");

    const invoice = inv.rows[0];
    if (invoice.status === "paid") {
      return reply.badRequest("Invoice is already paid");
    }
    if (invoice.status === "void") {
      return reply.badRequest("Invoice is void");
    }

    await db.query(
      `UPDATE invoice
          SET status = 'paid', paid_at = now(), balance_cents = 0,
              updated_at = now()
        WHERE id = $1`,
      [id],
    );
    await db.query(
      `INSERT INTO transaction
           (account_id, invoice_id, amount_cents, txn_type,
            processor, processor_txn_id, idempotency_key, status)
       VALUES ($1, $2, $3, 'payment', $4, $5, $6, 'completed')
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        invoice.account_id,
        id,
        invoice.total_cents,
        method,
        reference ?? `manual-${id}`,
        `manual-${id}`,
      ],
    );

    // Signal any in-flight dunning workflow for this invoice. Same shape
    // as the Stripe webhook's payment_intent.succeeded handler -- if no
    // dunning is running we silently no-op.
    const temporal = (app as any).temporal as
      | import("@temporalio/client").Client
      | undefined;
    if (temporal) {
      const { WorkflowNotFoundError } = await import("@temporalio/client");
      try {
        const handle = temporal.workflow.getHandle(`dunning-${id}`);
        await handle.signal("payment_received");
        app.log.info(`Signalled dunning workflow for invoice ${id} after manual mark-paid`);
      } catch (err: any) {
        if (!(err instanceof WorkflowNotFoundError)) {
          app.log.warn(
            `Failed to signal dunning workflow for ${id} after manual mark-paid: ${err.message}`,
          );
        }
      }
    }

    return { data: { invoice_id: id, status: "paid", method } };
  });
}
