import { lazy, Suspense, useEffect, useState } from "react";
import { data, Form, Link, redirect, useActionData, useLoaderData, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { filters } from "../packages/sdk/src/index";
import { hasSession, ip, logoutCookie, sameOrigin, sessionCookie, verifySecret } from "../workers/auth";
import { connectedAgents, disconnectAgent } from "../workers/oauth";
import { store } from "../workers/store";

import { ThemeSwitcher } from "./root";

const ApiReference = lazy(() => import("./api-reference"));

function ApiDocs() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <section aria-label="API reference">
    {mounted ? <Suspense fallback={<p>Loading API reference…</p>}><ApiReference/></Suspense> : <h1>API reference</h1>}
  </section>;
}

const destinations = [
  { id: "inboxes", label: "Inboxes" },
  { id: "messages", label: "Messages" },
  { id: "agents", label: "Connected agents" },
  { id: "docs", label: "API docs" },
] as const;

export async function loader({ request, context, params: routeParams }: LoaderFunctionArgs) {
  const env = context.env;
  if (!(await hasSession(request, env.MAILTEST_SECRET))) return null;
  const url = new URL(request.url);
  if (url.pathname === "/") return redirect("/inboxes");
  const params = url.searchParams;
  const view = url.pathname.split("/")[1];
  const inbox = routeParams.address;
  const listPath = inbox ? `/inboxes/${encodeURIComponent(inbox)}` : `/${view}`;
  const since = params.get("since") ?? "";
  const sinceTimestamp = /^\d{4}-\d{2}-\d{2}$/.test(since) ? Date.parse(since + "T00:00:00Z") : NaN;
  const input = filters.safeParse(Object.fromEntries([...params].filter(([key, value]) => key !== "since" && value !== "")));
  const to = filters.shape.to.safeParse(inbox ?? params.get("to") ?? undefined).data || "";
  if (inbox && !to) throw new Response("Inbox not found", { status: 404 });
  const showMessages = view === "messages" || !!inbox;
  const criteria = { ...input.data, to: to || undefined, since: Number.isFinite(sinceTimestamp) ? sinceTimestamp : undefined };
  const db = store(env.DB);
  const offset = Math.min(100_000, Math.max(0, Number.parseInt(params.get("offset") ?? "0", 10) || 0));
  const [inboxes, messages, selectedMessage, agents] = await Promise.all([
    view === "inboxes" && !showMessages ? db.inboxes(offset) : [],
    (view === "messages" || view === "inboxes") && showMessages ? db.list(criteria, offset) : [],
    routeParams.id ? db.get(routeParams.id) : undefined,
    env.MAILTEST_OAUTH_SECRET ? connectedAgents(env.DB) : undefined,
  ]);
  const message = !to || selectedMessage?.to === to.toLowerCase() ? selectedMessage : undefined;
  const messageQuery = params.size ? `?${params}` : "";
  return { view, inbox, listPath, inboxes, messages, message, showMessages, messageQuery,
    agents: agents?.results, filters: criteria, since, to, offset,
    next: "?" + new URLSearchParams([...params].filter(([key]) => key !== "offset").concat([["offset", String(offset + 50)]])),
    previous: "?" + new URLSearchParams([...params].filter(([key]) => key !== "offset").concat([["offset", String(Math.max(0, offset - 50))]])),
  };
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  if (!sameOrigin(request)) return data({ error: "Forbidden origin" }, { status: 403 });
  const env = context.env;
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "login") {
    if (!(await env.LOGIN_LIMIT.limit({ key: ip(request) })).success) return data({ error: "Try again in a minute." }, { status: 429 });
    const secret = env.MAILTEST_SECRET;
    if (!secret || !(await verifySecret(String(form.get("password") ?? ""), secret))) {
      return data({ error: "Invalid password." }, { status: 401 });
    }
    const path = new URL(request.url).pathname;
    return redirect(path === "/" ? "/inboxes" : path, { headers: { "Set-Cookie": await sessionCookie(request, secret) } });
  }
  if (!(await hasSession(request, env.MAILTEST_SECRET))) return data({ error: "Sign in first." }, { status: 401 });
  if (intent === "logout") return redirect("/", { headers: { "Set-Cookie": logoutCookie(request) } });
  const db = store(env.DB);
  const value = String(form.get("value") ?? "");
  if (intent === "disconnect-agent" && value && env.MAILTEST_OAUTH_SECRET) await disconnectAgent(env.DB, value);
  else if (intent === "delete-message" && value) await db.deleteMessage(value);
  else if (intent === "clear" && value) await db.clearInbox(value);
  else return data({ error: "Invalid action." }, { status: 400 });
  if (intent === "disconnect-agent") return redirect("/agents");
  if (intent === "clear") return redirect("/inboxes");
  return redirect(params.address ? `/inboxes/${encodeURIComponent(params.address)}` : "/messages");
}

function Mutation({ intent, value, children }: { intent: string; value: string; children: React.ReactNode }) {
  return <Form reloadDocument method="post"><input type="hidden" name="value" value={value}/><button className={intent === "logout" ? undefined : "danger"} name="intent" value={intent}>{children}</button></Form>;
}

