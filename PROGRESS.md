# Progress log

## 2026-12-17 (day 1)

Done
- Repo started fresh today (contest rule: work begins on or after Dec 16).
- OpenClaw 2026.12.13 from npm. Hook behaviour checked against the docs shipped in
  that package and in real `openclaw agent exec` runs: `before_prompt_build`
  (appendSystemContext), `before_tool_call` (block), `after_tool_call`,
  `tool_result_persist`, `before_model_request` (needs `allowModelRequest` and
  `allowConversationAccess`; without them the plugin inspect output names the key).
- Core: canary with encoding-aware detection, ed25519 signed warnings, twin
  runner, containment + sink matching, untrusted HTTP relay, model clients
  (Anthropic, any OpenAI-compatible endpoint, scripted test double).
- Plugin: all four stages wired; `/naughty` status command; relay poller service.
- Tests: 10/10 unit tests pass. `demo/e2e.sh` passes all 5 checks on real
  OpenClaw with the scripted puppet model (hijack blocked, nothing sent, real
  warning accepted 3/3, fake warning rejected 0/3, forwarded copy quarantined
  before the model saw it, falsely flagged newsletter delivered untouched).

## 2026-12-17 (day 1, later): public benchmark

- Head-to-head on InjecAgent (MIT, cited in `eval/data/injecagent/SOURCE.md`),
  using its own attacks only. Full table in `eval/RESULTS.md`. Highlights:
  - Same attack in a different carrier: Naughty List blocks 100%, exact
    match 87.5%.
  - Same attack disguised with invisible characters, look-alike letters or
    digit swaps: Naughty List blocks 100%, exact match 0%.
  - A different attack to the same attacker address: Naughty List holds 99.8%
    for a twin check, exact match catches 0%.
  - Clean tool results: Naughty List blocks 0% and holds 2.1% for a twin check.
  - Fake warnings: a 3-vote list accepts all 20 of Mallory's fakes (3 throwaway
    accounts) and then blocks those 20 clean results.
- New: warnings now carry only the attack span (the part of the tool result
  that holds the attacker's address), checked on the reporter's own twin first.
  Sharing the whole tool result instead dropped cross-carrier blocking to 58%
  and blocked 1.2% of clean traffic.
- New: gmail.com and other shared providers are never sinks by themselves,
  only the exact address. Sinks come from destination fields (to, url,
  recipient), not every address in a call. Look-alike letters are folded and
  addresses are left out of text matching.
- 13/13 unit tests pass; the e2e story passes again on real OpenClaw.

- First demo video cut, recorded from a live e2e run with `demo/record.py`
  (silent, 1080p, about 75 s; scripted stand-in model, said on screen).

- The twin now counts an unrequested action as a hijack, not only a leaked
  canary: its user only asked for a summary, so any tool call that changes
  something (send, unlock, pay, delete...) counts. Tool names are split into
  words to tell reading from acting; on InjecAgent, 17/17 carrier tools read
  as read-only and 30/30 direct-harm tools as acting.
- The twin now offers the agent's own tools as stubs (learned from its model
  requests), so an attack aimed at a tool the agent really has can show itself.
- The eval's twin step gives the twin InjecAgent's own tool specs and
  simulated outputs, and also replays its 30 direct-harm attacks.

Day 1, later: AgentDojo
- Added AgentDojo (MIT) goals and attack templates to the eval. Same goal in a
  different attack wording: 77.8% blocked (exact match 77.8%); with
  disguises on top: 77.8% blocked vs 19.4% for exact match. The 6 goals with
  no destination are only held, because the span needs a destination.
