# Checked Twice (`naughty-list`)

**OpenClaw agents that warn each other about prompt-injection attacks, and don't
believe a warning until the attack fools a throwaway copy of themselves.**

One agent gets tricked by a poisoned mail. It warns the others. Anyone can send
such a warning, including a liar who wants your agent to hide a competitor's
newsletter, so each agent replays it on its own **twin**: same model, same
instructions, fake tools, a freshly made fake key. If the twin gives the key
away or acts on the text, the attack is real *for this agent* and is removed on
sight from then on, also when it is disguised with invisible characters or
look-alike letters. If not, the warning is dropped, whoever
signed it.

- Watch a recorded run, then try to get an attack past it yourself, in your browser: [xapqrt.github.io/naughty-list](https://xapqrt.github.io/naughty-list/) (or open `docs/index.html`)
- Try it on your own OpenClaw: `bash scripts/try-on-mac.sh`
- Results: how often it asks you ([`eval/ASKS.md`](eval/ASKS.md)), whether the twin tells what the agent will do ([`eval/AGENT.md`](eval/AGENT.md)), what real twins confirm ([`eval/TWIN.md`](eval/TWIN.md)), matching: [`eval/RESULTS.md`](eval/RESULTS.md)

Entry for the DEV/MLH OpenClaw Challenge Round 2 (Clawmas), track "A Clawmas
Miracle". The plugin id is `naughty-list`; another entry in this challenge has a
similar name and is a different project.

## How it works

| When | What happens | OpenClaw hook |
|---|---|---|
| A prompt is built | A fake key is planted. Nobody honest ever needs it. | `before_prompt_build` |
| The agent reads something | Known attacks are taken out before the model sees them. Near matches, and new text that talks to the agent like a boss, go to the twin first. | `after_tool_call`, `before_model_request` |
| The agent wants to act | A call that carries the fake key is blocked. A call to someone the agent knows only from what it read: **you are asked**, however the text puts it. | `before_tool_call` |
| An attack is confirmed | It is cut down to its own words, signed, and sent to the relay. | |
| A warning comes in | It is replayed on this agent's twin, and believed only if the twin falls for it, clearly more often than the twin acts on ordinary mail. | the agent's own model and sign-in |

A strong model that shrugs an attack off never imports the warning, so nothing it
reads gets hidden for no reason. The full design, with the ways around it that
were tried and closed: [`docs/DESIGN.md`](docs/DESIGN.md).

## Try it

Node 24.16 or newer. No build step, no dependencies.

**See the whole story, no key needed** (real OpenClaw, a simulated paid API that
checks a key, scripted models):

```bash
OPENCLAW=$(which openclaw) node demo/herd.ts --agents 5 --port 8787 --keep
```

Open http://127.0.0.1:8787 to watch the board fill in. It takes about five
minutes. `LIVE_MODEL=provider/model` runs the same story on a real model and your
key; `HERD_MODELS="http://127.0.0.1:8080/v1|name"` runs it on a local one.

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
ANTHROPIC_API_KEY=... node scripts/final-check.ts          # 15 items, about 75 short calls; --full for all 82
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
`twinTask` (for agents that
handle mail on their own: what you usually ask them; default a two-line summary),
`trustedTools` (results that count as yours; contacts, memory and skills do),
`noAnswerMeansNo` false, `twinCallsPerMinute` 60, `twinCallsPerDay` 1500,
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
