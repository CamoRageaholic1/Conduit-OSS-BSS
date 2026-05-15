/**
 * Auth context for the customer portal.
 * Uses a separate localStorage key (conduit_customer_token) so a
 * customer login never clobbers an operator's token.
 */

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { customerApi, readCustomerToken, writeCustomerToken } from "../api/customerClient";

export interface CustomerAuthUser {
  id: string;
  email: string;
  account_id: string;
}

interface CustomerAuthContextValue {
  user: CustomerAuthUser | null;
  loading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const CustomerAuthContext = createContext<CustomerAuthContextValue | null>(null);

export function CustomerAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CustomerAuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function checkSession() {
      if (!readCustomerToken()) {
        setLoading(false);
        return;
      }
      try {
        const res = await customerApi.get<{
          data: CustomerAuthUser & { account: unknown };
        }>("/customer/me");
        if (!cancelled) {
          setUser({ id: res.data.id, email: res.data.email, account_id: res.data.account_id });
        }
      } catch {
        writeCustomerToken(null);
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    checkSession();
    return () => { cancelled = true; };
  }, []);

  const login = async (email: string, password: string) => {
    setError(null);
    try {
      const res = await customerApi.post<{
        data: { token: string; customer: CustomerAuthUser };
      }>("/customer/login", { email, password });
      writeCustomerToken(res.data.token);
      setUser(res.data.customer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Login failed";
      setError(msg);
      throw err;
    }
  };

  const logout = () => {
    writeCustomerToken(null);
    setUser(null);
  };

  return (
    <CustomerAuthContext.Provider value={{ user, loading, error, login, logout }}>
      {children}
    </CustomerAuthContext.Provider>
  );
}

export function useCustomerAuth(): CustomerAuthContextValue {
  const ctx = useContext(CustomerAuthContext);
  if (!ctx) throw new Error("useCustomerAuth must be used inside <CustomerAuthProvider>");
  return ctx;
}
