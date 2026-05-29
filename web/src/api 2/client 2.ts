// Tiny typed fetch wrapper for the Conduit API.
//
// In dev, /api/* is proxied by Vite to localhost:3000 (see vite.config.ts).
// In prod we assume the SPA + API live behind the same domain, so the same
// relative URL works without changes. If you split them across domains later
// (api.conduit.example.com vs admin.conduit.example.com), set
// VITE_API_BASE_URL and route through that.

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Read the token directly from localStorage on each request so the
// wrapper stays a pure module (no React deps). AuthContext keeps the
// stored value in sync; logging out clears it; expiry clears it via
// the 401 handling below.
function readToken(): string | null {
  try {
    return localStorage.getItem("conduit-jwt");
  } catch {
    return null;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  headers.set("accept", "application/json");

  const token = readToken();
  if (token && !headers.has("authorization")) {
    headers.set("authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });

  // 401 means the token is invalid or expired. Wipe it so AuthContext's
  // /auth/me check returns null on next load, redirecting to /login.
  // Don't redirect here -- the calling code handles navigation.
  if (res.status === 401) {
    try {
      localStorage.removeItem("conduit-jwt");
    } catch {
      // Ignore storage errors -- token will get refreshed on next login.
    }
  }

  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    const msg =
      typeof body === "object" && body !== null && "error" in body
        ? String((body as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new ApiError(res.status, body, msg);
  }

  return body as T;
}

export const api = {
  get:  <T>(path: string)              => request<T>(path),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
