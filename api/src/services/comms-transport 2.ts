/**
 * Pluggable transport abstraction for outbound communications.
 *
 * ConsoleTransport -- default, logs to stderr. No external deps.
 *   Returns status='simulated'. Safe for dev, test, and fallback.
 * ResendTransport  -- sends via Resend REST API using native fetch.
 *   Requires RESEND_API_KEY env. Falls back to ConsoleTransport when unset.
 *
 * SMS in v1 always uses ConsoleTransport. TODO: add Twilio transport.
 */

export interface SendParams {
  to: string;
  subject?: string;
  body: string;
  fromName: string;
  fromEmail: string;
}

export interface SendResult {
  providerMessageId?: string;
  error?: string;
  simulated?: boolean;
}

export interface Transport {
  send(params: SendParams): Promise<SendResult>;
  name: string;
}

export class ConsoleTransport implements Transport {
  readonly name = "console";

  async send(params: SendParams): Promise<SendResult> {
    process.stderr.write(
      `[comms-console] to=${params.to} from=${params.fromEmail} ` +
      `subject=${JSON.stringify(params.subject ?? "")} ` +
      `body_len=${params.body.length}\n`,
    );
    return { simulated: true };
  }
}

export class ResendTransport implements Transport {
  readonly name = "resend";

  constructor(private readonly apiKey: string) {}

  async send(params: SendParams): Promise<SendResult> {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${params.fromName} <${params.fromEmail}>`,
          to: [params.to],
          subject: params.subject ?? "",
          text: params.body,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        return { error: `Resend ${res.status}: ${text}` };
      }

      const json = await res.json() as { id?: string };
      return { providerMessageId: json.id };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { error: `Resend fetch failed: ${msg}` };
    }
  }
}

/** Factory: pick transport by channel. SMS is TODO (Twilio). */
export function getTransport(channel: "email" | "sms" | "webhook"): Transport {
  if (channel === "email") {
    const key = process.env.RESEND_API_KEY;
    if (key) return new ResendTransport(key);
  }
  // SMS: TODO add Twilio transport in v2.
  // webhook: TODO add HTTP-callback transport in v2.
  return new ConsoleTransport();
}
