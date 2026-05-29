import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateTechnician } from "../api/hooks";

export function TechnicianNew() {
  const navigate = useNavigate();
  const create = useCreateTechnician();

  const [form, setForm] = useState({
    employee_number: "",
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
    skills: "",
    notes: "",
  });

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    create.mutate(
      {
        employee_number: form.employee_number,
        first_name: form.first_name,
        last_name: form.last_name,
        ...(form.email ? { email: form.email } : {}),
        ...(form.phone ? { phone: form.phone } : {}),
        skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
        ...(form.notes ? { notes: form.notes } : {}),
      },
      { onSuccess: (res) => navigate(`/technicians/${res.data.id}`) },
    );
  };

  return (
    <div>
      <div className="page-header">
        <h1>New Technician</h1>
      </div>

      <form onSubmit={onSubmit} className="form">
        <fieldset>
          <legend>Identity</legend>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Employee number *</label>
              <input required value={form.employee_number} onChange={set("employee_number")} />
            </div>
            <div className="field" />
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">First name *</label>
              <input required value={form.first_name} onChange={set("first_name")} />
            </div>
            <div className="field">
              <label className="field-label">Last name *</label>
              <input required value={form.last_name} onChange={set("last_name")} />
            </div>
          </div>
          <div className="row-2">
            <div className="field">
              <label className="field-label">Email</label>
              <input type="email" value={form.email} onChange={set("email")} />
            </div>
            <div className="field">
              <label className="field-label">Phone</label>
              <input type="tel" value={form.phone} onChange={set("phone")} />
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Skills and notes</legend>
          <div className="field">
            <label className="field-label">Skills (comma-separated)</label>
            <input
              value={form.skills}
              onChange={set("skills")}
              placeholder="fiber_splice, calix_install, aerial"
            />
          </div>
          <div className="field">
            <label className="field-label">Notes</label>
            <textarea value={form.notes} onChange={set("notes")} rows={3} />
          </div>
        </fieldset>

        <div className="account-actions">
          <button type="submit" className="primary" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create technician"}
          </button>
          {create.error ? (
            <span className="error-box">
              {create.error instanceof Error ? create.error.message : "Create failed"}
            </span>
          ) : null}
        </div>
      </form>
    </div>
  );
}
