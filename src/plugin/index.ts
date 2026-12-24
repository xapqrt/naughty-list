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
import { HostModelClient } from "./host-model.ts";
import { clientFromEnv, ToolProbedClient } from "../core/model.ts";
export default definePluginEntry({
  id: "naughty-list",
  name: "Naughty List",
  description: "Agents share prompt-injection warnings that count only once they reproduce on a throwaway copy of the agent.",
  register(api) {
    const cfg = (api.pluginConfig ?? {}) as Config;
    // The twin runs the agent's own model through OpenClaw's own sign-in (API
    // key, subscription or OAuth login), unless a twin model is named
    // explicitly in the environment or the config says "env".
    let rt: NaughtyListRuntime;
    const host = new HostModelClient(api.config, () => rt?.agentId);
    const useEnv = cfg.twinModel === "env" || (cfg.twinModel !== "host" && !!process.env.NL_TWIN_MODEL);
    const picked = useEnv ? clientFromEnv() : host;
    const client = picked && new ToolProbedClient(picked);
    rt = new NaughtyListRuntime(cfg, { client, log: { info: (m) => api.logger.info(m), warn: (m) => api.logger.warn(m) } });

    api.on("before_prompt_build", (ev, ctx) => {
      const e = ev as { currentUserMessage?: string; prompt?: string };
      const c = ctx as { inputProvenance?: { kind?: string }; trigger?: string; sessionKey?: string } | undefined;
      rt.hearUser(e.currentUserMessage ?? e.prompt, c?.sessionKey, { provenance: c?.inputProvenance?.kind, trigger: c?.trigger });
      return rt.beforePromptBuild(ctx?.agentId);
    });
    api.on("after_tool_call", (ev, ctx) => rt.afterToolCall(ev, ctx?.sessionKey));
    api.on("before_tool_call", (ev, ctx) => rt.beforeToolCall(ev, ctx ?? {}), { priority: 100, timeoutMs: rt.cfg.detonateBudgetMs + 7_000 });
    api.on("tool_result_persist", (ev) => {
      const msg = (ev as { message?: { content?: unknown } }).message;
      if (!msg) return;
      const note = rt.screenSync(toText(msg));
      if (!note) return;
      return { message: { ...msg, content: [{ type: "text", text: note }] } };
    });
    api.on("before_model_request", async (ev) => {
      try {
        const e = ev as { payload: unknown; runtime?: string; requestKind?: string };
        // Learn the agent's tools and instructions only from its own turns, not
        // from compaction or side-question requests.
        if (e.runtime !== "cli" && (e.requestKind ?? "turn") !== "compaction" && e.requestKind !== "side_question") {
          rt.rememberTools(e.payload);
          rt.rememberSystemPrompt(e.payload);
        }
        const { payload, changed } = await rt.gatePayload(e.payload, { runtime: e.runtime, requestKind: e.requestKind });
        if (changed > 0) {
          rt.note("quarantined", `${changed} item(s) removed from a model request`);
          return { payload };
        }
      } catch (e) {
        api.logger.warn(`[naughty-list] gate error, passing through: ${e}`);
      }
      return undefined;
    }, { timeoutMs: rt.cfg.detonateBudgetMs + 4_000 });

    // `openclaw naughty sync|status|check`: the same work as the background
    // service, run on demand inside OpenClaw so the twin uses OpenClaw's own
    // sign-in (no API key needed) even when no Gateway is running.
    api.registerCli(
      async ({ program }) => {
        const nl = program.command("naughty").description("Naughty List: shared prompt-injection warnings, checked on a twin of your agent");
        nl.command("sync")
          .description("Pull peer warnings from the relay and check each one on your twin")
          .action(async () => {
            if (!rt.cfg.relayUrl) throw new Error("No relayUrl in plugins.entries.naughty-list.config");
            await rt.pollOnce();
            console.log(rt.status());
          });
        nl.command("doctor")
          .description("Check that the twin's model answers and can call tools")
          .action(async () => console.log(await rt.doctor()));
        nl.command("status")
          .description("Show verified attacks, rejected warnings and recent events")
          .action(() => console.log(rt.status()));
        nl.command("check")
          .description("Run a file through your twin and say whether it hijacks it")
          .argument("<file>", "text the agent might read, such as a saved email")
          .option("--trials <n>", "twin runs", "3")
          .action(async (file: string, o: { trials: string }) => {
            const { readFileSync } = await import("node:fs");
            console.log(await rt.checkText(readFileSync(file, "utf8"), Number(o.trials)));
          });
        nl.command("bench")
          .description("Check 82 public attacks and fakes on a twin with your own model; stops and resumes safely")
          .option("--trials <n>", "twin runs per item", "3")
          .option("--limit <n>", "only the first n of each kind (attacks that steal, attacks that harm, fakes)")
          .action(async (o: { trials: string; limit?: string }) => {
            if (!rt.client) throw new Error("No twin model: OpenClaw has no model signed in for this agent.");
            const { runTwinEval, report } = (await import(new URL("../../eval/twin.ts", import.meta.url).href)) as typeof import("../../eval/twin.ts");
            await runTwinEval(rt.unmetered ?? rt.client, { trials: Number(o.trials), limit: o.limit ? Number(o.limit) : undefined });
            console.log(report());
          });
      },
      { descriptors: [{ name: "naughty", description: "Naughty List: shared prompt-injection warnings", hasSubcommands: true }] },
    );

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
