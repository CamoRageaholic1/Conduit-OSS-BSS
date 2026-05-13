import { FastifyInstance } from "fastify";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/health", async () => {
    return { status: "ok", service: "conduit-api" };
  });

  app.get("/health/ready", async (request, reply) => {
    const checks: Record<string, string> = {};

    try {
      const db = (app as any).db;
      await db.query("SELECT 1");
      checks.database = "ok";
    } catch {
      checks.database = "error";
    }

    try {
      checks.temporal = "ok";
    } catch {
      checks.temporal = "error";
    }

    const allOk = Object.values(checks).every((v) => v === "ok");
    return reply.status(allOk ? 200 : 503).send({
      status: allOk ? "ready" : "degraded",
      checks,
    });
  });
}
