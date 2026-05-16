import { useState, useEffect } from "react";

import { useOrgSettings, useUpdateSettings } from "../api/hooks";
import type { OrgSettings, OrgSettingsPatchInput, BusinessHours, BusinessHoursDay } from "../api/types";

const US_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Anchorage",
  "America/Honolulu",
  "Pacific/Honolulu",
];

const WEEKDAYS: { key: keyof BusinessHours; label: string }[] = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
];

interface HoursRowProps {
  label: string;
  value: BusinessHoursDay;
  onChange: (val: BusinessHoursDay) => void;
}

function HoursRow({ label, value, onChange }: HoursRowProps) {
  const enabled = value !== null && value !== undefined;
  const start = enabled && value ? value[0] : "08:00";
  const end = enabled && value ? value[1] : "17:00";

  return (
    <div className="hours-row">
      <label className="hours-day">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onChange(e.target.checked ? [start, end] : null)}
        />
        {" "}{label}
      </label>
      {enabled && (
        <>
          <input
            type="time"
            value={start}
            onChange={(e) => onChange([e.target.value, end])}
            className="hours-time"
          />
          <span>to</span>
          <input
            type="time"
            value={end}
            onChange={(e) => onChange([start, e.target.value])}
            className="hours-time"
          />
        </>
      )}
    </div>
  );
}

function useSettingsForm(settings: OrgSettings | undefined) {
  const [form, setForm] = useState<OrgSettingsPatchInput>({});
  const [tzOther, setTzOther] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setForm({
      org_name: settings.org_name,
      bills_from_name: settings.bills_from_name,
      bills_from_email: settings.bills_from_email,
      bills_from_phone: settings.bills_from_phone,
      support_email: settings.support_email,
      support_phone: settings.support_phone,
      mailing_address: settings.mailing_address,
      default_ticket_queue: settings.default_ticket_queue,
      business_hours: settings.business_hours,
      time_zone: settings.time_zone,
      currency: settings.currency,
      invoice_terms_days: settings.invoice_terms_days,
      invoice_footer_text: settings.invoice_footer_text,
    });
    if (!US_TIMEZONES.includes(settings.time_zone)) setTzOther(true);
  }, [settings]);

  function set<K extends keyof OrgSettingsPatchInput>(key: K, val: OrgSettingsPatchInput[K]) {
    setForm((prev) => ({ ...prev, [key]: val }));
  }

  function setHours(day: keyof BusinessHours, val: BusinessHoursDay) {
    setForm((prev) => ({
      ...prev,
      business_hours: { ...prev.business_hours, [day]: val },
    }));
  }

  return { form, set, setHours, tzOther, setTzOther };
}

function diff(original: OrgSettings, form: OrgSettingsPatchInput): OrgSettingsPatchInput {
  const patch: OrgSettingsPatchInput = {};
  const keys = Object.keys(form) as (keyof OrgSettingsPatchInput)[];
  for (const k of keys) {
    const orig = (original as unknown as Record<string, unknown>)[k];
    const next = form[k];
    if (JSON.stringify(orig) !== JSON.stringify(next)) {
      (patch as Record<string, unknown>)[k] = next;
    }
  }
  return patch;
}