export default function Dashboard() {
  const model = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  if (!model) return <main className="login"><h1>Mailtest</h1><Form reloadDocument method="post">
    <label>Admin password<input type="password" name="password" autoComplete="current-password" required/></label>
    <button className="primary" name="intent" value="login">Sign in</button>
    {result && <p role="alert">{result.error}</p>}
  </Form><ThemeSwitcher/></main>;
  const { message } = model;
  return <div className="admin-shell">
    <aside className="admin-sidebar">
      <Link className="admin-brand" reloadDocument to="/inboxes">Mailtest</Link>
      <nav aria-label="Administration">
        {destinations.filter(({ id }) => id !== "agents" || model.agents).map(({ id, label }) =>
          <Link key={id} reloadDocument to={`/${id}`}
            aria-current={model.view === id ? "page" : undefined}>{label}</Link>)}
      </nav>
      <footer className="sidebar-controls"><ThemeSwitcher/><Mutation intent="logout" value="">Sign out</Mutation></footer>
    </aside>
    <main className={model.view === "docs" ? "admin-content admin-content-api" : "admin-content"}>
      {result && <p role="alert">{result.error}</p>}
      {(model.view === "inboxes" || model.view === "messages") && <section>
        {model.showMessages ? <>
          {model.inbox && <p><Link reloadDocument to="/inboxes">Back to inboxes</Link></p>}
          <h1>{model.inbox || "Messages"}</h1>
        </> : <>
          <h1>Inboxes</h1>
          {model.inboxes.length ? <ul className="admin-list">{model.inboxes.map(({ address }) => <li key={address}>
            <Link reloadDocument to={`/inboxes/${encodeURIComponent(address)}`}>{address}</Link>
          </li>)}</ul> : <p>No inboxes have received mail yet.</p>}
        </>}
        {model.showMessages && <>
        <Form reloadDocument method="get" action={model.listPath} className="filters" aria-label="Message filters">
          {!model.inbox && <label>Recipient<input name="to" defaultValue={model.to}/></label>}
          <label>Sender<input name="from" defaultValue={model.filters.from}/></label>
          <label className="filter-subject">Subject<input name="subject" defaultValue={model.filters.subject}/></label>
          <label className="filter-date">Since (UTC)<input name="since" type="date" defaultValue={model.since}/></label>
          <button className="primary">Filter</button>
        </Form>
        {model.to && <div className="inbox-action"><Mutation intent="clear" value={model.to}>Clear inbox</Mutation></div>}
        {!model.messages.length && <p>No matching messages.</p>}
        <ul className="messages">{model.messages.map((item) => <li key={item.id} aria-current={message?.id === item.id ? "true" : undefined}><Link reloadDocument to={`${model.inbox ? model.listPath + "/messages" : "/messages"}/${item.id}${model.messageQuery}`}>{item.subject || "(No subject)"}</Link><small>{item.from} → {item.to}</small><time dateTime={new Date(item.receivedAt).toISOString()}>{new Date(item.receivedAt).toISOString()}</time></li>)}</ul>
        {message && <article className="message-detail">
          <h2>{message.subject || "(No subject)"}</h2>
          <p>{message.from} → {message.to}</p>
          <Mutation intent="delete-message" value={message.id}>Delete message</Mutation>
          {message.codes.length > 0 && <p>Verification codes {message.codes.map((code) => <mark key={code}>{code}</mark>)}</p>}
          <ul>{message.links.map((link) => <li key={link}><a href={link} target="_blank" rel="noreferrer noopener">{link}</a></li>)}</ul>
          {message.html && <iframe title="HTML preview" src={`/preview/${message.id}`} sandbox=""/>}
          <details open><summary>Plain text</summary><pre>{message.text}</pre></details>
          <details><summary>Headers</summary><pre>{message.headers.map(({ key, value }) => `${key}: ${value}`).join("\n")}</pre></details>
          {!!message.attachments.length && <details><summary>Attachments</summary><ul>{message.attachments.map((file, index) => <li key={index}>{file.filename ?? "Unnamed"} ({file.mimeType}, {file.size} bytes)</li>)}</ul></details>}
        </article>}
        </>}
        {model.offset > 0 && <Link reloadDocument to={model.previous}>Previous page</Link>}{" "}
        {(model.messages.length === 50 || model.inboxes.length === 50) && <Link reloadDocument to={model.next}>Next page</Link>}
      </section>}
      {model.view === "agents" && model.agents && <section>
        <h1>Connected agents</h1>
        {model.agents.length ? <ul className="admin-list">{model.agents.map((agent) => <li key={agent.clientId}>
          {agent.name || "Unnamed agent"}<Mutation intent="disconnect-agent" value={agent.clientId}>Disconnect</Mutation>
        </li>)}</ul> : <p>No agents connected through OAuth.</p>}
      </section>}
      {model.view === "docs" && <ApiDocs/>}
    </main>
  </div>;
}
