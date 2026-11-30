import { mcp } from "@better-auth/mcp";
import type { BetterAuthOptions } from "better-auth";
import { jwt } from "better-auth/plugins";

export const owner = "owner@mailtest.invalid";
export const scope = "mailtest:full";

export function oauthOptions(origin: string, secret: string, database: BetterAuthOptions["database"], verify: (password: string) => Promise<boolean>) {
  return {
    baseURL: origin,
    basePath: "/oauth",
    secret,
    database,
    logger: { disabled: true },
    disabledPaths: ["/token"],
    session: { expiresIn: 600, disableSessionRefresh: true },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      password: { verify: ({ password }: { password: string }) => verify(password) },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: origin + "/mcp",
        loginPage: "/connect/login",
        consentPage: "/connect/approve",
        scopes: [scope, "offline_access"],
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 600,
        refreshTokenExpiresIn: 30 * 86400,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        refreshTokenReuseInterval: 0,
      }),
    ],
  } satisfies BetterAuthOptions;
}
