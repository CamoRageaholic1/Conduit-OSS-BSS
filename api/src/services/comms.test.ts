/**
 * Unit tests for the communications service.
 *
 * Covers:
 *   - renderTemplate: happy-path substitution, missing var warning, no-op when no vars
 *   - sendCommunication: console transport success, ResendTransport error path,
 *     missing template 404, full pipeline with mock pool
 *   - getTransport: returns ConsoleTransport when RESEND_API_KEY unset
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderTemplate, sendCommunication } from "./comms.js";
import { ConsoleTransport, ResendTransport, getTransport } from "./comms-transport.js";

// ── renderTemplate ──────────────────────────────────────────────────

describe("renderTemplate", () => {
  it("substitutes all known variables", () => {
    const tmpl = {
      subject: "Hello {{customer_name}}",
      body: "Invoice {{invoice_total}} for {{account_number}}",
    };
    const result = renderTemplate(tmpl, {
      customer_name: "Alice",
      invoice_total: "99.00",
      account_number: "ACC-001",
    });
    expect(result.subject).toBe("Hello Alice");
    expect(result.body).toBe("Invoice 99.00 for ACC-001");
  });

  it("resolves unknown variables to empty string and logs a warning", () => {
    const origWrite = process.stderr.write.bind(process.stderr);
    const written: string[] = [];
    process.stderr.write = (chunk: unknown) => { written.push(String(chunk)); return true; };
    const tmpl = { subject: null, body: "Hi {{unknown_var}}" };
    const result = renderTemplate(tmpl, {});
    process.stderr.write = origWrite;
    expect(result.body).toBe("Hi ");
    expect(written.some((s) => s.includes("unknown_var"))).toBe(true);
  });

  it("returns null subject when template has no subject", () => {
    const result = renderTemplate({ subject: null, body: "body text" }, {});
    expect(result.subject).toBeNull();
  });
});

// ── Transports ──────────────────────────────────────────────────────

describe("ConsoleTransport", () => {
  it("always returns simulated=true and does not throw", async () => {
    const t = new ConsoleTransport();
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
    const result = await t.send({
      to: "test@example.com",
      subject: "test",
      body: "body",
      fromName: "Acme",
      fromEmail: "billing@acme.com",
    });
    process.stderr.write = orig;
    expect(result.simulated).toBe(true);
    expect(result.error).toBeUndefined();
  });
});

describe("ResendTransport", () => {
  it("returns error when fetch fails", async () => {
    const t = new ResendTransport("fake-key");
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 422, text: async () => "unprocessable" }));
    const result = await t.send({
      to: "a@b.com",
      subject: "hi",
      body: "body",
      fromName: "Co",
      fromEmail: "co@co.com",
    });
    expect(result.error).toContain("422");
    vi.unstubAllGlobals();
  });

  it("returns providerMessageId on success", async () => {
    const t = new ResendTransport("fake-key");
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ id: "msg-abc123" }),
    }));
    const result = await t.send({
      to: "a@b.com",
      subject: "hi",
      body: "body",
      fromName: "Co",
      fromEmail: "co@co.com",
    });
    expect(result.providerMessageId).toBe("msg-abc123");
    vi.unstubAllGlobals();
  });
});

describe("getTransport", () => {
  afterEach(() => { delete process.env.RESEND_API_KEY; });

  it("returns ConsoleTransport when RESEND_API_KEY is not set", () => {
    delete process.env.RESEND_API_KEY;
    expect(getTransport("email").name).toBe("console");
  });

  it("returns ResendTransport when RESEND_API_KEY is set", () => {
    process.env.RESEND_API_KEY = "re_test_key";
    expect(getTransport("email").name).toBe("resend");
  });

  it("returns ConsoleTransport for sms channel (Twilio TODO)", () => {
    expect(getTransport("sms").name).toBe("console");
  });
});

// ── sendCommunication ───────────────────────────────────────────────

function makeMockPool(overrides: {
  templateRow?: Record<string, unknown> | null;
  settingsRow?: Record<string, unknown>;
  sendRow?: Record<string, unknown>;
  updatedRow?: Record<string, unknown>;
} = {}) {
  const templateRow = overrides.templateRow !== undefined
    ? overrides.templateRow
    : {
      id: "tmpl-uuid",
      key: "dunning.reminder",
      channel: "email",
      subject: "Reminder for {{customer_name}}",
      body: "Hi {{customer_name}}, your balance is ${{invoice_total}}.",
      from_name: null,
      from_email: null,
    };

  const settingsRow = overrides.settingsRow ?? {
    bills_from_name: "Acme ISP",
    bills_from_email: "billing@acme.com",
  };

  const sendRow = overrides.sendRow ?? {
    id: "send-uuid",
    status: "pending",
  };

  const updatedRow = overrides.updatedRow ?? {
    id: "send-uuid",
    status: "simulated",
  };

  const calls: string[] = [];
  return {
    calls,
    query: vi.fn().mockImplementation((sql: string) => {
      calls.push(sql.trim().split("\n")[0].substring(0, 40));
      if (sql.includes("communication_template")) {
        return { rowCount: templateRow ? 1 : 0, rows: templateRow ? [templateRow] : [] };
      }
      if (sql.includes("org_settings")) {
        return { rowCount: 1, rows: [settingsRow] };
      }
      if (sql.includes("INSERT INTO communication_send")) {
        return { rowCount: 1, rows: [sendRow] };
      }
      if (sql.includes("UPDATE communication_send")) {
        return { rowCount: 1, rows: [updatedRow] };
      }
      return { rowCount: 0, rows: [] };
    }),
  };
}

describe("sendCommunication", () => {
  let origWrite: typeof process.stderr.write;
  beforeEach(() => {
    origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = () => true;
  });
  afterEach(() => {
    process.stderr.write = origWrite;
    delete process.env.RESEND_API_KEY;
  });

  it("returns a sent row with simulated status via ConsoleTransport", async () => {
    delete process.env.RESEND_API_KEY;
    const pool = makeMockPool();
    const row = await sendCommunication({
      db: pool as any,
      templateKey: "dunning.reminder",
      context: { customer_name: "Bob", invoice_total: "50.00" },
      to: "bob@example.com",
      triggeredBy: "op@test.com",
    });
    expect(row.status).toBe("simulated");
  });

  it("throws 404 error when template is not found", async () => {
    const pool = makeMockPool({ templateRow: null });
    await expect(
      sendCommunication({
        db: pool as any,
        templateKey: "no.such.template",
        context: {},
        to: "x@y.com",
        triggeredBy: "op",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("sets status=failed when transport returns an error", async () => {
    delete process.env.RESEND_API_KEY;
    const pool = makeMockPool({
      updatedRow: { id: "send-uuid", status: "failed" },
    });
    // Patch ConsoleTransport to simulate failure
    vi.spyOn(ConsoleTransport.prototype, "send").mockResolvedValueOnce({ error: "disk full" });
    const row = await sendCommunication({
      db: pool as any,
      templateKey: "dunning.reminder",
      context: {},
      to: "x@y.com",
      triggeredBy: "op",
    });
    expect(row.status).toBe("failed");
    vi.restoreAllMocks();
  });

  it("uses org_settings from_name/email when template has none", async () => {
    delete process.env.RESEND_API_KEY;
    const pool = makeMockPool();
    // Capture the send call
    const sendSpy = vi.spyOn(ConsoleTransport.prototype, "send").mockResolvedValueOnce({ simulated: true });
    await sendCommunication({
      db: pool as any,
      templateKey: "dunning.reminder",
      context: { customer_name: "Alice", invoice_total: "10.00" },
      to: "alice@example.com",
      triggeredBy: "op",
    });
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({ fromName: "Acme ISP", fromEmail: "billing@acme.com" }),
    );
    vi.restoreAllMocks();
  });
});
