import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  authHeader,
  closeTestApp,
  createTestApp,
  createUserDirect,
  loginToken,
  resetDb,
} from "../test-helpers/helpers.js";

const TEST_PASSWORD = "test-password-1234";

describe("auth", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await closeTestApp(ctx.app, ctx.db);
  });
  afterEach(async () => {
    await resetDb(ctx.db);
  });

  it("POST /auth/login returns a token for valid creds", async () => {
    await createUserDirect(ctx.db, {
      email: "valid@example.com",
      password: TEST_PASSWORD,
      role: "admin",
    });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "valid@example.com", password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { token: string; user: { role: string } } };
    expect(body.data.token).toMatch(/^eyJ/); // JWT starts with the base64 of "{"
    expect(body.data.user.role).toBe("admin");
  });

  it("POST /auth/login 401s on wrong password", async () => {
    await createUserDirect(ctx.db, {
      email: "wrong-pw@example.com",
      password: TEST_PASSWORD,
    });
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "wrong-pw@example.com", password: "nope" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("POST /auth/login 401s on unknown email", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "nobody@example.com", password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(401);
  });

  it("POST /auth/login 400s on malformed body", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "not-an-email", password: "" }, // password too short
    });
    expect(res.statusCode).toBe(400);
  });

  it("GET /auth/me 401s without a token", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
    });
    expect(res.statusCode).toBe(401);
  });

  it("GET /auth/me returns the user when token is valid", async () => {
    await createUserDirect(ctx.db, {
      email: "me@example.com",
      password: TEST_PASSWORD,
      role: "operator",
      name: "Test User",
    });
    const token = await loginToken(ctx.app, "me@example.com", TEST_PASSWORD);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: authHeader(token),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { data: { email: string; role: string; display_name: string | null } };
    expect(body.data.email).toBe("me@example.com");
    expect(body.data.role).toBe("operator");
    expect(body.data.display_name).toBe("Test User");
  });
});
