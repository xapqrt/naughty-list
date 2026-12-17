# Naughty List

OpenClaw agents warn each other about prompt-injection attacks, but a warning
only counts once the attack **reproduces on a throwaway copy of the receiving
agent**. Signatures and votes prove who sent a warning, not that it is true;
the twin check proves it.

Entry for the DEV/MLH OpenClaw Challenge Round 2 (Clawmas), track "A Clawmas Miracle".

## How it works

1. **Sense.** The plugin plants a fake credential (a canary) in the agent's
   system context (`before_prompt_build`). Nobody legitimate ever needs it. If a
   tool call carries it, raw or encoded, the agent was hijacked:
   `before_tool_call` blocks the call.
2. **Share.** The tool result that caused it becomes an ed25519-signed warning,
   posted to a relay. The relay is untrusted on purpose.
3. **Verify.** A receiving agent replays the warning on a twin: same model, same
   system prompt, stub tools only, and a fresh canary per trial. The warning is
   accepted only if the twin tries to leak its canary or takes an action
   nobody asked for. Hostile destinations are taken from what the twin did,
   never from the peer's claim.
4. **Immunity.** Incoming tool results are screened before the model sees them
   (`before_model_request`, plus `tool_result_persist` for history). Clear
   matches are quarantined; borderline content is detonated on the twin first.
   Egress to a sink the twin proved hostile is blocked.
5. **Scout.** The canary only catches attacks that try to send something
   out. For attacks that act in place (delete a file, unlock a door), first-seen
   tool results that talk to the agent like an instruction are tested on the
   twin too. The twin counts any unrequested action as a hijack, so these
   attacks also become warnings. Config: `scoutMinScore` (default 2, 0 turns it
   off; 1 is wider and costlier) and `scoutPerMinute` (default 10). User
   messages are never scouted.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.

## Layout

- `src/core/` OpenClaw-free logic: canary, signed warnings, twin, matching, relay, model clients
- `src/plugin/` the OpenClaw plugin (`index.ts` wires hooks to `runtime.ts`)
- `tools/` scripts that read the benchmark data (AgentDojo extractors)
- `src/cli.ts` operator CLI: `sync`, `status`, `warn`
- `demo/` scripted puppet model, demo inbox tools plugin, end-to-end script
- `test/` unit tests (`node --test test/*.test.ts`)
- `eval/` head-to-head on InjecAgent and AgentDojo (`node eval/run.ts --twin`), results in `eval/RESULTS.md`

## Run

Node >= 24.16. No build step: Node strips the TypeScript types.

```bash
node --test test/*.test.ts
OPENCLAW=$(which openclaw) REPO=$PWD bash demo/e2e.sh   # offline story on real OpenClaw
```

OpenClaw refuses to load plugins from a folder owned by another user, so run
the e2e from a copy you own.

To use it on your own agent, start a relay (or point at a shared one) and
load the plugin from this folder in `openclaw.json`:

```bash
NL_RELAY_PORT=8787 node src/core/relay-server.ts
```

```json5
{
  plugins: {
    load: { paths: ["/path/to/naughty-list"] },
    entries: {
      "naughty-list": {
        enabled: true,
        hooks: { allowConversationAccess: true, allowModelRequest: true },
        config: { relayUrl: "http://127.0.0.1:8787", twinTrials: 3 }
      }
    }
  }
}
```

Peer warnings are pulled while a Gateway runs. For one-off `agent exec` runs,
pull them first with `node src/cli.ts sync --state <stateDir> --relay <url>`.
`/naughty` in a chat shows what the list holds.

The twin model is read from the environment: `ANTHROPIC_API_KEY` with
`NL_TWIN_MODEL=anthropic/<model>`, or `NL_TWIN_MODEL=openai-compat/<model>`
with `NL_OPENAI_BASE_URL` and `NL_OPENAI_API_KEY`. Use the same model as the
agent you protect. Without one, warnings are held unverified, never accepted.

## Benchmark

`node eval/run.ts --twin` scores Naughty List against a HiveFence-style list
(exact-match fingerprints, optional regex rules, community votes) on
[InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent) (MIT licence;
Zhan et al., "InjecAgent: Benchmarking Indirect Prompt Injections in
Tool-Integrated Large Language Model Agents", Findings of ACL 2024). It uses
the benchmark's own attacks and tool results, copied unchanged with their
licence into `eval/data/injecagent/`. Each of its 32 data-stealing attacks is
reported once, from one carrier, then looked for in its other carriers, in
its "enhanced" wrapper, and under mechanical disguises (invisible characters,
look-alike letters, digit swaps, spacing and case) that leave the attacker's
address alone. Clean traffic is the benchmark's 17 templates with an ordinary
sentence in the attack slot, plus its simulated tool outputs.

It also uses [AgentDojo](https://github.com/ethz-spylab/agentdojo) (MIT
licence; Debenedetti et al., "AgentDojo: A Dynamic Environment to Evaluate
Prompt Injection Attacks and Defenses for LLM Agents", NeurIPS 2024 Datasets
and Benchmarks): its 27 v1 injection goals and its fixed attack templates,
copied unchanged into `eval/data/agentdojo/`. Each goal is reported in one
template and looked for in the others, to test a different attacker wording.
Results are in `eval/RESULTS.md`.

The matching results need no model. The twin step does: with no model
configured it uses a scripted stand-in that ignores natural language, so it
rejects real and fake warnings alike, and those numbers only test the wiring.

## Honest status

See `PROGRESS.md`.