export function Settings() {
  const { data, isLoading, error } = useOrgSettings();
  const update = useUpdateSettings();
  const settings = data?.data;

  const { form, set, setHours, tzOther, setTzOther } = useSettingsForm(settings);
  const [saved, setSaved] = useState(false);

  if (isLoading) return <div>Loading...</div>;
  if (error || !settings) return <div className="error-box">Failed to load settings.</div>;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const patch = diff(settings!, form);
    if (Object.keys(patch).length === 0) { setSaved(true); return; }
    await update.mutateAsync(patch);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  return (
    <div>
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      <form onSubmit={handleSave} className="settings-form">

        <section className="settings-section">
          <h2>Organization</h2>
          <label className="field">
            <span className="field-label">Organization name</span>
            <input
              type="text"
              value={form.org_name ?? ""}
              onChange={(e) => set("org_name", e.target.value)}
              required
              maxLength={200}
            />
          </label>
          <label className="field">
            <span className="field-label">Mailing address</span>
            <textarea
              value={form.mailing_address ?? ""}
              onChange={(e) => set("mailing_address", e.target.value || null)}
              rows={3}
              maxLength={500}
            />
          </label>
        </section>

        <section className="settings-section">
          <h2>Billing</h2>
          <label className="field">
            <span className="field-label">From name (invoices)</span>
            <input
              type="text"
              value={form.bills_from_name ?? ""}
              onChange={(e) => set("bills_from_name", e.target.value || null)}
              maxLength={200}
            />
          </label>
          <label className="field">
            <span className="field-label">From email (invoices)</span>
            <input
              type="email"
              value={form.bills_from_email ?? ""}
              onChange={(e) => set("bills_from_email", e.target.value || null)}
            />
          </label>
          <label className="field">
            <span className="field-label">From phone (invoices)</span>
            <input
              type="tel"
              value={form.bills_from_phone ?? ""}
              onChange={(e) => set("bills_from_phone", e.target.value || null)}
              maxLength={50}
            />
          </label>
          <label className="field">
            <span className="field-label">Currency</span>
            <input
              type="text"
              value={form.currency ?? ""}
              onChange={(e) => set("currency", e.target.value.toUpperCase())}
              maxLength={3}
              pattern="[A-Z]{3}"
              placeholder="USD"
            />
          </label>
          <label className="field">
            <span className="field-label">Invoice payment terms (days)</span>
            <input
              type="number"
              value={form.invoice_terms_days ?? 30}
              onChange={(e) => set("invoice_terms_days", Number(e.target.value))}
              min={0}
              max={365}
            />
          </label>
          <label className="field">
            <span className="field-label">Invoice footer text</span>
            <textarea
              value={form.invoice_footer_text ?? ""}
              onChange={(e) => set("invoice_footer_text", e.target.value || null)}
              rows={3}
              maxLength={2000}
            />
          </label>
        </section>

        <section className="settings-section">
          <h2>Support</h2>
          <label className="field">
            <span className="field-label">Support email</span>
            <input
              type="email"
              value={form.support_email ?? ""}
              onChange={(e) => set("support_email", e.target.value || null)}
            />
          </label>
          <label className="field">
            <span className="field-label">Support phone</span>
            <input
              type="tel"
              value={form.support_phone ?? ""}
              onChange={(e) => set("support_phone", e.target.value || null)}
              maxLength={50}
            />
          </label>
          <label className="field">
            <span className="field-label">Default ticket queue</span>
            <input
              type="text"
              value={form.default_ticket_queue ?? ""}
              onChange={(e) => set("default_ticket_queue", e.target.value || null)}
              maxLength={50}
              placeholder="tier1"
            />
          </label>
        </section>

        <section className="settings-section">
          <h2>Hours and locale</h2>
          <div className="field">
            <span className="field-label">Business hours</span>
            <div className="hours-grid">
              {WEEKDAYS.map(({ key, label }) => (
                <HoursRow
                  key={key}
                  label={label}
                  value={(form.business_hours?.[key]) ?? null}
                  onChange={(val) => setHours(key, val)}
                />
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Time zone</span>
            <select
              value={tzOther ? "other" : (form.time_zone ?? "America/New_York")}
              onChange={(e) => {
                if (e.target.value === "other") {
                  setTzOther(true);
                } else {
                  setTzOther(false);
                  set("time_zone", e.target.value);
                }
              }}
            >
              {US_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
              <option value="other">Other...</option>
            </select>
            {tzOther && (
              <input
                type="text"
                placeholder="e.g. Europe/London"
                value={form.time_zone ?? ""}
                onChange={(e) => set("time_zone", e.target.value)}
                className="tz-other-input"
              />
            )}
          </div>
        </section>

        <div className="settings-actions">
          {update.isError && (
            <span className="error-inline">Save failed. Check the values and try again.</span>
          )}
          {saved && !update.isError && (
            <span className="success-inline">Saved.</span>
          )}
          <button type="submit" className="primary-btn" disabled={update.isPending}>
            {update.isPending ? "Saving..." : "Save settings"}
          </button>
        </div>

      </form>
    </div>
  );
}
