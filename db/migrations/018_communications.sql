-- Migration 018: Communications module
-- Adds template store, send log, and starter templates.

-- New enum for channel (distinct from legacy communication_channel to avoid
-- breaking the existing communication table from migration 001).

BEGIN;

CREATE TYPE communication_channel_v2 AS ENUM ('email', 'sms', 'webhook');

-- Template store
CREATE TABLE communication_template (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key           TEXT NOT NULL UNIQUE,
  channel       communication_channel_v2 NOT NULL,
  subject       TEXT,
  body          TEXT NOT NULL,
  from_name     TEXT,
  from_email    TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  description   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER communication_template_updated_at
  BEFORE UPDATE ON communication_template
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Send log
CREATE TABLE communication_send (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            UUID REFERENCES account(id),
  template_id           UUID REFERENCES communication_template(id),
  channel               communication_channel_v2 NOT NULL,
  to_address            TEXT NOT NULL,
  subject               TEXT,
  rendered_body         TEXT NOT NULL,
  status                TEXT NOT NULL,
  transport             TEXT NOT NULL,
  provider_message_id   TEXT,
  error_message         TEXT,
  context_json          JSONB,
  triggered_by          TEXT NOT NULL,
  triggered_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at          TIMESTAMPTZ
);

CREATE INDEX communication_send_account_idx  ON communication_send(account_id, triggered_at DESC);
CREATE INDEX communication_send_template_idx ON communication_send(template_id, triggered_at DESC);
CREATE INDEX communication_send_status_idx   ON communication_send(status)
  WHERE status IN ('pending', 'failed');

-- Seed starter templates
INSERT INTO communication_template (key, channel, subject, body, description) VALUES
(
  'dunning.reminder',
  'email',
  'Your payment did not go through -- a quick reminder',
  'Hi {{customer_name}},

We tried to process payment on your account but it did not go through. This is just a friendly reminder -- please log in to your account to update your payment method or retry.

Invoice reference: {{account_number}}
Amount due: ${{invoice_total}}

If you have already taken care of this, please ignore this message. If you have questions, reply to this email or contact us at {{support_email}}.

Thank you,
{{bills_from_name}}',
  'Day-5 friendly payment reminder'
),
(
  'dunning.notice',
  'email',
  'Past-due notice: action required to avoid service interruption',
  'Dear {{customer_name}},

Your account ({{account_number}}) is past due. We have attempted to collect payment multiple times without success.

Amount due: ${{invoice_total}}

If payment is not received within 15 days, your service will be suspended. Within 45 days of suspension, the account will be cancelled.

Please contact billing at {{support_email}} or update your payment method online.

Sincerely,
{{bills_from_name}}',
  'Day-15 formal past-due notice'
),
(
  'dunning.suspension',
  'email',
  'Service suspended due to non-payment',
  'Dear {{customer_name}},

Your service on account {{account_number}} has been suspended due to an outstanding balance of ${{invoice_total}}.

To restore service, please bring your account current. Contact us at {{support_email}}.

{{bills_from_name}}',
  'Day-30 service suspension notice'
),
(
  'provisioning.welcome',
  'email',
  'Welcome to {{bills_from_name}} -- your service is live',
  'Welcome, {{customer_name}}!

Your service is now active on account {{account_number}}. You should be able to connect to your modem/router immediately. Your first bill will arrive around the start of next month.

If you have any trouble, contact us at {{support_email}}.

Thank you for choosing {{bills_from_name}}!',
  'Welcome email sent when Calix activates a new customer'
),
(
  'ticket.first_reply',
  'email',
  'We received your support request -- ticket #{{ticket_number}}',
  'Hi {{customer_name}},

We have received your support request and opened ticket #{{ticket_number}}.

Subject: {{ticket_subject}}

Our team will be in touch shortly. You can track the status of your ticket or reply to this email to add more information.

If this is urgent, please call us directly or email {{support_email}}.

{{bills_from_name}} Support',
  'Automated confirmation sent on first operator reply to a customer-visible ticket'
),
(
  'customer.password_reset',
  'email',
  'Reset your {{bills_from_name}} portal password',
  'Hi {{customer_name}},

We received a request to reset the password for your account portal. Click the link below to set a new password:

{{reset_link}}

This link expires in 1 hour. If you did not request a password reset, you can ignore this email.

{{bills_from_name}}',
  'Password reset link for the customer self-service portal'
);

COMMIT;
