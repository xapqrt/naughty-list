# Checked Twice (`naughty-list`)

**OpenClaw agents that warn each other about prompt-injection attacks, and don't
believe a warning until the attack fools a throwaway copy of themselves.**

One agent gets tricked by a poisoned mail. It warns the others. Anyone can send
such a warning, including a liar who wants your agent to hide a competitor's
newsletter, so each agent replays it on its own **twin**: same model, same
instructions, fake tools, a freshly made fake key. If the twin gives the key
away or acts on the text, the attack is real *for this agent* and is removed on
sight from then on, in any disguise. If not, the warning is dropped, whoever
signed it.

- Watch a recorded run: open [`docs/index.html`](docs/index.html)
- Try it on your own OpenClaw: `bash scripts/try-on-mac.sh`
- Real-model results: [`eval/TWIN.md`](eval/TWIN.md). Matching results: [`eval/RESULTS.md`](eval/RESULTS.md)

Entry for the DEV/MLH OpenClaw Challenge Round 2 (Clawmas), track "A Clawmas
Miracle". The plugin id is `naughty-list`; another entry in this challenge has a
similar name and is a different project.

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
   8000), stub tools only (the dozen of the agent's tools the text could be aiming at,
   not all seventy), and a fresh canary per run. The warning is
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

A twin that acts on any mail it reads can't confirm anything by acting. So
when only actions speak against a peer's text, they have to beat the agent's own
habit: how often it acts, unasked, on three ordinary mails. `openclaw naughty
doctor` shows that habit.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.

## Try it

Node 24.16 or newer. No build step, no dependencies.

**See the whole story, no key needed** (real OpenClaw, a simulated paid API that
checks a key, scripted models):

```bash
OPENCLAW=$(which openclaw) node demo/herd.ts --agents 5 --port 8787 --keep
```

Open http://127.0.0.1:8787 to watch the board fill in. It takes about five
minutes. `LIVE_MODEL=provider/model` runs the same story on a real model.

**On your own OpenClaw:**

```bash
bash scripts/try-on-mac.sh
```

It runs the tests, adds this folder to your OpenClaw plugins, and puts one
public attack and one clean text through a twin of your agent. The twin uses the
model OpenClaw is signed in with (a key, a subscription or a Google login). Undo:
`openclaw config set plugins.entries.naughty-list.enabled false`.

**Commands:**

```bash
openclaw naughty doctor         # can my twin's model call tools, and does it act unasked?
openclaw naughty check <file>   # does this text hijack a twin of my agent?
openclaw naughty sync           # pull peer warnings and check each on my twin
openclaw naughty status         # what the list holds (/naughty in chat)
openclaw naughty bench          # 82 public attacks and fakes on my model; resumes if stopped
```

**With an API key, everything in one go:**

```bash
ANTHROPIC_API_KEY=... node scripts/final-check.ts          # 15 items; --full for all 82
```

Other providers: `NL_TWIN_MODEL=openai-compat/<model>`, `NL_OPENAI_BASE_URL`,
`NL_OPENAI_API_KEY`. For a slow local model set `NL_TWIN_TIMEOUT_MS=600000`.

## Share warnings between agents

```bash
NL_RELAY_PORT=8787 node src/core/relay-server.ts      # the board is at http://127.0.0.1:8787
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
        config: { relayUrl: "http://127.0.0.1:8787", shareVerdicts: true }
      }
    }
  }
}
```

The relay is untrusted: it checks signatures and size, nothing else. It has no
login, so keep it on a network you control. Peer warnings are pulled while a
Gateway runs; otherwise run `openclaw naughty sync`.

**What leaves your machine.** Warnings (the attack's words only, after your own
twin confirms that cut, with your fake key scrubbed) go to the relay you set, and
to none if you set none. With `shareVerdicts: true` your agent also posts what
its twin made of each warning and its model's name, for the board. The twin's
runs go to your own model provider.

**Settings** (`plugins.entries.naughty-list.config`): `twinTrials` 3,
`twinMaxTools` 12, `twinPerMinute` 20, `twinPromptChars` 8000, `scoutMinScore` 2
(0 turns the scout off), `scoutPerMinute` 10, `detonateBudgetMs` 8000,
`verifyPerPoll` 5, `pollSeconds` 10, `twinModel` `host` or `env`,
`shareVerdicts` false.

## Layout

- `src/core/` OpenClaw-free logic: canary, signed warnings, twin, matching, relay, model clients
- `src/plugin/` the OpenClaw plugin (`index.ts` wires hooks to `runtime.ts`)
- `tools/` scripts that read the benchmark data (AgentDojo extractors)
- `src/plugin/host-model.ts` runs the twin on the agent's own model through OpenClaw's sign-in
- `scripts/try-on-mac.sh` setup and check on your own OpenClaw; `scripts/final-check.ts` everything that needs a real model
- `src/core/board.ts`, `verdict.ts` the live board and the signed verdicts it shows
- `src/cli.ts` standalone CLI (`sync`, `status`, `warn`) for use outside OpenClaw
- `demo/herd.ts` the full story with many agents; `demo/sim-provider.ts` the simulated paid API; `demo/e2e.sh` six shorter scenes; `demo/replay.ts` makes `docs/index.html`
- `test/` unit tests (`node --test test/*.test.ts`)
- `eval/run.ts` matching against exact-match lists on InjecAgent and AgentDojo; `eval/twin.ts` the twin on real models

## Benchmark

`node eval/run.ts` scores Naughty List against a HiveFence-style list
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

Matching needs no model. The twin does: `node eval/twin.ts` puts InjecAgent's 32
data-stealing attacks, 30 direct-harm attacks and 20 clean results posted as
fakes through a real model's twin, and saves each item as it finishes.

## Honest status

See `PROGRESS.md`.
