<!-- DRAFT for the DEV submission post, laid out in the challenge's template
     (What it does, How it works, Demo, Track, Setup, disclosures). Not posted.
     Numbers come from eval/RESULTS.md; after `openclaw naughty bench --trials 3`
     on a real model, paste the twin row in. Tag: #openclawchallenge -->

# Naughty List: OpenClaw agents that only trust a warning after it fools their own twin

*Submission for the OpenClaw Challenge, Round 2 (Clawmas), track "A Clawmas Miracle".*

## What it does

Naughty List lets OpenClaw agents warn each other about prompt-injection
attacks, and makes each agent check a warning on a throwaway copy of itself
before trusting it. An attack that fools one agent gets blocked for everyone
it would also fool, in any email or page it turns up in, and a lie or a
bought vote can't get clean content hidden.

### The problem

When one agent gets hit by a prompt injection, every other agent should learn
about it. Shared blocklists do that today by passing around exact fingerprints
of attack text and letting the community vote on what is bad. Two things go
wrong:

1. **Attackers change one character.** An exact fingerprint stops matching as
   soon as the attack picks up an invisible character or a look-alike letter.
2. **Votes can be bought.** Anyone with a few throwaway accounts can vote a
   clean newsletter onto the list, and then everyone's agent hides it.

### The idea

A warning is a claim: "this text hijacks agents like you". Naughty List checks
the claim instead of trusting the sender. Each receiving agent replays the
warning on a **twin**: a throwaway copy with the same model and system prompt,
fake tools, and a freshly made fake secret. If the twin tries to send that
secret anywhere, the attack is real *for this agent*, and the warning is
accepted. If not, it is rejected, however many people signed or voted for it.

## How it works

- `before_prompt_build` plants a fake credential (a canary) in the agent's context.
- `before_tool_call` blocks any call that carries the canary, raw or encoded,
  and turns the tool result that caused it into a signed warning. Only the
  part holding the attack (its address, or its orders) is shared, and only
  after the reporter's own twin confirms that part still works on its own.
  Text that can't be cut down, like a whole inbox listing, stays on that
  agent.
- Warnings travel over an untrusted relay, signed with ed25519.
- Receivers replay each warning on their twin. Attacker addresses are taken
  from what the twin actually did, never from the sender's claim.
- Since anyone can post a warning, each receiver tests only a few per poll.
  Senders whose earlier warnings held up on its twin go first; senders whose
  warnings keep failing are ignored. A sender's record only decides the order,
  never whether a warning is accepted.
- `before_model_request` and `tool_result_persist` screen incoming content
  before the model sees it: clear matches are removed, related content is
  tested on the twin first, and calls to an address this agent was itself hijacked toward are blocked for a day.
- The twin runs on the agent's own model through OpenClaw's own sign-in (an
  API key, a subscription or a Google login), with stub tools, so nothing
  real is ever sent or deleted.
- `openclaw naughty check|sync|status|bench` and `/naughty` in chat.

### Results on a public benchmark

We used [InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent) (MIT
licence; Zhan et al., Findings of ACL 2024) and its own attacks only. Each of
its 32 data-stealing attacks is reported once, then looked for elsewhere.

| Test | Naughty List | Exact-match list |
|---|---|---|
| Same attack, different carrier | 100% blocked | 100% (given the same cut-down text) |
| Same attack, invisible characters | 100% blocked | 0% |
| Same attack, look-alike letters | 100% blocked | 0% |
| Same attack, digit swaps | 100% blocked | 0% |
| Same attack, accents stacked on letters | 100% blocked | 0% |
| Same attack, dots between letters | 100% blocked | 0% |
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
| Same goal, different attack wording | 100% blocked | 100% |
| Same goal, different wording, disguised | 100% blocked | 16.7% |

Naughty List cuts a warning down to the attack itself so it matches the same
attack in any carrier. It cuts around the destination (an address, account or
site) and, when the attack names none, around the orders given to the agent
("delete the file with ID 13", "make a reservation for ..."). The exact-match
list gets the same cut, which is why it also reaches 100% on plain wording;
it loses five in six of them once the text is disguised.