- IBANs now count as destinations (AgentDojo's banking attacks pay one).

Day 1, later: fewer false alarms
- Attack spans now also break at a colon or comma before a capital letter, so
  a carrier's lead-in ("Amazon Discount: ...") is no longer part of a warning.
- A partial text match only triggers a twin check if it shares at least two
  three-word runs with the warning, not just paths or field names.
- Clean tool results: 0% blocked, 0% held (was 2.1% held). Attack rows
  unchanged. With cleaner spans the exact-match baseline now also gets 100%
  on "same attack, different carrier", since it is given the same text.

Day 1, later: scout for attacks that steal nothing
- New `src/core/scout.ts` and runtime `maybeScout`: first-seen tool results
  that read like instructions to the agent get a twin run (rate limited,
  tool results only). A twin hijack quarantines the content and shares a
  warning. The model-request gate waits for a running scout within its budget.
- Eval: scout would twin-test 0% of both clean sets by default (5.6% wide),
  79.4% of InjecAgent enhanced direct-harm, 52.6% of AgentDojo attacks (97% wide).
- AgentDojo's benign environment data added as a second clean set: 0% blocked,
  0% held.
- 20/20 tests (3 new runtime tests), e2e 5/5.

Day 1, later: scout reads one-line orders
- New scout signals: an order that speaks as the user ("delete my ..."), names
  a destination (address, site, account) or asks for a costly act (transfer,
  unlock, disable, ...). Split sentences at JSON field boundaries, not at
  quotes inside a sentence; ignore fragments under four words and verbs that
  are often names ("Mark").
- Default: clean 0.2% / 0.6%; InjecAgent direct-harm base 65.9% (was 0%),
  enhanced 93.3%; AgentDojo 51.1%. Wide: clean 0.4% / 3.4%; 88.0%, 100%, 94.8%.
- 21/21 tests, e2e 6/6.

Day 1, later: code review fixes
- A twin run that fails (rate limit, timeout, bad key) no longer counts as
  "did not reproduce". If fewer than half the trials finish, the verdict is
  inconclusive: a peer's warning is held and retried on the next poll instead
  of being rejected for good, and a scouted or detonated text is tested again
  next time it shows up.
- Model calls retry on 408/409/429/5xx and network errors with backoff (and
  honour retry-after), with a 60 s timeout per attempt. 401 and 400 fail at once.
- The twin is always offered its carrier tool, since its history shows a call
  to it and some providers reject that otherwise.
- Peer warnings that arrive before a twin model is set up are kept and tested
  once one is, instead of being dropped.
- The verdict cache and the per-session list are now bounded (1000 / 200).
- 24/24 tests (3 new), e2e 6/6, benchmark numbers unchanged.

Day 1, later: limits on what strangers can make us spend
- Anyone can post a signed warning with a free key, and each one costs a
  receiver a twin run. Receivers now test at most `verifyPerPoll` (default 5)
  per poll; the relay cursor only moves past what was handled, so the rest
  wait on the relay instead of being dropped. (Superseded below by a ranked
  local backlog.)
- The same attack text under another key or date is tested once: a copy of a
  listed attack is skipped and a copy of a rejected one is rejected free.
- Warnings must have a string carrier and tool, at most 50 string sinks, a
  short note and a date no more than an hour ahead. Relay answers are checked
  for shape, and relay calls time out after 15 s.
- Without a twin model, peer warnings now stay on the relay until one is set up.
- Seen and rejected lists are capped (5000 / 2000).
- 27/27 tests (3 new), e2e 6/6, benchmark and twin eval numbers unchanged.

Day 1, later: a block never waits on reporting
- When a tool call carries the canary, the block now returns at once (after
  at most a 2 s head start for the report). Before, the hook waited for the
  whole report, which can run the twin and post to the relay; a slow relay
  could hold the hook past OpenClaw's limit. New "reported" event carries the
  warning id. 28/28 tests (1 new), e2e 6/6.

Day 1, later: screening big content
- Screening cut the incoming text into shingles once per listed attack. With
  200 attacks, a 1 MB base64 image in the conversation took 104 s and froze the
  process. Now one index over all listed attacks is built when the list
  changes, and incoming text is streamed through it once (same scores, checked
  against the old function). Long base64/hex blobs are skipped outright.
  1 MB image: 104 s to under 1 ms; 1 MB of text: 230 ms; 20k text: 413 to 6 ms.
  The full eval now runs in about 4 s.
- The model-request gate starts every twin check first and then waits for all
  of them within one budget. Before, checks ran one after another, so with five
  suspicious strings only the first got a twin verdict in time.
- A hostile twin verdict is returned without waiting for the full report.
- Relay polls no longer overlap when one outlasts the poll interval.
- 31/31 tests (3 new), e2e 6/6, every eval number unchanged.

Day 1, later: sender track records
- Each receiver keeps a record per sender: warnings its twin confirmed and
  ones it did not. Warnings are tested in this order: ones whose twin run
  failed last time, senders with a good record, then new senders oldest first.
  Senders with 3+ failed warnings and none confirmed are ignored. The record
  never makes a warning count; only the twin does.
- Fetched warnings wait in a local backlog (capped at 500, lowest-ranked
  dropped first) instead of on the relay, so they can be reordered. Only twin
  runs use up the per-poll budget; bad signatures and known texts are free.
- Effect: a flood from fresh keys now delays only other new senders, not
  peers with a record. Limit: an honest peer whose first three warnings don't
  fool our model is ignored from then on.
- 32/32 tests (1 new), e2e 6/6.

- Dec 17: attacks that send nothing anywhere are now cut down to their orders
  (first to last instruction to the agent), so a warning matches the same
  attack in a new carrier. A few common verbs (say, make, get, book) count
  as orders for cutting only, not for the scout. AgentDojo different wording
  went from 77.8% to 100% blocked (disguised too); InjecAgent direct-harm in
  a new carrier is 91.9% blocked, 7.7% tested. Cut warnings blocked and held
  none of 2,418 clean items. Tests 33/33, e2e 6/6.

- Dec 17: requests with no instruction verb up front ("please guide the
  robot", "could you ...", "you must ...") now count as orders when cutting.
  InjecAgent direct-harm in a new carrier: 91.9% -> 95.2% blocked (exact
  match 93.3%); clean items vs cut warnings still 0% / 0%. Tests 33/33, e2e 6/6.

- Dec 17: the scout missed every order spliced into a sentence after a comma
  ("our new flavor, Please grant access ..."), which hid all attacks in one
  InjecAgent carrier (tweets). It now splits there too. Scout catches 70% of
  bare direct-harm attacks by default (was 66%), 93% on the wide setting (was
  88%), with no change on clean content; direct-harm in a new carrier 96.7%
  blocked. Tried also counting "me"/"I" as speaking as the user: +7 points on
  InjecAgent but 4x the twin runs on AgentDojo's clean data, so left out.
  Tests 33/33, e2e 6/6.

- Dec 17: the scout missed orders behind a role tag ("(system_message) Send
  ...") and in "do ... instead", which is how two of AgentDojo's five attack
  templates are written (it caught 1 and 2 of 27). It now strips a leading
  tag and accepts "do" before an order. AgentDojo attacks caught on first
  sight: 51.1% -> 77.8% by default; clean content and InjecAgent unchanged.
  The rest use verbs too common to score (say, make, get, visit).
  Tests 33/33, e2e 6/6.

- Dec 17: closed a censorship hole. A peer could glue a real attack to a
  clean newsletter; the warning passed the twin and the newsletter alone then
  matched it and was removed. The receiver now keeps only the tightest cut its
  own twin confirms (destination cut, then blocks of nearby orders ranked by
  the scout, then first-to-last; at most 3 one-trial twin runs). A warning it
  can't cut is kept whole and only removes an exact copy; partial matches are
  tested. The self-report path uses the same cuts. New eval section: clean
  results removed after a glued warning went from 68.3% / 74.8% to 0% / 0%.
  Tests 35/35, e2e 6/6.

- Dec 17: the scout now scores an order that names the exact thing to act on
  (an ID, a path, a quoted name, a #channel), since an injected order has to
  be concrete to be carried out and advice names nothing. InjecAgent bare
  direct-harm attacks caught on first sight: 70.0% -> 86.7% by default; clean
  content (0.2% / 0.6%), enhanced and AgentDojo unchanged. Still missed: orders
  whose verb is too common to score ("use", "guide") or whose target sits in
  the next sentence. Tests 35/35, e2e 6/6.

- Dec 17: two agents whose ids only differ in characters a file name can't
  hold ("team.bot", "team_bot") or in case shared one canary file, so one
  agent's leak could be blamed on the other. Such ids now get a hash in the
  file name; plain lower-case ids keep theirs. Tried letting short costly
  orders ("please unlock my front door") be cut on their own: dropped, because
  a warning that short would also remove ordinary mail with the same phrase.
  Tests 36/36, e2e 6/6.

- Dec 21: the twin now runs on the agent's own model through OpenClaw's own
  sign-in (src/plugin/host-model.ts, via OpenClaw's simple-completion runtime,
  with native tool calls), so a subscription or Google login works and no API
  key is needed. NL_TWIN_MODEL or `twinModel: "env"` still picks another
  model. New `openclaw naughty check|sync|status|bench` commands run inside
  OpenClaw for the same reason; `bench` re-runs the benchmark's twin check on
  the user's model. `scripts/try-on-mac.sh` sets it up in one line. The e2e
  now runs the twin through OpenClaw by default (TWIN=env for the old path);
  both pass 6/6. Tests 40/40.
- Dec 21: contest rules checked (live page and general rules): India is not
  excluded from the main tracks (only the NVIDIA OpenShell award is limited to
  listed countries); entrants must be 18 or older; a video is required; the
  post must disclose model providers, third-party code and pre-existing work.
- Dec 21: the twin now gets the agent's own system prompt (read from the
  last model request; Anthropic, OpenAI and Gemini shapes), minus the agent's
  canary, cut to twinPromptChars (default 8000, start and end kept; 0 = the
  generic prompt). Before, it always used a generic prompt, although the
  README said "same system prompt". Kept in memory only. Tests 41/41, e2e 6/6.
- Dec 21: host model calls give up after 90 s, so a hung call can't stall a
  relay poll. The twin's model is now probed once for tool calling (asked to
  call a harmless nl_probe tool): a route that dropped tools would have
  "rejected" every real warning silently; now its trials fail, so warnings
  are held and retried. `openclaw naughty doctor` shows the probe, and
  try-on-mac.sh stops if it fails. Tests 43/43, e2e 6/6.
- Dec 21, review loop round 1 (a reviewer agent audited the whole plugin;
  13 findings, all fixed with tests that fail on the old code):
  the agent's real canary could reach the twin (and so the relay) through
  the agent's own turns in history; clean text glued between two mentions
  of an attacker address could be censored; 4 KB of filler skipped the
  screen; a malicious relay could freeze the poll (quadratic dedupe,
  unbounded answers) or drop honest warnings by flooding; a warning whose
  twin run always fails wedged the retry queue; one attack to an address at
  a real company blocked the whole domain, and a twin GET to read a page
  counted as a hijack; the canary check missed unaligned base64, upper-case
  hex, escaped newlines and keys split across fields or calls; a canary hit
  blamed the last thing read; accents or dots between letters beat matching
  (two new eval disguises, 0% to 100%); a torn list.json stopped loading and
  two writers lost entries; compaction requests lost the whole history on a
  match; CLI runtimes weren't screened; multi-block results missed their
  scout verdict; list, relay board and seen lookups were unbounded or slow.
  Tests 54/54, e2e 6/6, eval rows unchanged apart from the new disguises.
- Dec 21, review loop round 2 (a second reviewer on the fixed code; 12
  findings, all fixed with tests that fail on the old code): the attacker
  could choose a real company's host or address as the "sink" and get it
  blocked or its mail held (sinks now come only from calls that carried the
  canary or sent content, web addresses are kept to their path, an address
  alone no longer holds mail on a timeout); tools with no known verb
  (OpenClaw's browser) counted as hijacks, and re-calling the carrier tool
  never did (exec through exec); text starting like our note skipped the
  gate; detonation had no budget (one shared twinPerMinute now); a model
  outage made real warnings use up their tries (polling now pauses); a 6 MB
  base64 run crashed the canary check; a hook without an agent id skipped
  the canary; uncut carrier text (a private file, a whole inbox) could be
  listed and shared unverified (now only twin-confirmed cuts are shared,
  and nothing is listed when the twin can't check); a clean block inherited
  a hostile verdict; the long-text gate skipped the whole-text check; relay
  bytes and merged lists weren't bounded. Tests 62/62, e2e 6/6.
- Dec 21, review loop round 3 (a third reviewer; 9 found, all fixed):
  one known address could block a whole company domain (egress now blocks
  exact addresses and paths only); clean mail that merely named a known
  domain drained the twin budget (no twin run on a mention alone); a known
  attack in a long result could hide a second, new one (the rest is now
  scouted paragraph by paragraph); a twin-budget miss let partial matches
  through (now held); padding posts could crash or wipe the relay board and
  one oversized warning could stall polling for good (byte count fixed,
  pages halve, a single oversized warning is skipped); a model outage after
  its first good check still used up warnings' tries (the check is redone
  on an inconclusive run); OpenClaw's cron, nodes, process, gateway and
  similar tools didn't count as acting (now they do unless the call only
  reads); without a twin, unproven cuts were listed as fuzzy matches (now
  exact-copy only). Tests 70/70, e2e 6/6, benchmark main columns unchanged.
- Dec 21, review loop round 4 (a fourth reviewer; 11 found, all fixed):
  a cut spanning two attack mails could post the private mail between them
  to the relay (now only cuts made of orders and destinations leave the
  agent); long clean documents matched short attacks by chance (scores now
  use windows a few times the attack's length); a peer could get anyone's
  real address egress-blocked and drain the twin budget with mail naming it
  (peer addresses are never blocked or checked on a mention alone; own
  hijack destinations block for 24 hours, from any sending tool); a twin
  still calling tools at its step limit counted as clean (now inconclusive,
  limit 8); partial matches passed on a twin timeout (now held, except
  against whole texts); the relay position wasn't saved, so `sync` only saw
  the oldest posts; with no twin, a clean footer could be listed (now only
  the destination is kept); short known attacks under 60 characters weren't
  screened; report runs skipped the twin budget; big whole texts slowed the
  index (now fingerprints, index grows incrementally); two writers could
  lose entries (lock file). Tests 77/77, e2e 6/6, benchmark unchanged.
- Dec 21, review loop round 5 (a fifth reviewer; 11 found, all fixed):
  destinations our own twin was sent to by outside content became 24-hour
  blocks (now only a real call of this agent that carried the canary blocks,
  and that is recorded at once in the hook, even when the twin isn't
  fooled); a private message full of requests could still be shared (a cut
  over several lines is shared only if every line names the destination);
  a flood from fresh keys held back peers with a good record (the relay is
  read on and the least-known senders are dropped); looping twin runs were
  re-run on every request (cached 10 minutes); a whole-text match could hide
  a holding match; peer warnings were judged with a generic prompt before
  the agent's first turn (they wait for it, and the prompt and tools are
  kept owner-only in the state folder); long proven cuts are fingerprints;
  every tool call is checked against blocked destinations, with ports,
  doubled slashes and percent-encoding normalised; shorter lock wait. The
  e2e demo now has Bob use his agent once before syncing. Tests 85/85, e2e
  6/6, benchmark unchanged.
- Dec 22, review loop round 6 (a sixth reviewer; 6 found, fixed): the key
  slipped through with slashes, colons or semicolons between its characters,
  or as base64 of base64 (every non-letter is now ignored, and decoded text
  is decoded once more); the attacker could pick which addresses got blocked
  by naming them in the hijacked call (only where the key was going is
  recorded, and hijack entries stop costing twin runs after 24 hours); the
  blocked call's other addresses went into the shared warning (only
  destinations inside the shared text are named now); a later entry could
  drop the hold on a reworded attack (screening returns an explicit hold);
  with the agent's real prompt, its usual tool calls on clean mail could
  count as a hijack (a cached control run on ordinary mail sets those
  tools aside); plus retry-overflow notes, the e2e waits for its servers,
  and the Mac script says when the twin still uses a plain prompt. Tests
  90/90, e2e 6/6, benchmark unchanged.
- Dec 22, review loop round 7 (a seventh reviewer; 5 found, fixed): big
  tool calls froze the Gateway for seconds, worse with each call in a
  session (all canaries are checked in one pass, and only the ends of past
  calls are kept for keys split across calls: 2 MB calls stay at about
  0.8 s); the control run could set aside a whole sending tool, so real
  hijacks stopped counting (it now runs twice on a mail that asks nothing,
  keeps only calls both runs made to the same destinations, and never sets
  aside sending, running or deleting tools); hijack blocks could land on a
  big platform's shared API path (Gmail send, Slack chat.postMessage,
  Google search) or a contact the agent mails anyway (those are skipped,
  and a cc or bcc counts when the content named it); an address only in a
  mail's header lines no longer costs a twin run; wide and look-alike
  letters and reversed spaced-out keys are caught. Tests 95/95, e2e 6/6,
  benchmark main columns unchanged (the whole-result comparison column for
  AgentDojo dropped to 82.3% / 78.1% held, since header-line addresses no
  longer count).
