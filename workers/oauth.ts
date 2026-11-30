import { requireMcpAuth } from "@better-auth/mcp";
import { oauthProviderAuthServerMetadata, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { readTheme } from "../app/theme";
import dashboardStyles from "../app/style.css?inline";
import { hasSession, ip, sameOrigin, verifySecret } from "./auth";
import { oauthOptions, owner, scope } from "./oauth-config";

export const oauthPaths = new Set([
  "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server/oauth", "/oauth/oauth2/authorize",
  "/oauth/oauth2/register", "/oauth/oauth2/token", "/oauth/oauth2/revoke", "/oauth/jwks",
  "/connect/login", "/connect/approve",
]);

function provider(request: Request, env: Env) {
  const url = new URL(request.url);
  const origin = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ? url.origin : `https://${env.MAILTEST_HOSTNAME}`;
  const secret = env.MAILTEST_OAUTH_SECRET;
  if (!secret || !env.MAILTEST_SECRET || origin !== url.origin) return;
  return {
    auth: betterAuth(oauthOptions(origin, secret, env.DB, (password) => verifySecret(password, env.MAILTEST_SECRET))),
    origin,
    secret,
  };
}

export async function oauthMcp(request: Request, env: Env, next: () => Promise<Response>) {
  const instance = provider(request, env);
  if (!instance) return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  return requireMcpAuth(instance.auth, async (_request, claims) => {
    const client = typeof claims.azp === "string" && claims.sub === "mailtest-owner" &&
      await env.DB.prepare('SELECT 1 FROM "oauthClient" WHERE "clientId" = ? AND coalesce("disabled", 0) = 0')
        .bind(claims.azp).first();
    if (!client) return new Response("Connection disabled", { status: 403 });
    return next();
  }, { resource: instance.origin + "/mcp", requiredScopes: [scope], challengeScopes: [scope, "offline_access"] })(request);
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export async function handleOAuth(request: Request, env: Env) {
  const instance = provider(request, env);
  if (!instance) return new Response("OAuth is unavailable", { status: 503 });
  const { auth, origin, secret } = instance;
  const url = new URL(request.url);
  const path = url.pathname;
  const limit = path === "/connect/login" || path.endsWith("/register") ? env.LOGIN_LIMIT : env.REQUEST_LIMIT;
  if (!(await limit.limit({ key: "oauth:" + ip(request) })).success) return new Response("Rate limited", { status: 429 });
  if (path === "/.well-known/oauth-authorization-server/oauth") return oauthProviderAuthServerMetadata(auth)(request);
  if (!path.startsWith("/connect/")) return auth.handler(request);
  const login = path === "/connect/login";
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405 });
  if (request.method === "POST" && !sameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const form = request.method === "POST" ? await request.formData() : undefined;
  const query = form ? String(form.get("oauth_query") ?? "") : url.search.slice(1);
  if (!query || !(await verifyOAuthQueryParams(query, secret))) {
    return new Response("Connection request expired or invalid. Start sign-in again from your agent.", { status: 400 });
  }
  const clientId = new URLSearchParams(query).get("client_id");
  const client = clientId && await env.DB.prepare('SELECT "name", "disabled" FROM "oauthClient" WHERE "clientId" = ?')
    .bind(clientId).first<{ name: string | null; disabled: number | null }>();
  if (!client || client.disabled) return new Response("Unknown or disconnected agent. Add it again in your client.", { status: 400 });
  const dashboardSession = login && await hasSession(request, env.MAILTEST_SECRET);
  if (form || dashboardSession) {
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.set("accept", "application/json");
    headers.set("origin", origin);
    headers.set("content-type", "application/json");
    const response = await auth.handler(new Request(origin + (login ? "/oauth/sign-in/email" : "/oauth/oauth2/consent"), {
      method: "POST", headers,
      body: JSON.stringify(login
        ? { email: owner, password: dashboardSession ? env.MAILTEST_SECRET : String(form?.get("password") ?? ""), oauth_query: query }
        : { accept: form?.get("approve") === "yes", oauth_query: query }),
    }));
    const body = await response.json().catch(() => null) as { url?: string } | null;
    if (response.ok && body?.url) {
      const destination = new URL(body.url, origin);
      const headers = new Headers();
      for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
      if (destination.origin === origin) {
        headers.set("Location", destination.href);
        return new Response(null, { status: 303, headers });
      }
      if (destination.protocol !== "https:" && !(destination.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(destination.hostname))) {
        return new Response("Unsupported callback URL", { status: 400 });
      }
      // Chrome can block a cross-origin HTTP redirect from a form with form-action 'self'.
      const callback = escapeHtml(destination.href);
      const agent = escapeHtml(client.name || "your agent");
      headers.set("Referrer-Policy", "no-referrer");
      return connectionPage(request, headers, `<h1>Return to ${agent}</h1>
        <p><a href="${callback}">Continue to ${agent}</a> if it doesn’t open automatically.</p>`,
        `<meta http-equiv="refresh" content="0;url=${callback}">`);

    }
  }
  const name = escapeHtml(client.name || "Unnamed agent");
  const fields = login
    ? '<label>Admin password <input type="password" name="password" autocomplete="current-password" required></label> <button class="primary">Sign in</button>'
    : '<button class="primary" name="approve" value="yes">Allow access</button> <button name="approve" value="no">Deny</button>';
  return connectionPage(request, new Headers(), `<h1>Connect to Mailtest</h1>
    <p><strong>${name}</strong> is requesting full MCP access to all inboxes, including deleting messages and clearing inboxes.</p>
    ${form ? '<p role="alert">Could not continue. Check your password or restart the connection.</p>' : ''}
    <form method="post" action="${path}"><input type="hidden" name="oauth_query" value="${escapeHtml(query)}">${fields}</form>`,
    "", form ? 400 : 200);
}

function connectionPage(request: Request, headers: Headers, content: string, head = "", status = 200) {
  const nonce = crypto.randomUUID();
  headers.set("Content-Type", "text/html; charset=UTF-8");
  headers.set("Content-Security-Policy", `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; form-action 'self'`);
  return new Response(`<!doctype html><html lang="en" data-theme="${readTheme(request)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Connect to Mailtest</title>${head}<style nonce="${nonce}">${dashboardStyles}</style></head>
    <body><main class="login">${content}</main></body></html>`, { status, headers });
}

export function connectedAgents(db: D1Database) {
  return db.prepare('SELECT DISTINCT c."clientId", c."name" FROM "oauthClient" c JOIN "oauthConsent" g ON g."clientId" = c."clientId" WHERE coalesce(c."disabled", 0) = 0 ORDER BY c."name"')
    .all<{ clientId: string; name: string | null }>();
}

export function disconnectAgent(db: D1Database, id: string) {
  return db.prepare('UPDATE "oauthClient" SET "disabled" = 1 WHERE "clientId" = ? AND EXISTS (SELECT 1 FROM "oauthConsent" WHERE "clientId" = ?)')
    .bind(id, id).run();
}
