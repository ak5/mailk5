# Mailtest — Personal Email Testing Infrastructure

## 1. Objective

Build a lightweight, self-hostable Mailosaur alternative for automated email testing across personal software projects.

The service must run entirely on Cloudflare, require minimal maintenance and operate within existing infrastructure allowances.

Primary consumers:

- Developers
- Automated end-to-end tests
- CI/CD pipelines
- Autonomous coding agents

## 2. Infrastructure

- **Web:** `www.mailk5.cc` with a redirect from `mailk5.cc`
- **Mail domain:** `mailk5.cc`
- **Deployment:** Single Cloudflare Worker
- **Database:** Single Cloudflare D1 database
- **Email reception:** Cloudflare Email Routing
- **Hosting:** Cloudflare Workers Static Assets

No external servers, containers or SMTP infrastructure.

## 3. Technology Stack

| Component | Technology |
|---|---|
| Language | TypeScript |
| Frontend | React Router v7, framework mode |
| Backend | Hono |
| Build tooling | Vite |
| Database | Cloudflare D1 |
| ORM | Drizzle |
| Email parsing | PostalMime |
| Validation | Zod |
| Email reception | Cloudflare Email Routing |
| Cleanup | Cloudflare Cron Triggers |
| Agent integration | MCP |
| Package manager | pnpm |

React Router and Hono must coexist within the same Worker deployment.

## 4. Email Addressing

Set the Cloudflare Email Routing catch-all rule on `mailk5.cc` to send mail to the Worker. Any local part can be used, such as `signup@mailk5.cc` or `14f837be@mailk5.cc`.

Every test can generate its own unique email address without communicating with the backend.

Inboxes are virtual and identified by the full recipient address. They do not require registration or provisioning.

No additional DNS records or email routing rules are required to use new inboxes.

## 5. Core Features

### Email reception

- Receive real emails through Cloudflare Email Routing.
- Parse MIME messages using PostalMime.
- Extract sender, recipient, subject and headers.
- Extract HTML and plain-text bodies.
- Extract verification codes and OTPs.
- Extract hyperlinks and magic links.
- Store received messages in D1.
- Reject oversized messages.

### Inbox management

- Unlimited virtual inboxes, subject to infrastructure quotas.
- List and inspect received messages.
- Filter by recipient, sender, subject and timestamp.
- Delete individual messages.
- Clear individual inboxes.
- Automatically expire old messages.

### Dashboard

A fast, responsive React Router application featuring:

- Inbox browser.
- Message list.
- Email inspector.
- HTML and plain-text previews.
- Headers inspector.
- Highlighted verification codes.
- Extracted hyperlinks.
- API documentation.

HTML emails must be rendered in a sandboxed environment with external resources blocked by default.

## 6. REST API

Implement using Hono.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/messages | List and search messages |
| GET | /api/messages/:id | Retrieve a message |
| DELETE | /api/messages/:id | Delete a message |
| POST | /api/messages/wait | Wait for a matching message |
| GET | /api/inboxes | List active inboxes |
| GET | /api/inboxes/:address | Retrieve inbox messages |
| DELETE | /api/inboxes/:address | Clear an inbox |
| GET | /api/health | Health check |
| GET | /api/openapi.json | OpenAPI document |

Use the Worker secret as a full-access bearer token and provide typed request and response contracts.

The wait endpoint should support bounded waiting, timeouts, matching criteria and cancellation.

## 7. SDK

Provide a lightweight TypeScript SDK.

Example usage:

```ts
const mail = new Mailtest({
  baseUrl: process.env.MAILTEST_URL,
  apiKey: process.env.MAILTEST_SECRET,
});

const address = mail.generateAddress();

await registerUser(address);

const message = await mail.waitForEmail({
  to: address,
  timeout: 30000,
});

await verifyUser(message.codes[0]);
```

Address generation must be synchronous and require no API call.

## 8. MCP Server

Expose a stateless Streamable HTTP MCP server at `/mcp` using browser OAuth or the shared bearer secret. OAuth grants full MCP access and can be disconnected from the dashboard. OAuth grants are scoped to MCP, while REST continues to use the shared Worker secret.

Tools:

- `generate_email_address`
- `list_inboxes`
- `list_messages`
- `get_message`
- `wait_for_email`
- `extract_verification_code`
- `extract_links`
- `delete_message`
- `clear_inbox`

An autonomous coding agent must be able to complete email verification flows without human intervention.

## 9. Storage

Use D1 as the sole persistence layer for the MVP.

Tables:

- messages

Message records contain:

- Message ID
- Recipient
- Sender
- Subject
- Plain-text body
- HTML body
- Headers
- Extracted codes
- Extracted links
- Attachment metadata
- Received timestamp
- Expiration timestamp

Index recipient addresses and timestamps.

Use primary-consistent database reads for email retrieval.

Default retention: seven days.

A scheduled Worker handler periodically deletes expired messages.

Binary attachment storage and raw EML preservation are deferred.

## 10. Worker Architecture

A single Worker exposes three event handlers:

- `fetch()` — React Router, Hono API and MCP server.
- `email()` — incoming email parsing and persistence.
- `scheduled()` — expiration and database cleanup.

React Router handles dashboard requests. Hono handles API and MCP requests.

Both share database bindings, authentication and business logic.

## 11. Security

- Private deployment.
- Authenticated dashboard.
- One Worker secret for dashboard sign-in and REST and MCP bearer authentication.
- No anonymous inbox access.
- No outbound email.
- No email forwarding.
- Input validation.
- Message size limits.
- Bounded polling and request rate limits.
- Sandboxed HTML rendering.
- External tracking resources blocked.
- No automatic execution or opening of attachments.
- Sensitive message contents excluded from application logs.

Dashboard sessions expire and are invalidated by Worker-secret rotation.

## 12. Local Development

Support two independent workflows:

1. Local application sends real emails through its configured email provider to Mailtest.
2. Local Mailtest development uses simulated email events and local D1.

The application under test does not need to be publicly accessible.

## 13. Explicitly Out of Scope

- Outbound email delivery
- IMAP and POP3
- Dedicated SMTP capture server
- External VPS infrastructure
- Wildcard email subdomains
- Multi-tenant billing
- Public registration
- R2
- KV
- Durable Objects
- Cloudflare Queues
- AI-based email parsing

These components should only be introduced when concrete requirements justify them.

## 14. Deployment

A single repository and Worker deployment.

Initial setup requires:

- Cloudflare Email Routing configuration.
- Subaddressing configuration.
- D1 database provisioning.
- Database migrations.
- Worker custom domain.
- Authentication secrets.

Subsequent application deployments use Wrangler and require no per-inbox infrastructure changes. The repository uses one long-lived branch, main. Keep target settings in an ignored mise.local.toml or in the hosted workflow environment.

## 15. Acceptance Criteria

- A single Worker provides the entire application.
- New email addresses can be generated without backend requests.
- Real verification emails are received and immediately retrievable after persistence.
- Automated tests can retrieve OTPs and magic links.
- Local applications can use the hosted service.
- Coding agents can operate the service through MCP.
- Expired messages are automatically deleted.
- No additional infrastructure costs at normal personal usage levels, within Cloudflare allowances.

## 16. Design Principles

- Cloudflare-native.
- API-first.
- Agent-native.
- Minimal infrastructure.
- Modular monolith.
- One database.
- One deployment.
- No premature optimization.
- No unnecessary abstractions.