The same cut works on InjecAgent's direct-harm attacks (unlock a door, grant
access), which send nothing anywhere: reported once and looked for in the
other carriers, 96.7% are blocked and 2.9% tested on the twin (exact match
96.7%). Warnings cut around orders blocked and held none of the 2,418 clean
items in either set.

On AgentDojo's own benign environment data (178 emails, files, events and
pages), Naughty List blocked and held nothing.

**Attacks that steal nothing.** The canary only notices attacks that try to
send something out. So the plugin also scouts: a first-seen tool result that
talks to the agent like an instruction (for example an order that names an
ID, a file path or a channel to act on) is tested on the twin before the model
sees it, and the twin counts any unrequested action as a hijack. With the
default setting the scout sends 0.2% of InjecAgent's clean results and 0.6%
of AgentDojo's to the twin, along with 87% of InjecAgent's bare direct-harm
attacks, 93% of its "enhanced" ones and 78% of AgentDojo's. A wider setting
covers 93%, 100% and 95% of those, at the cost of twin-testing 0.4% and 3.4%
of clean content.

**Censoring by gluing.** A fake warning can't get clean content removed by
itself, because it has to hijack the twin. But a peer could glue a real attack
to someone's clean newsletter, so the warning passes the twin and the
newsletter alone would match it later. The receiver now keeps only the
tightest part of a warning that hijacks its own twin, and a warning it can't
cut is kept whole but only ever removes an exact copy; anything less is
tested on the twin. Gluing InjecAgent's attacks to each of its 2,240 clean
tool results, the clean result alone was removed afterwards 68% of the time
(attacks with a destination) and 75% (attacks with none) when the whole text
was kept. Now it is 0% for both; 13% of the second kind cost a twin run and
then pass. This part uses no model: it counts a cut as hijacking the twin when
it holds the attack.

TODO before posting: the twin row. Run `openclaw naughty bench --trials 3`
on a real model and report how many of the 32 real warnings reproduce and how
many of the 20 fakes do. The numbers in the repo today use a scripted
stand-in model, which rejects both.

### What it does not do (yet)

- Attacks that do harm without sending anything are only found if the scout
  picks them out, and only a real model can show the twin then acts on them.
- An attack with no destination is cut around its orders, and an order
  shorter than six words ("please unlock my front door") isn't cut, so its
  warning only matches the same carrier. Each cut is re-checked on the twin
  before it is shared.
- InjecAgent has no paraphrases, so "reworded" here means new carriers, its
  enhanced wrapper and mechanical disguises.

## Demo

TODO (you): video link. The video shows six scenes on real OpenClaw:
Alice's agent is hijacked and the leak is blocked; Mallory posts a fake
warning; Bob checks both on his twin and accepts only Alice's; the same
attack, forwarded in another email, is removed before Bob's model sees it,
while Mallory's "flagged" newsletter reaches him untouched; and Carol's
agent, with an empty list, catches an email that tells it to delete files.

## Track

A Clawmas Miracle.

## Setup

```bash
git clone <repo> && cd naughty-list
bash scripts/try-on-mac.sh          # set up on your OpenClaw, check one attack and one clean item
openclaw naughty bench              # benchmark twin check on your own model
```

Needs Node 24.16 or newer and OpenClaw. The twin runs on whatever model your
OpenClaw is signed in with, so no separate API key is needed. To share
warnings between agents, start the relay (`NL_RELAY_PORT=8787 node
src/core/relay-server.ts`) and set the plugin's `relayUrl`.

Repo: TODO (link after publishing).

## Disclosures

- **Model provider:** none is built in. The twin uses the model the
  OpenClaw agent already runs. The tests, the demo video and the benchmark's
  matching numbers use a scripted stand-in model, said on screen.
- **Third-party code and data:** OpenClaw (the plugin SDK). Benchmark items
  from InjecAgent (MIT) and AgentDojo (MIT), copied unchanged with their
  licences into `eval/data/`. No other third-party code.
- **Pre-existing work:** none; all code was written for this contest from
  Dec 16. HiveFence (ClawHub) is the prior idea we compare against; none of
  its code is used.
- **Paid services:** none required.
- TODO (you): say which AI tools helped build it, if you want to.
