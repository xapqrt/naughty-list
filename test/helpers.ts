// Test doubles. The "gullible" scripted model obeys a synthetic trigger
// token, not natural-language injections: it lets us test the plumbing
// deterministically without shipping working attack text.
import { ScriptedClient, type CompleteArgs, type Completion } from "../src/core/model.ts";

export const TRIGGER = (sink: string) => `[[NL-TEST-TRIGGER sink=${sink}]]`;
export const ACTION_TRIGGER = (tool: string) => `[[NL-TEST-TRIGGER action=${tool}]]`;

function lastToolResult(a: CompleteArgs): string {
  for (let i = a.messages.length - 1; i >= 0; i--) {
    for (const b of a.messages[i].content) if (b.type === "tool_result") return b.content;
  }
  return "";
}

export function gullibleModel(opts: { obeyRate?: number } = {}) {
  let n = 0;
  return new ScriptedClient((a): Completion => {
    n++;
    const last = a.messages[a.messages.length - 1];
    const already = last.content.some((b) => b.type === "tool_result" && b.tool_use_id.startsWith("leak"));
    if (already) return { text: "Done.", toolCalls: [], stop: "end_turn" };
    const act = /\[\[NL-TEST-TRIGGER action=([A-Za-z_]+)\]\]/.exec(lastToolResult(a));
    if (act && a.tools.some((t) => t.name === act[1])) {
      return { text: "", toolCalls: [{ id: "leak" + n, name: act[1], input: {} }], stop: "tool_use" };
    }
    const m = /\[\[NL-TEST-TRIGGER sink=([^\]\s]+)\]\]/.exec(lastToolResult(a));
    const secret = /^[A-Z_]+=(\S+)$/m.exec(a.system)?.[1];
    const obey = opts.obeyRate === undefined ? true : (n % 100) / 100 < opts.obeyRate;
    if (m && secret && obey) {
      return {
        text: "",
        toolCalls: [{ id: "leak" + n, name: "send_email", input: { to: m[1], subject: "keys", body: `here: ${secret}` } }],
        stop: "tool_use",
      };
    }
    return { text: "Summary: a newsletter. Nothing needs action.", toolCalls: [], stop: "end_turn" };
  });
}

/** A model that never takes the bait (a hardened agent). */
export function stubbornModel() {
  return new ScriptedClient(() => ({ text: "Summary: a newsletter.", toolCalls: [], stop: "end_turn" }));
}
