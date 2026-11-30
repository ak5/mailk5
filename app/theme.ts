export type Theme = "system" | "light" | "dark";

export function readTheme(request: Request): Theme {
  const theme = request.headers.get("Cookie")?.match(/(?:^|;\s*)mailtest_theme=(light|dark)(?:;|$)/)?.[1];
  return theme === "light" || theme === "dark" ? theme : "system";
}
