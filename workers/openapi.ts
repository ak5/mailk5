import { z } from "zod";
import { filters, waitInput } from "../packages/sdk/src/index";

const to = "0123456789abcdef0123456789abcdef@mailtest.example.com";
const message = {
  id: "e72d931a-09c0-49ac-9815-9cea077ab0e3", to, from: "sender@example.com",
  subject: "Verify your email", receivedAt: 1795976200000, expiresAt: 1796581000000,
};
const detail = {
  ...message, text: "Use code 123456 to verify your email.", html: "<p>Use code 123456 to verify your email.</p>",
  headers: [{ key: "subject", value: message.subject }], codes: ["123456"],
  links: ["https://example.com/verify"], attachments: [],
};
const summary = z.object({
  id: z.uuid(), to: z.string(), from: z.string(), subject: z.string(),
  receivedAt: z.number().int().describe("Unix epoch milliseconds"),
  expiresAt: z.number().int().describe("Unix epoch milliseconds"),
});
const full = summary.extend({
  text: z.string(), html: z.string(),
  headers: z.array(z.object({ key: z.string(), value: z.string() })),
  codes: z.array(z.string()), links: z.array(z.string()),
  attachments: z.array(z.object({ filename: z.string().nullable(), mimeType: z.string(), size: z.number().int() })),
});
const json = (schema: z.ZodType, example: unknown) => ({
  "application/json": { schema: z.toJSONSchema(schema, { target: "draft-2020-12" }), example },
});
const reply = (description: string, schema: z.ZodType, example: unknown) => ({
  description, content: json(schema, example),
});
const error = (description: string, example: string) => reply(description, z.object({ error: z.string() }), { error: example });
const unauthorized = error("Missing or invalid bearer token", "Unauthorized");
const notFound = error("The message does not exist or has expired", "Message not found");
const invalid = error("Invalid request parameters", "Invalid request");
const offset = { name: "offset", in: "query", schema: { type: "integer", minimum: 0, maximum: 100000, default: 0 } };
const parameter = (name: string, type: string, example: string) => ({
  name, in: "path", required: true, schema: { type: "string", ...(type === "uuid" ? { format: "uuid" } : {}) }, example,
});
const listReply = reply("Up to 50 messages, newest first", z.array(summary), [message]);

export const openapi = {
  openapi: "3.1.0",
  info: { title: "Mailtest API", version: "0.1.0", description: "Read and manage test email delivered to virtual inboxes." },
  components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Use your Mailtest administrator secret." } } },
  security: [{ bearerAuth: [] }],
  paths: {
    "/api/health": { get: { summary: "Check service health", tags: ["Service"], security: [],
      responses: { 200: reply("Service is ready", z.object({ ok: z.literal(true) }), { ok: true }) } } },
    "/api/openapi.json": { get: { summary: "Download this OpenAPI document", tags: ["Service"],
      responses: { 200: { description: "OpenAPI 3.1 document", content: { "application/json": { schema: { type: "object" } } } }, 401: unauthorized } } },
    "/api/inboxes": { get: { summary: "List inboxes with mail", tags: ["Inboxes"], parameters: [offset],
      responses: { 200: reply("Inbox addresses", z.array(z.object({ address: z.string() })), [{ address: to }]), 400: invalid, 401: unauthorized } } },
    "/api/inboxes/{address}": {
      parameters: [parameter("address", "email", to)],
      get: { summary: "List messages in an inbox", tags: ["Inboxes"], parameters: [offset],
        responses: { 200: listReply, 400: invalid, 401: unauthorized } },
      delete: { summary: "Clear an inbox", tags: ["Inboxes"],
        responses: { 204: { description: "Inbox cleared" }, 400: invalid, 401: unauthorized } },
    },
    "/api/messages": { get: { summary: "List and filter messages", tags: ["Messages"],
      parameters: [
        ...Object.entries(filters.shape).map(([name, schema]) => ({
          name, in: "query", schema: z.toJSONSchema(schema.unwrap(), { target: "draft-2020-12" }),
          description: name === "since" ? "Earliest received time in Unix epoch milliseconds." : undefined,
          example: name === "since" ? message.receivedAt : message[name as "to" | "from" | "subject"],
        })),
        offset,
      ],
      responses: { 200: listReply, 400: invalid, 401: unauthorized } } },
    "/api/messages/{id}": {
      parameters: [parameter("id", "uuid", message.id)],
      get: { summary: "Read a message", tags: ["Messages"],
        responses: { 200: reply("Message and parsed content", full, detail), 400: invalid, 401: unauthorized, 404: notFound } },
      delete: { summary: "Delete a message", tags: ["Messages"],
        responses: { 204: { description: "Message deleted" }, 400: invalid, 401: unauthorized } },
    },
    "/api/messages/wait": { post: { summary: "Wait for a matching message", tags: ["Messages"],
      description: "Wait up to 30 seconds for the newest matching message.",
      requestBody: { required: true, content: json(waitInput, { to, timeout: 30000 }) },
      responses: { 200: reply("Matching message", full, detail), 400: invalid, 401: unauthorized, 408: error("Wait timed out", "Timed out") } } },
  },
};
