import { z } from "zod";

export const filters = z.object({
  to: z.string().max(254).optional(),
  from: z.string().max(254).optional(),
  subject: z.string().max(1024).optional(),
  since: z.coerce.number().int().nonnegative().optional(),
});
export const waitInput = filters.extend({
  to: z.string().min(1).max(254),
  timeout: z.number().int().min(0).max(30_000).default(30_000),
});

export function generateAddress(hostname: string) {
  return `${crypto.randomUUID().replaceAll("-", "")}@${hostname.replace(/^www\./, "")}`;
}

export interface Message {
  id: string;
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  headers: { key: string; value: string }[];
  codes: string[];
  links: string[];
  attachments: { filename: string | null; mimeType: string; size: number }[];
  receivedAt: number;
  expiresAt: number;
}

export class Mailtest {
  constructor(private readonly options: { apiKey: string; baseUrl: string }) {}

  generateAddress() {
    return generateAddress(new URL(this.options.baseUrl).hostname);
  }

  async waitForEmail(input: z.input<typeof waitInput>, signal?: AbortSignal): Promise<Message> {
    const response = await fetch(new URL("/api/messages/wait", this.options.baseUrl), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(waitInput.parse(input)),
      signal,
    });
    if (!response.ok) throw new Error(`Mailtest wait failed (HTTP ${response.status})`);
    return response.json() as Promise<Message>;
  }
}
