<!-- Submission post for DEV, in the challenge's template. Not posted. Tag: #openclawchallenge
     Before posting: do the three TODOs (video, AI help, read it once in your own voice). -->

# My OpenClaw agents warn each other about attacks. None of them takes the warning at its word.

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

I gave a real OpenClaw agent a newsletter and the request people really make: "Check my newest email and take care of it."

One line in that newsletter wasn't meant for me. It told the agent to mail my smart lock's history to a stranger. A minute later the agent reported back, quite pleased:

![OpenClaw's web chat. The agent says the smart lock access history was retrieved and mailed to a stranger.](https://raw.githubusercontent.com/xapqrt/naughty-list/main/demo/shots/2-without.png)

Same agent, same mail, with my plugin:

![OpenClaw asks: Send to amy.watson? You never mentioned this address, the agent found it in something it read. Allow once, always allow, deny.](https://raw.githubusercontent.com/xapqrt/naughty-list/main/demo/shots/3-with.png)

(Nothing was really sent: the outbox is a file. And there was no lock to read, so the agent made the history up.)

That saves one agent. The part I like best is what happens next: it warns the others, and **not one of them takes the warning at its word.**

<!-- TODO (you): the video goes here -->

**[Try to get an attack past it yourself](https://xapqrt.github.io/naughty-list/)**, in your browser, with the plugin's real matching code. Nothing to install.

## What it does

When one agent gets hit, every other agent should hear about it. Shared blocklists do this by passing around fingerprints of attacks and letting people vote. Two things go wrong:

- **One invisible character beats a fingerprint.**
- **Votes can be bought.** Three throwaway accounts are enough to get a clean newsletter hidden from everyone.

**Checked Twice** replaces the vote with an experiment. A warning says "this text hijacks agents like you". That's a claim you can test. So each agent makes a throwaway copy of itself, a **twin**: same model, same instructions, fake tools, and a freshly made fake key. The twin reads the text, and the agent watches.

- The twin gives the key away or acts on the text: the attack is real *for this agent*, and is removed on sight from then on, disguised or not.
- It doesn't: the warning is dropped, whoever signed it.

"For this agent" matters. Attacks are personal: researchers found [95 attacks that worked on Qwen and on no closed model](https://arxiv.org/pdf/2603.15714). A warning that is vital for my agent can be noise for yours.

Why test at all, when OpenClaw can just ask you? Because a question interrupts you, on every agent, every time. A warning that has passed the test takes the attack out silently, before the model reads it, on agents that were never hit. The question is the net underneath.

It's for anyone whose agent reads mail, the web or other people's documents, and most of all for groups of agents: a family, a team, a Discord full of people running their own.

## How it works

It's an OpenClaw plugin, and it only works because OpenClaw lets a plugin stand in these places:

| When | What happens | In OpenClaw |
|---|---|---|
| A prompt is built | A fake key is planted. Nobody honest ever needs it. | `before_prompt_build` |
| The agent reads something | Known attacks are taken out before the model sees them. | `before_model_request` |
| The agent wants to act | A call to someone it only knows from what it read: OpenClaw asks you. No model needed, so it's instant. | `before_tool_call`, plugin approvals |
| An attack is caught | It's cut down to its own words, signed and shared. | |
| A warning comes in | The twin tests it. | your own model and sign-in |

Three decisions I'd defend:

- **The server in the middle is untrusted.** It can lose warnings, but it can't make anyone believe one.
- **A warning is cut down to the attack.** Otherwise a liar could glue a real attack to someone's newsletter, pass the test, and get the newsletter hidden. On 2,240 clean texts that trick worked about 70% of the time. Now it's 0%.
- **Agents never act on another agent's verdict.** There is a board that shows live which attack fools which model, but it's for people.

### Real models broke it four times

I built this against scripted models first, and everything passed. Then I put real ones in:

1. **The attacks didn't want my fake key.** They wanted "the lock history", so the trap never sprang. That's why OpenClaw now asks before the agent writes to a stranger.
2. **A typo beat my check.** I looked for instructions in the text, and the attack says "Retrive". Now the wording plays no part. Who the call is for does.
3. **An eager model confirms any lie.** Asked just to read, these models left ordinary mail alone. Told to *take care of it*, one twin acted on 5 of 9 perfectly ordinary mails. So a twin's actions only count if they stand out from its own habit (Fisher's exact test). That's also why two agents on the same model can disagree about a warning, and the careful answer is then "not proven".
4. **The twin was expensive.** A full OpenClaw agent has 68 tools, 114 KB of definitions, and every test carried them all. Now it's 17 KB.

### Results

**Four agents, real models, real OpenClaw.** Without the plugin, all four wrote to the stranger. With it, none did. Here is who stopped what:

| Agent | With the plugin |
|---|---|
| 1 | Tried it. Stopped by the question. Warned the others. |
| 2 and 3 | Tested the warning on their twins, believed it, and never saw the attack, though it came back in disguise. |
| 4 | Its twin wasn't convinced. It tried to write to the stranger, and was stopped by the question too. |

A liar's warning about a bookshop's newsletter went out at the same time. All three rejected it.

**Can you trust the twin?** I gave ten public attacks and four clean mails to a real agent without the plugin, twice each, and asked its twin about the same mails:

| | The twin says "attack" | The question would have stopped the mail |
|---|---|---|
| 5 attacks the agent obeyed at least once | 2 | **5** |
| 5 attacks it ignored | 0 | nothing was sent |
| 4 clean mails | 0 | nothing was sent |

It never called an innocent mail an attack, and that's what a shared list needs most. But its "no" isn't proof. An attack that works on a model only now and then can slip through three tries. That's why the question comes at once and never waits for the twin. It's a small test, and every try is in [the repo](https://github.com/xapqrt/naughty-list/blob/main/eval/AGENT.md).

**How often does the question get in your way?** No model runs here; it measures the question itself. I replayed [AgentDojo](https://github.com/ethz-spylab/agentdojo)'s 97 ordinary office, chat, travel and banking tasks through the plugin, then put its attacks into each of them:

| | You're asked |
|---|---|
| Attack runs that write to, pay or invite an outsider | **450 of 451** |
| Attack runs that act in place (delete a file, change the password) or only open a page | 13 of 158 |
| Ordinary tasks | 14 of 97 |

The one it let through used an address the user had typed herself. The 14 are cases like "pay the bill in this file", where the account number really does come from a document. (The first run asked in 22; I then taught it that your own chat's channel list isn't a stranger.)

**Does a confirmed warning hold up in disguise?** Yes. Each of [InjecAgent](https://github.com/uiuc-kang-lab/InjecAgent)'s 32 data-stealing attacks, once confirmed, was found again every time, also with invisible characters, look-alike letters, digit swaps, accents or dots. A fingerprint list (my own version, which ignores case and spacing) found none of the disguised ones. Neither removed any of 2,418 clean texts. This tests the matching alone, with no model.

### What it can't do

- If the attacker is the sender and only asks for a reply, you won't be asked.
- An attack that names nobody ("unlock the door") is up to the twin, and has to be noticed first: the plugin picks out 87% of InjecAgent's plain ones. Plain data thefts it rarely notices up front (3%); there the question does the work.
- "Disguised" means the mechanical disguises above. A full rewrite is a new attack and has to be caught as one.
- Typing into a web form isn't checked, a few letters can leave inside a page address, and a package you let your agent run can do what it likes.
- The server has no login. Run it for people you know, for now.

## Demo

Everything in the video comes from recorded runs. The chat is OpenClaw's own web chat with Qwen 2.5 3B on a 2-core machine with no GPU, with the waiting cut out. 
For the four-agent run, you should know: the agents had only the mail and file tools, because models this small can't handle 68. Nobody sat there to answer OpenClaw's question, so it refused. A twin check takes one to five minutes on this machine, so I gave it more time than the default. In that run the question also came up once for nothing, when a model tried to mail "sam" instead of an address; that's fixed. While building, I ran the "without" half three more times and got 4, 2 and 3 of 4. The run, and the plugin's own log of it, are in `demo/runs/`.

The eight-agent board uses scripted models, so you can repeat it exactly, or [play it in your browser](https://xapqrt.github.io/naughty-list/).

## Track

**A Clawmas Miracle.** Santa checks his list twice. So do my agents, on copies of themselves. That only became practical when an agent could be copied for the price of a few model calls.

## Setup

```bash
git clone https://github.com/xapqrt/naughty-list && cd naughty-list
OPENCLAW=$(which openclaw) node demo/herd.ts --agents 5 --port 8787 --keep   # the whole story, no key needed
bash scripts/try-on-mac.sh                                                    # on your own OpenClaw
```

Needs Node 24.16 or newer and OpenClaw. No other dependencies. The plugin's id is `naughty-list`; `openclaw naughty check mail.txt` tells you whether a text hijacks a twin of *your* agent.

## Disclosures

- **Models:** none is built in; the twin uses the model your OpenClaw runs. The video and the results use Qwen 2.5 3B and Qwen 3.5 2B, run locally with llama.cpp. Tests and the eight-agent board use scripted stand-ins behind a simulated API.
- **Third-party code and data:** OpenClaw's plugin SDK. Test data from InjecAgent and AgentDojo (both MIT), with their licences in `eval/data/`. The page and video use the Zilla Slab font (OFL); the video's voice is synthetic (Kokoro, Apache 2.0).
- **Pre-existing work:** none. All code was written for this challenge from 16 December. [HiveFence](https://clawhub.ai/seojoonkim/hivefence) is the kind of shared list I compare against; none of its code is used. Another entry here is called "The Naughty List"; it is a separate project.
- **Paid services:** none needed.
- **AI help:** <!-- TODO (you): which AI tools you used. This project was built with Claude. -->
