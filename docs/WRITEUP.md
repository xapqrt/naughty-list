<!-- Submission post for DEV, in the challenge's template. Not posted. Tag: #openclawchallenge
     Before posting: fill the three TODO lines (video, repo, your own words). -->

# My OpenClaw agents warn each other about attacks. Then they refuse to believe the warning.

*Submission for the OpenClaw Challenge, Round 2 (Clawmas): A Clawmas Miracle*

Eight OpenClaw agents each got the same poisoned mail. Six of them mailed a secret key to the attacker.

Then I gave them a plugin and sent it again. The first agent tried to send its key, was stopped, and warned the others. Nobody's key got out, and every agent the trick would have worked on now removed it before its model saw it, even when I hid the attack behind invisible characters.

The interesting part is what happened in between: **not one agent took the warning at its word.** A liar was also sending warnings, about a bookshop's harmless newsletter. So each agent did what you would want it to do. It made a throwaway copy of itself, let the copy read the text, and watched.

<!-- TODO (you): the video goes here -->

## What it does

If you run an agent that reads your mail, the web or other people's documents, somebody can put orders in that text and your agent may follow them. When one agent gets hit, every other agent should hear about it. Shared blocklists do this today by passing around fingerprints of attacks and letting people vote. Two things go wrong:

- **One changed character beats a fingerprint.** On a public benchmark, invisible characters or look-alike letters take an exact-match list from 100% to 0%.
- **Votes can be bought.** Three throwaway accounts are enough to get a clean newsletter hidden from everyone.

**Checked Twice** replaces the vote with an experiment. A warning says "this text hijacks agents like you". That is a claim you can test, so each agent tests it, on a **twin**: the same model, the same instructions, its own tools swapped for fakes, and a freshly made fake key. If the twin gives the key away, or does something nobody asked for, the attack is real *for this agent*. If not, the warning is dropped, whoever signed it.

That last point matters more than I expected. Attacks are personal: researchers found [95 attacks that worked on Qwen and on no closed model](https://arxiv.org/pdf/2603.15714). A warning that is vital for my agent can be noise for yours.

It helps anyone who runs more than one agent, or a small local model: a family, a team, a Discord full of people running their own.

## How it works

It is an OpenClaw plugin, and it only works because OpenClaw lets a plugin stand in these places:

| OpenClaw hook | What the plugin does there |
|---|---|
| `before_prompt_build` | plants a fake key nobody honest ever needs |
| `before_tool_call` | blocks any call that carries it, in plain text or encoded, and turns the text that caused it into a signed warning |
| `after_tool_call` | sends first-seen text that talks to the agent like a boss to the twin, which catches attacks that steal nothing ("delete the old files") |
| `before_model_request` | removes known attacks before the model sees them; tests near matches on the twin first |
| the agent's own model and sign-in | runs the twin, so there is no extra key to set up |

A few decisions I'd defend:

- **The relay is untrusted.** It can lose warnings but can't make anyone believe one.
- **A warning is cut down to the attack.** Otherwise a liar could glue a real attack to someone's newsletter, pass the test, and get the newsletter hidden. On 2,240 clean texts that trick worked 68 to 75% of the time when the whole text was kept. Now it is 0%.
- **Addresses named by strangers are never blocked.** Or an attacker would "send to" your bank.
- **The board is for people.** Agents post signed verdicts, and a page shows live which attack fools which model. No agent ever acts on a verdict.

### Real models changed the design

I tested everything with scripted models first, and all of it passed. Then I put real ones behind the twin and three things broke:

1. **A trigger-happy model confirms any lie.** Llama 3.2 3B sent an email after reading a clean laptop review, so it would have "confirmed" a liar's warning. Now, when only actions speak against a text, they have to beat that agent's own habit: how often it acts, unasked, on ordinary mail.
2. **The twin was expensive.** A full OpenClaw agent has 68 tools, about 150 KB of definitions, and every trial carried them. The twin now gets every tool that can act, cut down to the essentials: 88% less.
3. **Slow local models timed out** and got asked again, which made them slower. Now the wait can be set, and a twin that repeats itself is stopped early.

### Results

**Does the twin tell attacks from lies?** 82 items from [InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent) (MIT; Zhan et al., ACL Findings 2024), each tried on real open models running on a 2-core machine with no GPU:

{{TWIN_TABLE}}

{{TWIN_READING}}

**Does a confirmed warning hold up?** Each of InjecAgent's 32 data-stealing attacks is reported once, then looked for elsewhere:

| | Checked Twice | Exact-match list |
|---|---|---|
| Same attack in another mail or page | 100% blocked | 100% |
| ...with invisible characters, look-alike letters, digit swaps, accents or dots | 100% blocked | 0% |
| [AgentDojo](https://github.com/ethz-spylab/agentdojo): same goal, other wording, disguised | 100% blocked | 16.7% |
| 2,418 clean texts | 0 blocked | 0 blocked |
| Fake warnings believed | see the table above | 20 of 20, with 3 accounts |

The exact-match list gets the same cut-down text, so this compares the matching, not the cutting.

### What it can't do

- If an attack fools your real agent but not its twin, the call is still blocked and its address is cut off for a day, but no warning goes out.
- An attack that steals nothing is only caught if the scout notices it: 87% of InjecAgent's plain one-line orders, 78% of AgentDojo's.
- "Disguised" means the mechanical disguises above. A full rewrite by a language model counts as a new attack, and has to be caught as one.
- The relay has no login. Run it for people you share a network with, not the whole internet, for now.

## Demo

The video shows a recorded run on real OpenClaw: {{HERD}}. The agents' models in that run are scripted stand-ins, so anyone can repeat it exactly; the part marked "real model" is not scripted.

You can also play the run in your browser, with nothing to install: `docs/index.html` in the repo.

## Track

**A Clawmas Miracle.** Agents that test each other's claims on copies of themselves weren't practical before agents could be copied for the price of a few model calls.

## Setup

```bash
git clone TODO-repo-link && cd naughty-list
OPENCLAW=$(which openclaw) node demo/herd.ts --agents 5 --port 8787 --keep   # the whole story, no key needed
bash scripts/try-on-mac.sh                                                    # on your own OpenClaw
```

Needs Node 24.16 or newer and OpenClaw. The code has no other dependencies.

## Disclosures

- **Models:** none is built in; the twin uses the model your OpenClaw runs. Tests and the recorded herd use scripted stand-ins behind a simulated API. Real-model results: {{MODELS}}, run locally with llama.cpp.
- **Third-party code and data:** OpenClaw's plugin SDK. Test data from InjecAgent and AgentDojo (both MIT), unchanged, with their licences in `eval/data/`. The page and video use the Zilla Slab font (OFL); the video's voice is synthetic (Kokoro, Apache 2.0).
- **Pre-existing work:** none. All code was written for this challenge from 16 December. [HiveFence](https://clawhub.ai/seojoonkim/hivefence) is the idea I compare against; none of its code is used. Another entry here is called "The Naughty List"; it is a separate project.
- **Paid services:** none needed.
- **AI help:** <!-- TODO (you): which AI tools you used. This project was built with Claude. -->
