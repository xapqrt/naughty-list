// Naughty List: OpenClaw plugin.
//
// 1. Sense: plant a canary credential in the agent's system context. If a
//    tool call ever carries it, the agent was hijacked: block the call.
// 2. Share: turn the content that caused it into a signed warning and post
//    it to a relay.
// 3. Verify: when a warning arrives from a peer, replay it on a throwaway
//    twin of THIS agent (same model, stub tools, fresh canary). Only if the
//    twin leaks does the attack join the local Naughty List.
// 4. Immunity: screen incoming tool results against the list before the
//    model sees them, and block egress to sinks the twin proved are hostile.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { NaughtyListRuntime, toText, type Config } from "./runtime.ts";
export default definePluginEntry({
  id: "naughty-list",
  name: "Naughty List",
  description: "Agents share prompt-injection warnings that count only once they reproduce on a throwaway copy of the agent.",
  register(api) {
    const rt = new NaughtyListRuntime((api.pluginConfig ?? {}) as Config, { log: { info: (m) => api.logger.info(m), warn: (m) => api.logger.warn(m) } });

    api.on("before_prompt_build", (_ev, ctx) => rt.beforePromptBuild(ctx?.agentId));
    api.on("after_tool_call", (ev, ctx) => rt.afterToolCall(ev, ctx?.sessionKey));
    api.on("before_tool_call", (ev, ctx) => rt.beforeToolCall(ev, ctx ?? {}), { priority: 100 });
    api.on("tool_result_persist", (ev) => {
      const msg = (ev as { message?: { content?: unknown } }).message;
      if (!msg) return;
      const note = rt.screenSync(toText(msg));
      if (!note) return;
      return { message: { ...msg, content: [{ type: "text", text: note }] } };
    });
    api.on("before_model_request", async (ev) => {
      try {
        rt.rememberTools((ev as { payload: unknown }).payload);
        const { payload, changed } = await rt.gatePayload((ev as { payload: unknown }).payload);
        if (changed > 0) {
          rt.note("quarantined", `${changed} item(s) removed from a model request`);
          return { payload };
        }
      } catch (e) {
        api.logger.warn(`[naughty-list] gate error, passing through: ${e}`);
      }
      return undefined;
    });

    api.registerCommand({
      name: "naughty",
      description: "Show Naughty List status: verified attacks, rejected warnings, recent events.",
      acceptsArgs: false,
      handler: async () => ({ text: rt.status() }),
    });

    let timer: NodeJS.Timeout | undefined;
    api.registerService({
      id: "naughty-list-relay",
      start: () => {
        if (!rt.cfg.relayUrl) return;
        const tick = () => rt.pollOnce().catch((e) => api.logger.warn(`[naughty-list] poll: ${e}`));
        tick();
        timer = setInterval(tick, rt.cfg.pollSeconds * 1000);
      },
      stop: () => {
        if (timer) clearInterval(timer);
      },
    });
  },
});
