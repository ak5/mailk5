# Mailk5

Self-host an inbox for automated email tests on one Cloudflare Worker and one D1 database. View mail in the dashboard, retrieve it through REST, or connect a coding agent over MCP. The admin password and the REST and MCP bearer token are the same Worker secret and grant access to every inbox.

## Install

Clone the repository, open its directory, and install [mise](https://mise.jdx.dev/getting-started.html). Then run:

```sh
mise install
mise exec -- pnpm install
```

## Deploy in your Cloudflare account

You need a Cloudflare account and a domain active in that account, such as `example.com` for `www.example.com`.

1. Sign in and create a database:

   ```sh
   mise exec -- pnpm exec wrangler login
   mise exec -- pnpm exec wrangler d1 create mailtest
   ```

2. Create `mise.local.toml` at the repo root. Replace the example hostname and paste the `database_id` printed by Wrangler. Git ignores this file.

   ```toml
   [env]
   MAILTEST_HOSTNAME = "www.example.com"
   MAILTEST_D1_DATABASE_ID = "00000000-0000-0000-0000-000000000000"
   ```

   Use `www.example.com` to serve the site on `www`, redirect `example.com` to it, and receive mail at `@example.com`. Both hostnames must be in your Cloudflare zone.

   If you have multiple Cloudflare accounts, set `CLOUDFLARE_ACCOUNT_ID` here to select the intended account.

3. Generate a password with `openssl rand -hex 32` and save it in your password manager. Paste it at the Wrangler prompt:

   ```sh
   mise exec -- pnpm exec wrangler secret put MAILTEST_SECRET --name mailtest
   ```

   If Wrangler offers to create the Worker, accept. The same command rotates the secret and invalidates existing sessions and bearer credentials.

4. Build and deploy. The dry run is optional and makes no Cloudflare changes. The live command applies D1 migrations, publishes the Worker and checks its custom domain.

   ```sh
   mise exec -- pnpm run deploy --dry-run
   mise exec -- pnpm run deploy
   ```

5. In Cloudflare **Email Routing**, enable routing for your email domain, then set **Catch-all address** to **Send to a Worker** and select `mailtest`. [Cloudflare routing rules](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/)
6. Open your HTTPS hostname, and sign in with the generated password. Send a real email to `anything@example.com`, then check the dashboard for the message.

For subsequent releases, run `mise exec -- pnpm run deploy` again. The optional **Deploy hosted demo** GitHub workflow uses the same command. In the `Cloudflare Demo` environment, set `MAILTEST_HOSTNAME`, `MAILTEST_D1_DATABASE_ID` and `CLOUDFLARE_ACCOUNT_ID` as variables and `CLOUDFLARE_API_TOKEN` as a secret with Worker deployment and D1 write permissions. Dispatch from `main` with a full commit SHA that passed CI. The workflow defaults to a dry run.

## Local development

Cloudflare uses `mailtest` as the Worker and D1 resource name. Use those names in Wrangler and Email Routing so deployments target the existing resources.

Create an ignored `.dev.vars` file at the repo root with `MAILTEST_SECRET=local-only-password`, then run:

```sh
mise exec -- pnpm db:local
mise exec -- pnpm dev
```

Open the local URL printed by Vite and sign in with that password. Run `mise exec -- pnpm test` to simulate inbound mail on an isolated local Worker and D1 database.

## Use from scripts and agents

Open **API docs** at `/docs` in the dashboard for endpoint schemas and examples. Download the OpenAPI document from `/api/openapi.json` with the same REST bearer token.

Set `MAILTEST_URL` to your HTTPS base URL (for example, `https://www.example.com`) and supply `MAILTEST_SECRET` through your automation environment. Inboxes appear when the first message arrives. Replace the example recipient below with the address your test sent mail to.

```sh
curl --fail-with-body "$MAILTEST_URL/api/messages/wait" \
  -H "Authorization: Bearer $MAILTEST_SECRET" \
  -H 'Content-Type: application/json' \
  --data-binary '{"to":"anything@example.com","timeout":30000}'
```

Build an installable SDK tarball with `pnpm --filter @ak5/mailk5 pack` and install it in the project under test. Import `Mailk5` from `@ak5/mailk5` and construct it with `{ baseUrl, apiKey }`. Use `generateAddress()` and `waitForEmail({ to, timeout }, signal)`.

### Connect an agent with OAuth

The Worker needs its own OAuth signing secret. Generate a different random value with `openssl rand -hex 32` and paste it at the Wrangler prompt, then deploy to apply the OAuth migration:

```sh
mise exec -- pnpm exec wrangler secret put MAILTEST_OAUTH_SECRET --name mailtest
mise exec -- pnpm run deploy
```

Add Mailk5 by URL. Replace the example hostname with yours:

```sh
codex mcp add mailk5 --url https://www.example.com/mcp
codex mcp login mailk5
```

```sh
claude mcp add --transport http mailk5 https://www.example.com/mcp
claude mcp login mailk5
```

If you’re already signed in to the dashboard in that browser, Mailk5 takes you straight to approval. Otherwise, enter the dashboard password and approve the connection. The client stores and refreshes OAuth tokens. If you previously configured Mailk5 with a bearer header or token environment variable, remove that configuration before adding it by URL. **Connected agents** in the dashboard lets you disconnect an approved OAuth client.

Existing headless MCP clients can still send `Authorization: Bearer <MAILTEST_SECRET>`. REST and the SDK use this same bearer credential. Both MCP methods grant access to every inbox, including delete operations.

[Product specification](docs/spec.md)
