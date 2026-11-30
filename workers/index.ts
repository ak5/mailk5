import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createRequestHandler } from "react-router";
import { z, ZodError } from "zod";
import { filters, generateAddress, waitInput } from "../packages/sdk/src/index";
import { ip, sameOrigin, verifySecret } from "./auth";
import { handleOAuth, oauthMcp, oauthPaths } from "./oauth";
import { openapi } from "./openapi";
import { receive } from "./email";
import { store } from "./store";

declare module "react-router" {
  interface AppLoadContext { env: Env }
}

const dashboard = createRequestHandler(() => import("virtual:react-router/server-build"), import.meta.env.MODE);
const api = new Hono<{ Bindings: Env }>();
const offset = z.coerce.number().int().min(0).max(100_000).default(0);
const id = z.uuid();
const address = z.string().min(1).max(254);

api.get("/api/health", async (c) => {
  await c.env.DB.prepare("SELECT 1 FROM messages LIMIT 1").first();
  return c.json({ ok: true });
});
api.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  if (!(await c.env.REQUEST_LIMIT.limit({ key: ip(c.req.raw) })).success) return c.json({ error: "Rate limited" }, 429);
  if (c.req.header("Origin") && !sameOrigin(c.req.raw)) return c.json({ error: "Forbidden origin" }, 403);
  const bearer = c.req.header("Authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
  if (!(await verifySecret(bearer, c.env.MAILTEST_SECRET))) {
    if (c.req.path === "/mcp") return oauthMcp(c.req.raw, c.env, async () => { await next(); return c.res; });
    c.header("WWW-Authenticate", "Bearer");
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});
api.use("*", bodyLimit({ maxSize: 16 * 1024 }));
api.onError((error, c) => {
  if (error instanceof ZodError || error instanceof SyntaxError) return c.json({ error: "Invalid request" }, 400);
  return c.json({ error: "Request failed" }, 500);
});
api.get("/api/openapi.json", (c) => c.json(openapi));
api.get("/api/messages", async (c) => c.json(await store(c.env.DB).list(filters.parse(c.req.query()), offset.parse(c.req.query("offset")))));
api.get("/api/messages/:id", async (c) => {
  const message = await store(c.env.DB).get(id.parse(c.req.param("id")));
  return message ? c.json(message) : c.json({ error: "Message not found" }, 404);
});
api.delete("/api/messages/:id", async (c) => {
  await store(c.env.DB).deleteMessage(id.parse(c.req.param("id")));
  return c.body(null, 204);
});
api.post("/api/messages/wait", async (c) => {
  const message = await store(c.env.DB).wait(waitInput.parse(await c.req.json()), c.req.raw.signal);
  return message ? c.json(message) : c.json({ error: "Timed out" }, 408);
});
api.get("/api/inboxes", async (c) => c.json(await store(c.env.DB).inboxes(offset.parse(c.req.query("offset")))));
api.get("/api/inboxes/:address", async (c) => c.json(await store(c.env.DB).list({ to: address.parse(c.req.param("address")) }, offset.parse(c.req.query("offset")))));
api.delete("/api/inboxes/:address", async (c) => {
  await store(c.env.DB).clearInbox(address.parse(c.req.param("address")));
  return c.body(null, 204);
});
function result(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data ?? null) }] };
}

api.all("/mcp", async (c) => {
  const db = store(c.env.DB);
  const server = new McpServer({ name: "mailtest", version: "0.1.0" });
  server.registerTool("generate_email_address", {}, async () =>
    result({ address: generateAddress(c.env.MAILTEST_HOSTNAME) }));
  server.registerTool("list_inboxes", { inputSchema: { offset } }, async (input) =>
    result(await db.inboxes(offset.parse(input.offset))));
  server.registerTool("list_messages", { inputSchema: filters.extend({ offset }) }, async (input) =>
    result(await db.list(filters.parse(input), offset.parse(input.offset))));
  server.registerTool("get_message", { inputSchema: { id } }, async (input) => result(await db.get(input.id)));
  server.registerTool("wait_for_email", { inputSchema: waitInput }, async (input, extra) => {
    const signal = AbortSignal.any([c.req.raw.signal, extra.signal]);
    return result(await db.wait(waitInput.parse(input), signal));
  });
  server.registerTool("extract_verification_code", { inputSchema: { id } }, async (input) => result((await db.get(input.id))?.codes));
  server.registerTool("extract_links", { inputSchema: { id } }, async (input) => result((await db.get(input.id))?.links));
  server.registerTool("delete_message", { inputSchema: { id } }, async (input) => {
    await db.deleteMessage(input.id);
    return result({ ok: true });
  });
  server.registerTool("clear_inbox", { inputSchema: { address } }, async (input) => {
    await db.clearInbox(input.address);
    return result({ ok: true });
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(c.req.raw);
  } finally {
    await server.close();
  }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const hostname = env.MAILTEST_HOSTNAME;
    if (hostname.startsWith("www.") && url.hostname === hostname.slice(4)) {
      url.hostname = hostname;
      return Response.redirect(url, 308);
    }
    const path = url.pathname;
    if (path.startsWith("/assets/")) return env.ASSETS.fetch(request);
    if (oauthPaths.has(path)) {
      if (Number(request.headers.get("content-length")) > 16_384) return new Response(null, { status: 413 });
      const response = await handleOAuth(request, env).catch(() => new Response("OAuth request failed", { status: 500 }));
      const secured = new Response(response.body, response);
      secured.headers.set("Cache-Control", "no-store");
      if (!secured.headers.has("Referrer-Policy")) {
        secured.headers.set("Referrer-Policy", path.startsWith("/connect/") ? "same-origin" : "no-referrer");
      }
      return secured;
    }
    if (path === "/mcp" || path === "/api" || path.startsWith("/api/")) return api.fetch(request, env, ctx);
    const response = await dashboard(request, { env });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "same-origin");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  },
  email: receive,
  async scheduled(_event, env) {
    await store(env.DB).expire();
  },
} satisfies ExportedHandler<Env>;
