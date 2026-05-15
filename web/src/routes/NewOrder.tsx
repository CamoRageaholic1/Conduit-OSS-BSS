import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateOrder } from "../api/hooks";
import type { OrderInput } from "../api/types";

const generateAccountNumber = () => String(Math.floor(10000000 + Math.random() * 90000000));

const emptyOrder = (accountNumber: string): OrderInput => ({
  account_number: accountNumber,
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  address_line1: "",
  city: "",
  state: "",
  zip: "",
  billing_day: 15,
  account_type: "residential",
  stripe_customer_id: "",
});

export function NewOrder() {
  const navigate = useNavigate();
  const [order, setOrder] = useState<OrderInput>(() => emptyOrder(generateAccountNumber()));
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const createOrder = useCreateOrder();

  const update = <K extends keyof OrderInput>(key: K, value: OrderInput[K]) =>
    setOrder((prev) => ({ ...prev, [key]: value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Strip empty-string optional fields so they don't get sent as "" --
    // the API treats missing-vs-empty differently for some fields (e.g.
    // stripe_customer_id, which is either a real "cus_..." or absent).
    const clean: OrderInput = {
      ...order,
      email: order.email?.trim() || undefined,
      phone: order.phone?.trim() || undefined,
      stripe_customer_id: order.stripe_customer_id?.trim() || undefined,
    };
    try {
      await createOrder.mutateAsync(clean);
      // After kicking the workflow, drop the operator on the workflow runs page
      // so they can watch the new provisioning_run advance through its stages.
      navigate("/workflows/provisioning");
    } catch {
      // Error surface via createOrder.error below.
    }
  };

  return (
    <div>
      <h1>New Order</h1>
      <p className="muted">
        Creates an account in <code>lead</code> status and kicks the
        ProvisioningWorkflow. Calix activation is stubbed for now -- the
        workflow waits on a <code>calix_activated</code> signal.
      </p>

      <form onSubmit={onSubmit} className="form">
        <fieldset>
          <legend>Account</legend>
          <Field label="Account number">
            <div className="field-inline">
              <input
                required
                value={order.account_number}
                onChange={(e) => update("account_number", e.target.value)}
              />
              <button
                type="button"
                className="small-btn"
                onClick={() => update("account_number", generateAccountNumber())}
              >
                Regenerate
              </button>
            </div>
          </Field>
          <Field label="Account type">
            <select
              value={order.account_type ?? "residential"}
              onChange={(e) =>
                update("account_type", e.target.value as OrderInput["account_type"])
              }
            >
              <option value="residential">Residential</option>
              <option value="small_business">Small Business</option>
              <option value="enterprise">Enterprise</option>
            </select>
          </Field>
          <Field label="Billing day (1-28)">
            <input
              type="number"
              min={1}
              max={28}
              value={order.billing_day ?? 15}
              onChange={(e) => update("billing_day", Number(e.target.value))}
            />
          </Field>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={stripeEnabled}
              onChange={(e) => {
                setStripeEnabled(e.target.checked);
                if (!e.target.checked) update("stripe_customer_id", "");
              }}
            />
            Enable Stripe Customer ID
            {stripeEnabled && (
              <input
                value={order.stripe_customer_id ?? ""}
                onChange={(e) => update("stripe_customer_id", e.target.value)}
                placeholder="cus_..."
              />
            )}
          </label>
        </fieldset>

        <fieldset>
          <legend>Primary contact</legend>
          <div className="row-2">
            <Field label="First name">
              <input
                required
                value={order.first_name}
                onChange={(e) => update("first_name", e.target.value)}
              />
            </Field>
            <Field label="Last name">
              <input
                required
                value={order.last_name}
                onChange={(e) => update("last_name", e.target.value)}
              />
            </Field>
          </div>
          <Field label="Email">
            <input
              type="email"
              value={order.email ?? ""}
              onChange={(e) => update("email", e.target.value)}
            />
          </Field>
          <Field label="Phone">
            <input
              type="tel"
              value={order.phone ?? ""}
              onChange={(e) => update("phone", e.target.value)}
            />
          </Field>
        </fieldset>

        <fieldset>
          <legend>Service location</legend>
          <Field label="Address line 1">
            <input
              required
              value={order.address_line1}
              onChange={(e) => update("address_line1", e.target.value)}
            />
          </Field>
          <div className="row-3">
            <Field label="City">
              <input
                required
                value={order.city}
                onChange={(e) => update("city", e.target.value)}
              />
            </Field>
            <Field label="State">
              <input
                required
                value={order.state}
                onChange={(e) => update("state", e.target.value)}
                maxLength={2}
                placeholder="ME"
              />
            </Field>
            <Field label="ZIP">
              <input
                required
                value={order.zip}
                onChange={(e) => update("zip", e.target.value)}
                placeholder="04048"
              />
            </Field>
          </div>
        </fieldset>

        {createOrder.error ? (
          <div className="error-box">
            {createOrder.error instanceof Error
              ? createOrder.error.message
              : "Failed to create order"}
          </div>
        ) : null}

        <button type="submit" disabled={createOrder.isPending} className="primary">
          {createOrder.isPending ? "Creating…" : "Create order"}
        </button>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
