// Unit tests for the inventory API hook layer.
//
// Run with: npx vitest run src/api/inventory.test.ts
//
// Mocks global fetch so no real HTTP is made. Verifies that each hook
// calls the correct URL and attaches the Bearer token from localStorage.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Fixtures ──────────────────────────────────────────────────────────

const TEST_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test";
const BASE       = "/api/inventory";

function makeOkResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status:  200,
    headers: { "content-type": "application/json" },
  });
}

function lastFetchArgs(): [string, RequestInit] {
  const mock = global.fetch as ReturnType<typeof vi.fn>;
  const last  = mock.mock.calls[mock.mock.calls.length - 1];
  return last as [string, RequestInit];
}

// ── Setup ─────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  // Simulate a logged-in user (the api client reads this key)
  localStorage.setItem("conduit-jwt", TEST_TOKEN);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

// ── Tests ─────────────────────────────────────────────────────────────

describe("inventory api client", () => {
  it("GET /api/inventory/items passes Bearer token", async () => {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({ ok: true, data: {} })
    );

    const { api } = await import("./client");
    await api.get(`${BASE}/items`);

    const [url, init] = lastFetchArgs();
    expect(url).toContain(`${BASE}/items`);
    const auth = (init.headers as Headers).get?.("authorization")
      ?? (init.headers as Record<string, string>)["authorization"];
    expect(auth).toBe(`Bearer ${TEST_TOKEN}`);
  });

  it("GET /api/inventory/items uses relative URL (same-origin)", async () => {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    mockFetch.mockResolvedValueOnce(makeOkResponse({ ok: true, data: {} }));

    const { api } = await import("./client");
    await api.get(`${BASE}/items`);

    const [url] = lastFetchArgs();
    // Relative path — does not include a hostname
    expect(url).not.toMatch(/^https?:\/\//);
    expect(url).toContain("/inventory/items");
  });

  it("POST /api/inventory/transactions sends JSON body", async () => {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    mockFetch.mockResolvedValueOnce(
      makeOkResponse({ ok: true, data: { transaction: {}, item: {} } })
    );

    const { api } = await import("./client");
    const body = { itemId: "abc123", type: "OUT", qty: 2 };
    await api.post(`${BASE}/transactions`, body);

    const [url, init] = lastFetchArgs();
    expect(url).toContain(`${BASE}/transactions`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject(body);
  });

  it("PATCH /api/inventory/items/.../... sends PATCH method", async () => {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    mockFetch.mockResolvedValueOnce(makeOkResponse({ ok: true, data: {} }));

    const { api } = await import("./client");
    await api.patch(`${BASE}/items/CPE/item-1`, { qty: 5 });

    const [, init] = lastFetchArgs();
    expect(init.method).toBe("PATCH");
  });

  it("clears token from localStorage on 401 response", async () => {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), {
        status:  401,
        headers: { "content-type": "application/json" },
      })
    );

    const { api, ApiError } = await import("./client");
    await expect(api.get(`${BASE}/items`)).rejects.toBeInstanceOf(ApiError);
    expect(localStorage.getItem("conduit-jwt")).toBeNull();
  });
});
