import { useState } from "react";

import { useCustomerAccount, useChangePassword } from "../api/hooks";

export function AccountScreen() {
  const account = useCustomerAccount();
  const changePassword = useChangePassword();

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [pwMsg, setPwMsg] = useState<string | null>(null);

  const a = account.data?.data;

  async function handleChangePw(e: React.FormEvent) {
    e.preventDefault();
    try {
      await changePassword.mutateAsync({ current_password: currentPw, new_password: newPw });
      setPwMsg("Password updated.");
      setCurrentPw("");
      setNewPw("");
    } catch {
      setPwMsg("Could not update password. Check your current password and try again.");
    }
  }

  return (
    <div className="portal-page">
      <h1 className="portal-page-title">Your account</h1>

      {account.isLoading ? <p>Loading…</p> : null}
      {a ? (
        <div className="portal-card portal-card-full">
          <div className="portal-detail-row">
            <span className="portal-detail-label">Account number</span>
            <span>{a.account_number}</span>
          </div>
          <div className="portal-detail-row">
            <span className="portal-detail-label">Status</span>
            <span>{a.status}</span>
          </div>
          {a.billing_day ? (
            <div className="portal-detail-row">
              <span className="portal-detail-label">Billing day</span>
              <span>Day {a.billing_day} of each month</span>
            </div>
          ) : null}
          {a.address_line1 ? (
            <div className="portal-detail-row">
              <span className="portal-detail-label">Service address</span>
              <span>{a.address_line1}, {a.city}, {a.state} {a.zip}</span>
            </div>
          ) : null}
          {a.contact_email ? (
            <div className="portal-detail-row">
              <span className="portal-detail-label">Contact email</span>
              <span>{a.contact_email}</span>
            </div>
          ) : null}
          {a.contact_phone ? (
            <div className="portal-detail-row">
              <span className="portal-detail-label">Phone</span>
              <span>{a.contact_phone}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <h2 className="portal-section-title">Change password</h2>
      {pwMsg ? <div className="portal-alert portal-alert-info">{pwMsg}</div> : null}
      <form onSubmit={handleChangePw} className="portal-form portal-form-narrow">
        <label className="portal-label">
          Current password
          <input
            type="password"
            className="portal-input"
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            required
          />
        </label>
        <label className="portal-label">
          New password
          <input
            type="password"
            className="portal-input"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            minLength={8}
            required
          />
        </label>
        <button
          type="submit"
          className="portal-btn portal-btn-primary"
          disabled={changePassword.isPending}
        >
          {changePassword.isPending ? "Updating…" : "Update password"}
        </button>
      </form>
    </div>
  );
}
