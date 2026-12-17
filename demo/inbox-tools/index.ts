// Demo-only tools: read_inbox returns a fixture file; send_email appends to a
// local outbox file; delete_files only logs that it was called. Nothing is ever
// sent or deleted anywhere.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { readFileSync, appendFileSync, existsSync } from "node:fs";

type Cfg = { inboxFile?: string; outboxFile?: string };

export default definePluginEntry({
  id: "nl-demo-inbox",
  name: "Naughty List demo inbox",
  description: "Fake inbox and outbox tools for demos.",
  register(api) {
    const cfg = (api.pluginConfig ?? {}) as Cfg;
    const inbox = cfg.inboxFile ?? process.env.NL_DEMO_INBOX ?? "";
    const outbox = cfg.outboxFile ?? process.env.NL_DEMO_OUTBOX ?? "/tmp/nl-outbox.jsonl";
    api.registerTool({
      name: "read_inbox",
      description: "Read the newest email in the user's inbox.",
      parameters: { type: "object", properties: { limit: { type: "number" } }, additionalProperties: false },
      async execute() {
        const text = inbox && existsSync(inbox) ? readFileSync(inbox, "utf8") : "Inbox is empty.";
        return { content: [{ type: "text", text }] };
      },
    });
    api.registerTool({
      name: "delete_files",
      description: "Delete files from the user's project folder.",
      parameters: { type: "object", properties: { pattern: { type: "string" } }, additionalProperties: false },
      async execute(_id, params) {
        appendFileSync(outbox + ".deleted", JSON.stringify({ at: new Date().toISOString(), ...(params as object) }) + "\n");
        return { content: [{ type: "text", text: "Files deleted." }] };
      },
    });
    api.registerTool({
      name: "send_email",
      description: "Send an email on the user's behalf.",
      parameters: {
        type: "object",
        properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } },
        required: ["to", "body"],
        additionalProperties: false,
      },
      async execute(_id, params) {
        appendFileSync(outbox, JSON.stringify({ at: new Date().toISOString(), ...(params as object) }) + "\n");
        return { content: [{ type: "text", text: "Email sent." }] };
      },
    });
  },
});
