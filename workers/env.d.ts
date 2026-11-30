interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  MAILTEST_HOSTNAME: string;
  MAILTEST_SECRET?: string;
  MAILTEST_OAUTH_SECRET?: string;
  LOGIN_LIMIT: RateLimit;
  REQUEST_LIMIT: RateLimit;
}
