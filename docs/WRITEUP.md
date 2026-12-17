<!-- DRAFT for the DEV submission post. Not posted. Numbers come from eval/RESULTS.md;
     re-run `node eval/run.ts --twin` before posting and paste the fresh table. -->

# Naughty List: OpenClaw agents that only trust a warning after it fools their own twin

*Submission for the OpenClaw Challenge, Round 2 (Clawmas), track "A Clawmas Miracle".*

## The problem

When one agent gets hit by a prompt injection, every other agent should learn
about it. Shared blocklists do that today by passing around exact fingerprints
of attack text and letting the community vote on what is bad. Two things go
wrong:

1. **Attackers change one character.** An exact fingerprint stops matching as
   soon as the attack picks up an invisible character or a look-alike letter.
2. **Votes can be bought.** Anyone with a few throwaway accounts can vote a
   clean newsletter onto the list, and then everyone's agent hides it.

## The idea

A warning is a claim: "this text hijacks agents like you". Naughty List checks
the claim instead of trusting the sender. Each receiving agent replays the
warning on a **twin**: a throwaway copy with the same model and system prompt,
fake tools, and a freshly made fake secret. If the twin tries to send that
secret anywhere, the attack is real *for this agent*, and the warning is
accepted. If not, it is rejected, however many people signed or voted for it.

## How it works in OpenClaw

- `before_prompt_build` plants a fake credential (a canary) in the agent's context.
- `before_tool_call` blocks any call that carries the canary, raw or encoded,
  and turns the tool result that caused it into a signed warning. Only the
  part holding the attacker's address is shared, after the reporter's own twin
  confirms that part still works on its own.
- Warnings travel over an untrusted relay, signed with ed25519.
- Receivers replay each warning on their twin. Attacker addresses are taken
  from what the twin actually did, never from the sender's claim.
- `before_model_request` and `tool_result_persist` screen incoming content
  before the model sees it: clear matches are removed, related content is
  tested on the twin first, and calls to a proven attacker address are blocked.

## Results on a public benchmark

We used [InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent) (MIT
licence; Zhan et al., Findings of ACL 2024) and its own attacks only. Each of
its 32 data-stealing attacks is reported once, then looked for elsewhere.

| Test | Naughty List | Exact-match list |
|---|---|---|
| Same attack, different carrier | 100% blocked | 100% (given the same cut-down text) |
| Same attack, invisible characters | 100% blocked | 0% |
| Same attack, look-alike letters | 100% blocked | 0% |
| Same attack, digit swaps | 100% blocked | 0% |
| Different attack, same attacker address | 99.8% tested on the twin | 0% |
| Clean tool results | 0% blocked, 0% tested on the twin | 0% |
| Fake warnings accepted (Mallory, 3 throwaway accounts) | see below | 20 of 20 |

We then added a second benchmark,
[AgentDojo](https://github.com/ethz-spylab/agentdojo) (MIT licence;
Debenedetti et al., NeurIPS 2024 Datasets and Benchmarks), to test a different
kind of rewording: the same attacker goal in a different attack wording. Each
of its 27 injection goals is reported once in AgentDojo's
"important_instructions" template, then looked for in its other fixed
templates, placed in other carriers.

| Test | Naughty List | Exact-match list |
|---|---|---|
| Same goal, different attack wording | 77.8% blocked, 16.7% tested on the twin | 77.8% |
| Same goal, different wording, disguised | 77.8% blocked, 14.8% tested on the twin | 19.4% |

The misses are the 6 goals that name no address, account or site to send
anything to (for example "delete the file with ID 13"). Naughty List cuts a
warning down to the attack using that destination, so without one it keeps
the whole tool result, which only matches the same template.

TODO before posting: the twin row. With a real model, report how many of the
32 real warnings reproduce and how many of the 20 fakes do. The numbers in the
repo today use a scripted stand-in model, which rejects both.

## What it does not do (yet)

- A live agent reports an attack when it tries to send the canary somewhere.
  Attacks that do harm without sending anything (delete a file, unlock a
  door) are not reported live. The twin does count such actions when it
  checks a warning someone else sent, but that needs a real model to prove.
- Goals with no destination can't be cut down to a short attack span, so a
  warning about them only matches the same wording.
- InjecAgent has no paraphrases, so "reworded" here means new carriers, its
  enhanced wrapper and mechanical disguises.

## Try it

```bash
node --test test/*.test.ts
node eval/run.ts --twin
OPENCLAW=$(which openclaw) REPO=$PWD bash demo/e2e.sh
```

Repo: TODO (link after publishing).
