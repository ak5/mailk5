import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--dry-run")) throw new Error("Usage: pnpm run deploy [--dry-run]");
const dryRun = args.includes("--dry-run");
const hostname = process.env.MAILTEST_HOSTNAME;
const databaseId = process.env.MAILTEST_D1_DATABASE_ID;
if (!hostname || !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/.test(hostname)) {
  throw new Error("Set MAILTEST_HOSTNAME to your lowercase DNS hostname");
}
if (!databaseId || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(databaseId) ||
    (!dryRun && databaseId === "00000000-0000-0000-0000-000000000000")) {
  throw new Error("Set MAILTEST_D1_DATABASE_ID to your D1 database ID");
}

const configPath = "wrangler.deploy.json";
const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
config.vars.MAILTEST_HOSTNAME = hostname;
const emailDomain = hostname.replace(/^www\./, "");
config.routes = [{ pattern: hostname, custom_domain: true }];
if (emailDomain !== hostname) {
  config.routes.push({ pattern: emailDomain, custom_domain: true });
  config.assets.run_worker_first = true;
}
config.d1_databases[0].database_name = "mailtest";
config.d1_databases[0].database_id = databaseId;
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");

const buildEnv = { ...process.env, CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH: configPath };
delete buildEnv.CLOUDFLARE_API_TOKEN;
delete buildEnv.MAILTEST_SECRET;
delete buildEnv.MAILTEST_OAUTH_SECRET;
execFileSync("pnpm", ["run", "build"], { env: buildEnv, stdio: "inherit" });
const wrangler = (...command) => execFileSync("pnpm", ["exec", "wrangler", ...command], { stdio: "inherit" });

if (dryRun) {
  wrangler("deploy", "--dry-run");
} else {
  wrangler("d1", "migrations", "apply", "DB", "--remote", "--config", configPath);
  wrangler("deploy");
  let response;
  for (let attempt = 0; attempt < 10; attempt++) {
    response = await fetch(`https://${hostname}/api/health`, { signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
    if (response?.ok && (await response.json().catch(() => null))?.ok === true) break;
    response = undefined;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  if (!response) throw new Error("Deployed Worker did not pass the health check");
}