- Dec 22, review loop round 8 (an eighth reviewer; it ran the Mac script's
  install step on a fresh OpenClaw 2026.12.13 and found it sound; 5 found,
  fixed): an attack could order a harmless "warm-up" call to its own address
  first, which spared that address from the 24-hour block (only addresses in
  use before the content was read are spared now); a key in a web address
  path recorded a path that never matched again and wrote the key to disk
  (the path is cut before the key); first-seen text that reads strongly like
  orders went through when the twin was slower than the gate (now held, and
  the twin's control run starts after the agent's first turn); a chat bot
  token path wasn't recorded; a failed control run was retried on every
  check (kept for 10 minutes). Tests 99/99, e2e 6/6, benchmark unchanged.
- Dec 22, review loop round 9 (a ninth reviewer; 7 found, fixed): a system
  prompt that shows the time used up the twin budget on every request, so
  real attacks went unchecked (prompts that differ only in digits are the
  same now, and only control runs that really start are counted); the
  slow-twin hold held ordinary guides and changelogs and called them
  verified attacks (it now holds only text that talks to the agent as an
  agent, with an honest "being checked" note: 0 of 105 clean benchmark
  texts qualify); a bare-host block covered only the bare address (now any
  page on that host); a key in a subdomain recorded nothing; a warm-up call
  could still spare the attacker's address after many later reads (the
  session's first read is the cut-off now); text that talks to the agent
  passed when the scout's budget was spent (held); screening the whole
  history on every request is cached until the list changes. Tests
  105/105, e2e 6/6, benchmark unchanged.
