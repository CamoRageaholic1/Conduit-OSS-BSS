/**
 * Auth context + provider.
 *
 * Stores the JWT in localStorage so it survives reloads. On mount,
 * the provider calls GET /auth/me to validate the token + load the
 * user record; if that 401s, the token is cleared.
 *
 * The actual fetch wrapper in api/client.ts reads the token via
 * `getToken()` (module-level, so the wrapper doesn't need to be a
 * hook). Token writes go through setToken() which also fires a
 * window storage event so other tabs notice the change.
 */

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { api } from "../api/client";
import type { Role } from "../api/types";

const TOKEN_KEY = "conduit-jwt";

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;          // true while we're checking /auth/me on mount
  error: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

// Module-level token helpers so the fetch wrapper can read without hooks.
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // On mount, if we have a stored token, check it still works.
  useEffect(() => {
    let cancelled = false;
    async function checkSession() {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const res = await api.get<{ data: AuthUser }>("/auth/me");
        if (!cancelled) setUser(res.data);
      } catch {
        // Token is invalid / expired -- clear it.
        setToken(null);
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = async (email: string, password: string) => {
    setError(null);
    try {
      const res = await api.post<{
        data: { token: string; user: AuthUser };
      }>("/auth/login", { email, password });
      setToken(res.data.token);
      setUser(res.data.user);
    } catch (err: any) {
      const msg = err?.message ?? "Login failed";
      setError(msg);
      throw err;
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, error, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
