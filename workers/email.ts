import PostalMime from "postal-mime";
import { store } from "./store";

const maxRawBytes = 512 * 1024;

export async function receive(message: ForwardableEmailMessage, env: Env) {
  const to = message.to.toLowerCase();
  const separator = to.lastIndexOf("@");
  if (separator < 1 || to.slice(separator + 1) !== env.MAILTEST_HOSTNAME.replace(/^www\./, "")) {
    message.setReject("Unknown recipient domain");
    return;
  }
  if (message.rawSize > maxRawBytes) {
    message.setReject("Message exceeds the size limit");
    return;
  }
  const email = await PostalMime.parse(message.raw, { maxNestingDepth: 20 });
  const text = email.text ?? "";
  const html = email.html ?? "";
  const links = new Set<string>();
  const rewriter = new HTMLRewriter().on("a[href]", {
    element(element) {
      const href = element.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) links.add(href);
    },
  });
  await rewriter.transform(new Response(html)).text();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) links.add(match[0]);
  const codes = [...new Set(`${email.subject ?? ""}\n${text || html.replace(/<[^>]*>/g, " ")}`.match(/\b\d{4,8}\b/g) ?? [])];
  const body = {
    text, html, headers: email.headers, codes, links: [...links],
    attachments: email.attachments.map((attachment) => ({
      filename: attachment.filename, mimeType: attachment.mimeType, size: typeof attachment.content === "string" ? new TextEncoder().encode(attachment.content).byteLength : attachment.content.byteLength,
    })),
  };
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 1_500_000) {
    message.setReject("Parsed message exceeds the size limit");
    return;
  }
  const receivedAt = Date.now();
  await store(env.DB).insert({
    id: crypto.randomUUID(), to, from: message.from.toLowerCase(),
    subject: email.subject ?? "", body, receivedAt, expiresAt: receivedAt + 7 * 86_400_000,
  });
}
