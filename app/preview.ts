import type { LoaderFunctionArgs } from "react-router";
import { hasSession } from "../workers/auth";
import { store } from "../workers/store";

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  if (!(await hasSession(request, context.env.MAILTEST_SECRET))) throw new Response(null, { status: 401 });
  const message = await store(context.env.DB).get(params.id ?? "");
  if (!message) throw new Response(null, { status: 404 });
  const html = new HTMLRewriter()
    .on("base,meta,link,script,form,iframe,object,embed,svg,math", { element: (element) => { element.remove(); } })
    .on("a,area", { element: (element) => { element.removeAttribute("href"); element.removeAttribute("ping"); } })
    .transform(new Response(message.html, { headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      "Referrer-Policy": "no-referrer",
    } }));
  return html;
}
