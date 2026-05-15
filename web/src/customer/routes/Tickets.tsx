import { Link } from "react-router-dom";

import { useCustomerTickets } from "../api/hooks";

export function TicketsScreen() {
  const tickets = useCustomerTickets();

  return (
    <div className="portal-page">
      <div className="portal-page-header">
        <h1 className="portal-page-title">Support tickets</h1>
        <Link to="/customer/tickets/new" className="portal-btn portal-btn-primary portal-btn-sm">
          New ticket
        </Link>
      </div>

      {tickets.isLoading ? <p>Loading…</p> : null}

      {tickets.data && tickets.data.count === 0 ? (
        <p className="portal-muted">No tickets yet.</p>
      ) : null}

      <div className="portal-list">
        {tickets.data?.data.map((t) => (
          <Link key={t.id} to={`/customer/tickets/${t.id}`} className="portal-list-item">
            <div className="portal-list-item-main">
              <span className="portal-list-item-title">{t.subject}</span>
              <span className={`portal-badge portal-badge-${t.status}`}>{t.status}</span>
            </div>
            <div className="portal-list-item-meta">
              <span>{t.ticket_number}</span>
              <span>{new Date(t.opened_at).toLocaleDateString()}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
