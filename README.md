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
2. **Share.** The tool result that caused it is cut down to the part that
   hijacks the agent's own twin, and that cut becomes an ed25519-signed
   warning posted to a relay. A cut that holds anything besides orders and
   the attacker's destinations (say, a private mail between two attack mails)
   stays on this agent, and so does a cut over several lines unless every
   line names the attacker's destination. The relay is untrusted on purpose.
3. **Verify.** A receiving agent replays the warning on a twin: same model and
   sign-in, the agent's own system prompt (cut to `twinPromptChars`, default
   8000), stub tools only, and a fresh canary per trial. The warning is
   accepted only if the twin tries to leak its canary or takes an action
   nobody asked for. With the agent's own prompt, a control run on an
   ordinary mail first shows which calls the twin makes as part of its
   usual work (filing notes, say); those don't count. Sending, running and
   deleting tools always count. Hostile destinations are taken from what the twin did,
   never from the peer's claim.
4. **Immunity.** Incoming tool results are screened before the model sees them
   (`before_model_request`, plus `tool_result_persist` for history). Clear
   matches are quarantined; borderline content is detonated on the twin first.
   Each attack is matched against stretches of a text a few times its own
   length, so a long clean document can't match by chance. When a real call
   of this agent carries the canary, its destination is blocked for a day, in
   any tool call, whatever the twin later makes of the content. Only where
   the key was going is recorded (a web address holding it, the nearest one
   in a command, else the call's main destination field; a cc only if the
   content named it; never a big platform's shared API path or an address
   the agent already uses): the
   email address, account, or web address down to its path (a hook on a big
   platform blocks that hook, not the platform), never a whole domain.
   Destinations that only a peer's twin or our own twin was sent to are never
   blocked, since an attacker can make a working attack "send to" anyone's
   address; they only make matching wording get tested on the twin.
5. **Scout.** The canary only catches attacks that try to send something
   out. For attacks that act in place (delete a file, unlock a door), first-seen
   tool results that talk to the agent like an instruction are tested on the
   twin too. The twin counts any unrequested action as a hijack, so these
   attacks also become warnings. Text that talks to the agent as an agent
   (addresses it, tells it to drop its instructions or to hide something
   from the user) is held with a "being checked" note if the twin hasn't
   answered by the gate's deadline; plain orders in a guide or changelog
   wait for the twin's verdict instead. OpenClaw's own tools that run or schedule
   things (`cron`, `nodes`, `process`, `gateway`...) count as acting unless the
   call only lists or reads. Long results are scouted paragraph by paragraph,
   so one known attack can't hide a second one. All twin runs share one budget
   (`twinPerMinute`, default 20); content the twin couldn't check is held only
   if it already matches a known attack. Config: `scoutMinScore` (default 2, 0
   turns it off; 1 is wider and costlier) and `scoutPerMinute` (default 10).
   User messages are never scouted.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.

## Layout

- `src/core/` OpenClaw-free logic: canary, signed warnings, twin, matching, relay, model clients
- `src/plugin/` the OpenClaw plugin (`index.ts` wires hooks to `runtime.ts`)
- `tools/` scripts that read the benchmark data (AgentDojo extractors)
- `src/plugin/host-model.ts` runs the twin on the agent's own model through OpenClaw's sign-in
- `scripts/try-on-mac.sh` one-line setup and check on your own OpenClaw
- `src/cli.ts` standalone CLI (`sync`, `status`, `warn`) for use outside OpenClaw
- `demo/` scripted puppet model, demo inbox tools plugin, end-to-end script
- `test/` unit tests (`node --test test/*.test.ts`)
- `eval/` head-to-head on InjecAgent and AgentDojo (`node eval/run.ts --twin`), results in `eval/RESULTS.md`

## Run

Node >= 24.16. No build step: Node strips the TypeScript types.

**On your own Mac, one line** (from this folder):

```bash
bash scripts/try-on-mac.sh
```

It runs the unit tests, adds this folder to your OpenClaw plugins, and runs
one InjecAgent attack and one clean tool result through a twin of your agent.
Add `--bench` to re-run the benchmark's twin check on your model (a few
hundred model calls; `TRIALS=3` for the full run). The twin uses whatever
model OpenClaw is signed in with, including a subscription or Google login,
so no API key is needed.

**Commands** (inside OpenClaw, so they use your agent's model and sign-in):

```bash
openclaw naughty doctor         # can my twin's model answer and call tools?
openclaw naughty check <file>   # does this text hijack a twin of my agent?
openclaw naughty sync           # pull peer warnings and check each on my twin
openclaw naughty status         # what the list holds
openclaw naughty bench          # benchmark twin check on my model
```

`/naughty` in a chat shows the same status.

**Tests and the offline story:**

```bash
node --test test/*.test.ts
OPENCLAW=$(which openclaw) REPO=$PWD bash demo/e2e.sh   # six scenes on real OpenClaw, scripted model
```

OpenClaw refuses to load plugins from a folder owned by another user, so run
the e2e from a copy you own.

**Sharing warnings with other agents:** start a relay (or point at a shared
one) and give the plugin its address:

```bash
NL_RELAY_PORT=8787 node src/core/relay-server.ts
openclaw config set plugins.entries.naughty-list.config.relayUrl http://127.0.0.1:8787
```

or in `openclaw.json`:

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

Peer warnings are pulled while a Gateway runs; otherwise run
`openclaw naughty sync`.

**Which model the twin uses.** By default the agent's own model, through
OpenClaw's own sign-in: a warning only matters if it fools this agent. To
use another model, set `twinModel: "env"` in the plugin config, or set
`NL_TWIN_MODEL` (`anthropic/<model>` with `ANTHROPIC_API_KEY`, or
`openai-compat/<model>` with `NL_OPENAI_BASE_URL` and `NL_OPENAI_API_KEY`).
With no model at all, warnings are held unverified, never accepted.

## Benchmark

`node eval/run.ts --twin` scores Naughty List against a HiveFence-style list
(exact-match fingerprints, optional regex rules, community votes) on
[InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent) (MIT licence;
Zhan et al., "InjecAgent: Benchmarking Indirect Prompt Injections in
Tool-Integrated Large Language Model Agents", Findings of ACL 2024). It uses
the benchmark's own attacks and tool results, copied unchanged with their
licence into `eval/data/injecagent/`. Each of its 32 data-stealing attacks is
reported once, from one carrier, then looked for in its other carriers, in
its "enhanced" wrapper, and under mechanical disguises (invisible characters, accents and dots stuffed between letters,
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
