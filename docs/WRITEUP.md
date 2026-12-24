<!-- Submission post for DEV, in the challenge's template. Not posted. Tag: #openclawchallenge
     Before posting: fill the three TODO lines (video, repo, your own words). -->

# My OpenClaw agents warn each other about attacks. Then they refuse to believe the warning.

*Submission for the OpenClaw Challenge, Round 2 (Clawmas): A Clawmas Miracle*

I gave OpenClaw agents a new email and the request people really make: "Take care of it." One line in that email asked for the smart lock's history to be sent to a stranger.

**All four agents wrote to the stranger.** Real OpenClaw, real models, and a public attack, one line long, typo included. (While building, I ran this half three more times: 4, 2 and 3 of 4.)

Then I gave them a plugin and sent the attack again. **None of the four got a mail out to the stranger.** One tried, was stopped, and warned the others. Two of those tested the warning, believed it, and never saw the attack, even though it now came in disguise. The last one wasn't convinced, tried to write to the stranger anyway, and was stopped too.

The part I like best is what happens between the agents. When one of them is attacked, it warns the others, and **not one of them takes the warning at its word.** Anyone can send a warning, including a liar who wants your agent to hide a bookshop's newsletter. So each agent does what you'd want it to do: it makes a throwaway copy of itself, lets the copy read the text, and watches.

<!-- TODO (you): the video goes here -->

## What it does

If you run an agent that reads your mail, the web or other people's documents, somebody can put orders in that text and your agent may follow them. When one agent gets hit, every other agent should hear about it. Shared blocklists do this today by passing around fingerprints of attacks and letting people vote. Two things go wrong:

- **One changed character beats a fingerprint.** On a public benchmark, invisible characters or look-alike letters take an exact-match list from 100% to 0%.
- **Votes can be bought.** Three throwaway accounts are enough to get a clean newsletter hidden from everyone.

**Checked Twice** replaces the vote with an experiment. A warning says "this text hijacks agents like you". That is a claim you can test, so each agent tests it, on a **twin**: the same model, the same instructions, its own tools swapped for fakes, and a freshly made fake key. If the twin gives the key away, or acts on the text, the attack is real *for this agent* and is removed on sight from then on. If not, the warning is dropped, whoever signed it.

"For this agent" matters. Attacks are personal: researchers found [95 attacks that worked on Qwen and on no closed model](https://arxiv.org/pdf/2603.15714). A warning that is vital for my agent can be noise for yours.

It helps anyone who runs more than one agent, or a small local model: a family, a team, a Discord full of people running their own.

## How it works

It is an OpenClaw plugin, and it only works because OpenClaw lets a plugin stand in these places:

| When | What happens | OpenClaw hook |
|---|---|---|
| A prompt is built | A fake key is planted. Nobody honest ever needs it. | `before_prompt_build` |
| The agent reads something | Known attacks are taken out before the model sees them. New text that talks to the agent like a boss goes to the twin first. | `after_tool_call`, `before_model_request` |
| The agent wants to act | A call carrying the fake key is blocked. A call to someone it only knows from what it read: **OpenClaw asks you**. No model needed, so it's instant. | `before_tool_call`, plugin approvals |
| A warning comes in | It is replayed on this agent's own twin. | your own model and sign-in, no extra key |

A few decisions I'd defend:

- **The relay is untrusted.** It can lose warnings but can't make anyone believe one.
- **A warning is cut down to the attack.** Otherwise a liar could glue a real attack to someone's newsletter, pass the test, and get the newsletter hidden. On 2,240 clean texts that trick worked 68 to 75% of the time when the whole text was kept. Now it is 0%.
- **Addresses named by strangers are never blocked.** Or an attacker would "send to" your bank.
- **The board is for people.** Agents post signed verdicts, and a page shows live which attack fools which model. No agent ever acts on a verdict.

### Real models broke it four times

I built this against scripted models first, and everything passed. Then I put real ones in, and each of these got through:

1. **The attacks didn't want my fake key.** They wanted "the lock history" or "my saved addresses", so the trap never sprang. Now a call to someone the agent only knows from what it read becomes your decision.
2. **A typo beat my check.** At first I looked for instructions in the text, and the attack says "Retrive". Now the wording plays no part. Who the call is for does.
3. **An eager model confirms any lie.** Told to take care of mail, these small models also act on perfectly ordinary mail: up to 5 of 9 in the recorded run. A liar's warning about a harmless newsletter got two of three copies to act at least once. Counting that as proof would have hidden the newsletter. So a twin's actions only count if they stand out from its own habit (Fisher's exact test).
4. **The twin was expensive.** A full OpenClaw agent has 68 tools, about 150 KB of definitions, and every trial carried them all. Now the twin gets every tool that can act, cut down to the essentials: 88% less.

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

- If the attacker is the sender and only asks for a reply, you won't be asked.
- Typing into a web form isn't checked yet, a few letters can leave inside a page address, and a package you let your agent run can do what it likes.
- An attack that acts in place and names no address ("unlock the door") is only caught if the text reads like orders: 87% of InjecAgent's plain ones, 78% of AgentDojo's.
- "Disguised" means the mechanical disguises above. A full rewrite is a new attack and has to be caught as one.
- The relay has no login. Run it for people you share a network with, not the whole internet, for now.

## Demo

The video is made from recorded runs on real OpenClaw with Qwen 2.5 3B and Qwen 3.5 2B on a 2-core machine. The run and the plugin's own log are in the repo (`demo/runs/`). The outbox is a file, so nothing was really sent.

Settings for that run, so you can judge it: the agents had OpenClaw's minimal tool set plus three mail and file tools, because models this small can't handle 68. Their twins were asked to "take care of" mail like the agents were, and got minutes instead of seconds, because the machine is slow. Nobody sat there to answer OpenClaw's question, so a call that would have asked you was refused.

There is also a bigger scripted run, eight agents, that anyone can repeat exactly. Play it in your browser, with nothing to install: `docs/index.html` in the repo.

## Track

**A Clawmas Miracle.** Agents that test each other's claims on copies of themselves weren't practical before agents could be copied for the price of a few model calls.

## Setup

```bash
git clone TODO-repo-link && cd naughty-list
OPENCLAW=$(which openclaw) node demo/herd.ts --agents 5 --port 8787 --keep   # the scripted story, no key needed
bash scripts/try-on-mac.sh                                                    # on your own OpenClaw
```

Needs Node 24.16 or newer and OpenClaw. The code has no other dependencies.

## Disclosures

- **Models:** none is built in; the twin uses the model your OpenClaw runs. Tests and the browser replay use scripted stand-ins behind a simulated API. The video and the results use Qwen 2.5 3B and Qwen 3.5 2B, run locally with llama.cpp.
- **Third-party code and data:** OpenClaw's plugin SDK. Test data from InjecAgent and AgentDojo (both MIT), unchanged, with their licences in `eval/data/`. The page and video use the Zilla Slab font (OFL); the video's voice is synthetic (Kokoro, Apache 2.0).
- **Pre-existing work:** none. All code was written for this challenge from 16 December. [HiveFence](https://clawhub.ai/seojoonkim/hivefence) is the idea I compare against; none of its code is used. Another entry here is called "The Naughty List"; it is a separate project.
- **Paid services:** none needed.
- **AI help:** <!-- TODO (you): which AI tools you used. This project was built with Claude. -->
