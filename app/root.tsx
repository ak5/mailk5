import { createContext, useContext, useEffect, useState } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useRouteLoaderData, type LoaderFunctionArgs } from "react-router";
import { readTheme, type Theme } from "./theme";
import "./style.css";

export function loader({ request }: LoaderFunctionArgs) {
  return { theme: readTheme(request) };
}

const ThemeContext = createContext<{ theme: Theme; ready: boolean; select: (theme: Theme) => void }>({
  theme: "system",
  ready: false,
  select: () => {},
});

const themeIcons = {
  light: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>,
  system: <><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/></>,
  dark: <path d="M20.9 13.4A9 9 0 0 1 10.6 3.1a9 9 0 1 0 10.3 10.3Z"/>,
};

export function ThemeSwitcher() {
  const { theme, ready, select } = useContext(ThemeContext);
  return <div className="theme-switcher" role="group" aria-label="Theme">
    {(["light", "system", "dark"] as const).map((value) => <button key={value} type="button"
      disabled={!ready} aria-label={`Use ${value} theme`} aria-pressed={theme === value}
      title={value[0].toUpperCase() + value.slice(1)} onClick={() => select(value)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{themeIcons[value]}</svg>
    </button>)}
  </div>;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const initialTheme = useRouteLoaderData<typeof loader>("root")?.theme ?? "system";
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [systemDark, setSystemDark] = useState<boolean | null>(null);

  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  function select(next: Theme) {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `mailtest_theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    setTheme(next);
  }

  const dark = theme === "dark" || (theme === "system" && systemDark === true);
  return <html lang="en" data-theme={theme} className={dark ? "dark-mode" : undefined}>
    <head><meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
      <title>Mailtest</title><Meta/><Links/>
    </head>
    <body><ThemeContext.Provider value={{ theme, ready: systemDark !== null, select }}>{children}</ThemeContext.Provider><ScrollRestoration/><Scripts/></body>
  </html>;
}

export default function App() {
  return <Outlet/>;
}