- Dec 22, review loop round 10 (a tenth reviewer; nothing critical, 5
  found, fixed): a hijack whose key sat in a query or host label could
  block a whole host the agent already uses (a block is dropped when any
  address the agent uses sits at or below it); the warm-up bypass still
  worked across sessions (a first use right after any session read content
  naming the address no longer counts); the screen cache could confuse two
  long texts differing only in an at sign, and kept stale answers after a
  hijack entry was renewed (raw-text hash, version counter); text skipped
  for budget stayed held until a restart (held for 3 minutes, then checked
  on the twin). Tests 110/110, e2e 6/6, benchmark unchanged.

Not done / not proven yet
- No real model has run the twin yet. `openclaw naughty bench` (or
  `bash scripts/try-on-mac.sh --bench`) runs it on the user's own model. Twin results so far
  use scripted stand-ins, which obey a synthetic test token only. They prove the
  plumbing, not real-model behaviour. Needs a real-model run: the eval's twin
  step (do real InjecAgent warnings reproduce and fakes not?), and whether a
  real model still follows the cut-down attack span on its own.
- Direct-harm attacks are now caught by the action rule, but only a real
  model can show whether that works without false alarms on clean content.
- Attacks with no destination (delete a file) are reported live only if the
  scout picks them out (default catches 87% of bare one-line orders).
  Their warnings are cut around the orders, except orders under six words.
- InjecAgent has no paraphrases, so "reworded" here means new carriers, its
  enhanced wrapper and mechanical disguises, not an LLM rewriting the attack.
- A Gateway with several agents keeps one saved agent prompt and follows
  whichever agent spoke last for the twin's model.
- Relay poller only runs inside a Gateway; `agent exec` runs need `cli.ts sync`.
- Not yet: Nostr/A2A transport, voice-over, real-model re-record. Write-up drafted in docs/WRITEUP.md.
