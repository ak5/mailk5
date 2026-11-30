import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const upgrade = new DatabaseSync(":memory:");
upgrade.exec(readFileSync("migrations/0001_initial.sql", "utf8"));
upgrade.exec("INSERT INTO projects VALUES ('sample'); INSERT INTO messages VALUES ('keep','sample','test+sample-abc@example.com','sender','subject','{}',1,2);");
upgrade.exec(readFileSync("migrations/0003_remove_projects.sql", "utf8"));
assert.equal(upgrade.prepare("SELECT recipient FROM messages").get().recipient, "test+sample-abc@example.com");
upgrade.close();

const state = mkdtempSync(join(tmpdir(), "mailtest-check-"));
const config = "build/server/wrangler.json";
const secret = "local-integration-test-key";
const env = { ...process.env, WRANGLER_LOG_PATH: join(state, "wrangler.log") };
const database = ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", config, "--persist-to", state];
const authorization = { Authorization: `Bearer ${secret}` };
let dev;

async function start(key) {
  dev = spawn("pnpm", ["exec", "wrangler", "dev", "--config", config, "--ip", "127.0.0.1",
    "--port", "0", "--inspector-port", "0", "--test-scheduled", "--persist-to", state,
    "--var", `MAILTEST_SECRET:${key}`, "--var", "MAILTEST_OAUTH_SECRET:oauth-integration-secret-at-least-32-characters"], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  dev.stdout.on("data", (chunk) => { output += chunk; });
  dev.stderr.on("data", (chunk) => { output += chunk; });
  for (let i = 0; i < 100; i++) {
    const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (url) return url;
    if (dev.exitCode !== null) break;
    await delay(100);
  }
  throw new Error(output || "Local Worker did not start");
}

async function stop() {
  if (dev?.pid && dev.exitCode === null && !dev.signalCode) {
    const exited = once(dev, "exit");
    process.kill(-dev.pid, "SIGTERM");
    await exited;
  }
}

try {
  execFileSync("pnpm", database, { env, stdio: "inherit" });
  let origin = await start(secret);
  const request = (path, options) => fetch(origin + path, options);
  assert.equal((await request("/api/health")).status, 200);
  assert.equal((await request("/api/projects", { headers: authorization })).status, 404);
  const spec = await (await request("/api/openapi.json", { headers: authorization })).json();
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.paths["/api/messages/wait"].post.requestBody.content["application/json"].example.timeout, 30000);
  assert.ok(spec.paths["/api/messages/{id}"].get.responses["200"].content["application/json"].example.codes);
  assert.equal((await request("/api/messages")).status, 401);
  assert.equal((await request("/mcp", { headers: { Authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await request("/")).headers.get("referrer-policy"), "same-origin");
  const login = await request("/?index", {
    method: "POST", redirect: "manual", headers: { Origin: origin },
    body: new URLSearchParams({ intent: "login", password: secret }),
  });
  assert.equal(login.status, 302, await login.text());
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.match(await (await request("/inboxes", { headers: { Cookie: cookie } })).text(), />Inboxes<\/h1>/);

  const resource = origin + "/mcp";
  const challenge = await request("/mcp");
  assert.match(challenge.headers.get("www-authenticate"), /resource_metadata=/);
  const metadata = await (await request("/.well-known/oauth-protected-resource/mcp")).json();
  assert.equal(metadata.resource, resource);
  const discovery = await (await request("/.well-known/oauth-authorization-server/oauth")).json();
  const jsonPost = (url, body) => fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const callback = "http://127.0.0.1:48977/callback";
  const registration = await jsonPost(discovery.registration_endpoint, {
    client_name: "Integration agent", redirect_uris: [callback],
    grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none",
  });
  assert.ok(registration.ok);
  const { client_id } = await registration.json();
  const verifier = "random-verifier-for-local-oauth-tests-0123456789abcdef";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const authorize = new URL(discovery.authorization_endpoint);
  authorize.search = new URLSearchParams({
    client_id, redirect_uri: callback, resource, response_type: "code",
    code_challenge_method: "S256", code_challenge: Buffer.from(digest).toString("base64url"),
    state: "test-state", scope: "mailtest:full offline_access",
  });
  const navigate = (url, init) => fetch(url, { ...init, redirect: "manual" });
  const begin = await navigate(authorize, { headers: { Accept: "text/html" } });
  assert.ok([200, 302].includes(begin.status), await begin.clone().text());
  const loginLocation = begin.headers.get("location") ?? (await begin.json()).url;
  function submitPage(location, fields, session) {
    const url = new URL(location, origin);
    assert.equal(url.origin, origin);
    return navigate(origin + url.pathname, {
      method: "POST", headers: { Origin: origin, ...(session ? { Cookie: session } : {}) },
      body: new URLSearchParams({ ...fields, oauth_query: url.search.slice(1) }),
    });
  }
  const loginPage = await navigate(new URL(loginLocation, origin));
  assert.equal(loginPage.headers.get("referrer-policy"), "same-origin");
  assert.match(await loginPage.text(), /<style nonce=.*system-ui/s);
  const reused = await navigate(new URL(loginLocation, origin), { headers: { Cookie: cookie } });
  assert.equal(reused.status, 303, await reused.text());
  assert.match(reused.headers.get("location"), /\/connect\/approve\?/);
  const passwordSignIn = await submitPage(loginLocation, { password: secret });
  assert.equal(passwordSignIn.status, 303, await passwordSignIn.text());
  const signedIn = reused;
  const oauthCookie = signedIn.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
  const consentLocation = signedIn.headers.get("location");
  const denied = await submitPage(consentLocation, { approve: "no" }, oauthCookie);
  async function handoff(response) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const html = await response.text();
    assert.match(html, /http-equiv="refresh"/);
    const href = html.match(/<a href="([^"]+)"/)?.[1];
    assert.ok(href);
    return new URL(href.replaceAll("&amp;", "&"));
  }
  assert.equal((await handoff(denied)).searchParams.get("error"), "access_denied");
  const wrongCallback = new URL(authorize);
  wrongCallback.searchParams.set("redirect_uri", "https://invalid.example/callback");
  const rejectedCallback = await navigate(wrongCallback);
  const rejectedDestination = rejectedCallback.headers.get("location") ?? (await rejectedCallback.json()).url;
  assert.ok(!rejectedDestination?.startsWith("https://invalid.example/"));
  const approval = await submitPage(consentLocation, { approve: "yes" }, oauthCookie);
  const authorized = await handoff(approval);
  assert.equal(authorized.origin + authorized.pathname, callback);
  assert.equal(authorized.searchParams.get("state"), "test-state");
  const exchange = {
    grant_type: "authorization_code", client_id, redirect_uri: callback, resource,
    code: authorized.searchParams.get("code"), code_verifier: verifier,
  };
  const token = (body) => fetch(discovery.token_endpoint, { method: "POST", body: new URLSearchParams(body) });
  assert.ok(!(await token({ ...exchange, code_verifier: verifier + "bad" })).ok);
  assert.ok(!(await token({ ...exchange, resource: origin + "/api" })).ok);
  const exchanged = await token(exchange);
  assert.ok(exchanged.ok, await exchanged.clone().text());
  const { access_token, refresh_token } = await exchanged.json();
  assert.ok(access_token && refresh_token);
  const oauthHeader = { Authorization: `Bearer ${access_token}` };
  assert.equal((await request("/api/messages", { headers: oauthHeader })).status, 401);
  const agent = new Client({ name: "oauth-check", version: "1" });
  await agent.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: oauthHeader } }));
  assert.ok((await agent.listTools()).tools.some(({ name }) => name === "delete_message"));
  await agent.close();
  const refreshed = await token({ grant_type: "refresh_token", refresh_token, client_id, resource });
  assert.ok(refreshed.ok, await refreshed.clone().text());
  const replacement = await refreshed.json();
  assert.match(await (await request("/agents", { headers: { Cookie: cookie } })).text(), /Integration agent/);
  const disconnect = await request("/agents", {
    method: "POST", redirect: "manual", headers: { Origin: origin, Cookie: cookie },
    body: new URLSearchParams({ intent: "disconnect-agent", value: client_id }),
  });
  assert.equal(disconnect.status, 302, await disconnect.text());
  assert.equal((await request("/mcp", { headers: oauthHeader })).status, 403);
  assert.ok(!(await token({ grant_type: "refresh_token", refresh_token: replacement.refresh_token, client_id, resource })).ok);
  assert.ok(!(await token(exchange)).ok);

  const client = new Client({ name: "mailtest-integration", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: authorization } }));
  const args = { name: "generate_email_address", arguments: {} };
  const { address } = JSON.parse((await client.callTool(args)).content[0].text);
  const { address: other } = JSON.parse((await client.callTool(args)).content[0].text);
  assert.match(address, /^[a-f0-9]{32}@mailtest\.localhost$/);
  assert.notEqual(address, other);
  const sender = "sender@example.com";
  const sample = [
    `From: ${sender}`, "To: ignored@example.com", "Subject: Verification 123456",
    "Content-Type: text/html; charset=utf-8", "Message-ID: <test@example.com>", "",
    '<script>alert(1)</script><img src="https://example.com/pixel"><a href="https://example.com/verify">Verify</a>',
  ].join("\r\n");
  const send = (body, to = address) => request("/cdn-cgi/local/email?" + new URLSearchParams({ from: sender, to }), { method: "POST", body });
  const received = await send(sample);
  assert.equal(received.status, 200, await received.text());
  const wait = (to, timeout, signal) => request("/api/messages/wait", {
    method: "POST", headers: { ...authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ to, timeout }), signal,
  });
  const message = await (await wait(address, 0)).json();
  assert.deepEqual(message.codes, ["123456"]);
  assert.deepEqual(message.links, ["https://example.com/verify"]);
  assert.equal(message.to, address);
  assert.equal((await wait(other, 0)).status, 408);
  await assert.rejects(wait(other, 30_000, AbortSignal.timeout(100)), { name: "TimeoutError" });
  await send(sample + "x".repeat(530_000));
  assert.equal((await (await request("/api/messages", { headers: authorization })).json()).length, 1);

  assert.ok((await send(sample.replace("Verification 123456", "Other inbox subject"), "arbitrary.inbox@mailtest.localhost")).ok);
  const dashboard = (path) => request(path, { headers: { Cookie: cookie } }).then((response) => response.text());
  const inboxesPage = await dashboard("/inboxes");
  assert.match(inboxesPage, />Inboxes<\/a><a[^>]*href="\/messages"[^>]*>Messages<\/a>/);
  const allMessages = await dashboard("/messages");
  assert.match(allMessages, />Messages<\/h1>/);
  assert.match(allMessages, /Other inbox subject/);
  const inboxLink = "/inboxes/" + encodeURIComponent(address);
  assert.ok(inboxesPage.includes(inboxLink));
  const inboxPage = await dashboard(inboxLink);
  assert.match(inboxPage, /Verification 123456/);
  assert.doesNotMatch(inboxPage, /Other inbox subject/);
  assert.match(inboxPage, /type="date"/);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  assert.match(await dashboard(inboxLink + "?since=" + tomorrow), /No matching messages/);
  const messageLink = inboxLink + "/messages/" + message.id;
  assert.ok(inboxPage.includes(messageLink));
  assert.match(await dashboard(messageLink), /Verification codes/);
  assert.match(await dashboard("/messages/" + message.id), /Verification codes/);
  assert.doesNotMatch(await dashboard("/inboxes/" + encodeURIComponent(other) + "/messages/" + message.id), /Verification codes/);
  assert.match(await dashboard("/docs"), /API reference/);

  const mcp = await client.callTool({ name: "get_message", arguments: { id: message.id } });
  assert.equal(JSON.parse(mcp.content[0].text).id, message.id);
  await client.close();
  assert.equal((await request("/preview/" + message.id)).status, 401);
  const preview = await request("/preview/" + message.id, { headers: { Cookie: cookie } });
  assert.match(preview.headers.get("content-security-policy"), /default-src 'none'/);
  assert.doesNotMatch(await preview.text(), /<script|href=/);

  await stop();
  execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--config", config,
    "--persist-to", state, "--command", "UPDATE messages SET expires_at = 0"], { env });
  origin = await start("rotated-integration-test-key");
  assert.equal((await request("/api/messages", { headers: authorization })).status, 401);
  assert.match(await (await request("/", { headers: { Cookie: cookie } })).text(), /Admin password/);
  const rotated = { Authorization: "Bearer rotated-integration-test-key" };
  assert.deepEqual(await (await request("/api/messages", { headers: rotated })).json(), []);
  assert.ok((await request("/cdn-cgi/local/scheduled")).ok);
  await stop();
  const rows = JSON.parse(execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local",
    "--config", config, "--persist-to", state, "--command", "SELECT count(*) AS count FROM messages", "--json"], { env }));
  assert.equal(rows[0].results[0].count, 0);
  console.log("Local dashboard, REST, MCP, email and scheduled cleanup checks passed");
} finally {
  await stop();
  rmSync(state, { recursive: true, force: true });
}
