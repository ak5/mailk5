import { renderToReadableStream } from "react-dom/server.edge";
import { ServerRouter, type EntryContext } from "react-router";

export default async function handle(request: Request, status: number, headers: Headers, context: EntryContext) {
  const body = await renderToReadableStream(<ServerRouter context={context} url={request.url}/>, { signal: request.signal });
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(body, { status, headers });
}
