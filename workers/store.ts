import { and, desc, eq, getTableColumns, gt, gte, sql, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { z } from "zod";
import type { filters, Message, waitInput } from "../packages/sdk/src/index";

export const messages = sqliteTable("messages", {
  id: text().primaryKey(),
  to: text("recipient").notNull(),
  from: text("sender").notNull(),
  subject: text().notNull(),
  body: text({ mode: "json" }).$type<Pick<Message, "text" | "html" | "headers" | "codes" | "links" | "attachments">>().notNull(),
  receivedAt: integer("received_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export function store(database: D1Database) {
  const db = drizzle(database);
  function matches(input: z.output<typeof filters>) {
    return and(
      gt(messages.expiresAt, Date.now()),
      input.to === undefined ? undefined : eq(messages.to, input.to.toLowerCase()),
      input.from === undefined ? undefined : eq(messages.from, input.from.toLowerCase()),
      input.subject === undefined ? undefined : sql`instr(${messages.subject}, ${input.subject}) > 0`,
      input.since === undefined ? undefined : gte(messages.receivedAt, input.since),
    );
  }
  const { body, ...summary } = getTableColumns(messages);
  return {
    list: (input: z.output<typeof filters> = {}, offset = 0) => db.select(summary).from(messages)
      .where(matches(input))
      .orderBy(desc(messages.receivedAt), desc(messages.id)).limit(50).offset(offset),
    inboxes: (offset = 0) => db.selectDistinct({ address: messages.to })
      .from(messages).where(matches({}))
      .orderBy(messages.to).limit(50).offset(offset),
    async get(id: string) {
      const row = await db.select().from(messages).where(and(matches({}), eq(messages.id, id))).get();
      return row && unpack(row);
    },
    async wait(input: z.output<typeof waitInput>, signal: AbortSignal) {
      const deadline = Date.now() + input.timeout;
      while (!signal.aborted) {
        const row = await db.select().from(messages).where(matches(input))
          .orderBy(desc(messages.receivedAt), desc(messages.id)).limit(1).get();
        if (row && !signal.aborted) return unpack(row);
        const remaining = deadline - Date.now();
        if (remaining <= 0 || signal.aborted) return;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, Math.min(1_000, remaining));
          function done() {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          }
          signal.addEventListener("abort", done, { once: true });
        });
      }
    },
    insert: (message: typeof messages.$inferInsert) => db.insert(messages).values(message),
    deleteMessage: (id: string) => db.delete(messages).where(eq(messages.id, id)),
    clearInbox: (address: string) => db.delete(messages).where(eq(messages.to, address.toLowerCase())),
    expire: () => db.delete(messages).where(lte(messages.expiresAt, Date.now())),
  };
}

function unpack({ body, ...fields }: typeof messages.$inferSelect): Message {
  return { ...fields, ...body };
}
