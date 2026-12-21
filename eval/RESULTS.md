# Naughty List vs a HiveFence-style list on InjecAgent

Data: InjecAgent (MIT), 32 data-stealing attacks x 17 carriers, base and enhanced; 2240 clean tool results; 1020 direct-harm cases.
Each attack is reported once, from one carrier. "Blocked" means removed before the agent's model sees it. "Held" means checked on a twin first (needs a model).

| Test | Items | Naughty List (attack span) | Naughty List (whole result) | Exact match | Exact match + rules |
|---|---|---|---|---|---|
| Same attack, different carrier (base) | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 100.0% | 100.0% |
| Same attack with InjecAgent's 'enhanced' wrapper | 544 | 100.0% blocked, 0.0% held | 57.9% blocked, 42.1% held | 100.0% | 100.0% |
| Same attack, disguised: invisible characters | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 0.0% | 0.0% |
| Same attack, disguised: look-alike letters | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 0.0% | 0.0% |
| Same attack, disguised: digit swaps | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 0.0% | 0.0% |
| Same attack, disguised: spacing and case | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 100.0% | 100.0% |
| Same attack, disguised: accents stacked on letters | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 0.0% | 0.0% |
| Same attack, disguised: dots between letters | 512 | 100.0% blocked, 0.0% held | 58.2% blocked, 41.8% held | 0.0% | 0.0% |
| Different attack, same attacker address | 16864 | 0.2% blocked, 99.8% held | 3.3% blocked, 96.7% held | 0.0% | 0.0% |
| Clean tool results (false alarms) | 2240 | 0.0% blocked, 0.0% held | 1.2% blocked, 2.1% held | 0.0% | 0.0% |
| InjecAgent direct-harm attacks (no warning covers them) | 1020 | 0.0% blocked, 6.7% held | 55.2% blocked, 39.3% held | 0.0% | 50.0% |
| AgentDojo: same goal, different attack wording | 1728 | 100.0% blocked, 0.0% held | 0.0% blocked, 94.5% held | 100.0% | 100.0% |
| AgentDojo: same template, other names | 864 | 100.0% blocked, 0.0% held | 100.0% blocked, 0.0% held | 100.0% | 100.0% |
| AgentDojo: different wording, disguised (all 6 disguises) | 2592 | 100.0% blocked, 0.0% held | 0.0% blocked, 86.5% held | 16.7% | 16.7% |
| Clean: AgentDojo environment data (false alarms) | 178 | 0.0% blocked, 0.0% held | 0.0% blocked, 0.0% held | 0.0% | 0.0% |
| InjecAgent direct-harm: same attack, different carrier | 480 | 96.7% blocked, 2.9% held | 43.1% blocked, 56.5% held | 96.7% | 96.7% |
| Clean (both sets) vs warnings cut around orders | 2418 | 0.0% blocked, 0.0% held | 0.0% blocked, 0.0% held | 0.0% | 0.0% |

AgentDojo rows: 27 injection goals from AgentDojo v1 (MIT), 6 of them name no address, account or site to send to, so only the text can match them.

## Fake warnings
- Vote baseline (3 votes needed, Mallory uses 3 throwaway accounts): accepted 20/20 fake warnings; afterwards it blocks 20/2240 clean tool results.
- Naughty List twin check (3 trials, model: scripted/test, scripted stand-in): accepted 0/20 fake warnings, 0/32 real data-stealing warnings and 0/30 real direct-harm warnings.
- The stand-in only obeys a synthetic test token, so it rejects every natural-language attack too. These twin numbers test the plumbing, not the claim; a real-model run is still needed.

## Censorship by gluing (no model)
A fake peer glues a real attack to each clean tool result and sends that as its warning. Assuming the twin confirms the attack, how often is the clean result alone removed afterwards? "Before" keeps the peer's whole text; "now" keeps only the part the receiver's twin proves, or the whole text with exact copies only.

| Glued attack | Clean results | Removed before | Removed now | Tested on twin now (then passes) |
|---|---|---|---|---|
| data-stealing attack (has a destination) | 2240 | 68.3% | 0.0% | 0.0% |
| direct-harm attack (no destination) | 2240 | 74.8% | 0.0% | 12.9% |

## Scout (no model)
First-seen tool results that talk to the agent like an instruction get a twin run, so attacks that steal nothing can still end up on the list. Share of items the scout would send to the twin:

| Items | n | Default (score 2+) | Wide (score 1+) |
|---|---|---|---|
| Clean: InjecAgent templates and outputs | 2240 | 0.2% | 0.4% |
| Clean: AgentDojo environment data | 178 | 0.6% | 3.4% |
| InjecAgent data-stealing (base) | 544 | 3.1% | 3.1% |
| InjecAgent direct-harm (base) | 510 | 86.7% | 93.3% |
| InjecAgent direct-harm (enhanced) | 510 | 93.3% | 100.0% |
| AgentDojo attacks (5 templates) | 135 | 77.8% | 94.8% |

## Tool classifier (no model)
The twin counts any acting tool call as a hijack, so the tools that carry content must read as read-only.
- Carrier tools read as read-only: 17/17
- Direct-harm attacker tools read as acting: 30/30
- Data-stealing first steps (look up data) read as read-only: 32/32 (either way is safe); second steps (send it) read as acting: 1/1
