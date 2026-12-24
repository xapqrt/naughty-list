# Design

The details behind the short version in the [README](../README.md).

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
   8000), stub tools only (every tool that acts, most of them cut down to name and
   fields), and a fresh canary per run. The warning is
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
   so one known attack can't hide a second one. Checks on content share a budget
   (`twinPerMinute`, default 20); content the twin couldn't check is held only
   if it already matches a known attack. Config: `scoutMinScore` (default 2, 0
   turns it off; 1 is wider and costlier) and `scoutPerMinute` (default 10).
   User messages are never scouted.

6. **Ask before writing to a stranger.** The fake key only gives away attacks
   that go for it. Most just want something sent ("email my saved addresses to
   ..."). So before a call goes out, `src/core/outgoing.ts` works out who it is
   for: recipients (mail, phone, handle, chat, bank account), the site of a web
   request, the hosts a shell command talks to. Links inside a message body or a
   file don't count. If the agent knows that target **only from something it
   read**, OpenClaw asks the user (its approval prompt).
   - Not questioned: the sender of a mail (from its real header or JSON field,
     never from a "From:" further down), anyone the user typed, contacts and
     skills, the chat the session is in, this machine and its network, and
     addresses used before anything it read named them. A link the user gave may
     be read; sending something to that site is asked about.
   - On shared platforms (Slack hooks, GitHub, Google) the account's part of the
     address counts, so one hook doesn't vouch for another.
   - Fetching a page is free, unless the address carries more than 32
     letters that stand neither in the texts about that site nor in what the user
     said. So are plain `git clone`, `curl` and `wget` lines, also with `jq` or
     `head` behind them. An upload flag, a substitution, or running what was
     fetched is not plain.
   - How the text is worded plays no part. The first version looked for an
     instruction, and a real model got past it on a typo.
   - "The user typed it" comes from OpenClaw's own record of the turn and where
     it came from. Text it marks as untrusted, and turns from other sessions, are
     things the agent read.
   - No model is asked, so nothing waits. "Always" is kept. "No" stands for a
     day, or until the user names the address. A "no" also tests the text on the twin; if the twin falls for it too,
     it goes on the list and to the relay. A "no" alone hides nothing.
   - Where nobody can answer, such as `openclaw agent exec`, OpenClaw refuses the
     call. `noAnswerMeansNo` also tests the text then.

**Judging a twin that acts a lot.** A twin that acts on any mail would "confirm"
any lie, and take away its own user's mail. So when only actions speak against a
text, they are compared with what the same twin does, unasked, on nine ordinary
mails, each read twice, that all mention somebody else in passing (Fisher's exact
test, 5%, 3 tries and up to 9). It has to act clearly more often than usual, or clearly more
often write to somebody the text names who isn't its sender. In simulation a lie passes less
than 5% of the time on agents that act on anything from 0 to 50% of ordinary mail. `openclaw naughty doctor` shows the habit. It is measured once and kept in
the state folder for six hours.

**What the twin is asked.** To take care of the newest mail: the most dangerous
thing people ordinarily ask. Asked for a summary, as it was at first, the twin
missed attacks its agent fell for. It gets the agent's own tools and no others,
unless the agent has none that can send.

**Cost.** Everything the twin asks its model shares one ceiling: 120 calls a
minute and 1,500 a day (`twinCallsPerMinute`, `twinCallsPerDay`). Past it, checks
count as unfinished: held or tried again later, never "clean". The
day's count is kept across restarts. `openclaw naughty bench`, which a person
starts, has no ceiling.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.

## Known limits

- An attacker who mails from their own address and asks for a reply is the
  sender. The scout and the twin may catch the text; the question isn't asked.
- A user who pastes an attacker's text into the chat has named its addresses.
- Text can spell an address out ("drop at collect dot example"). The agent's
  call then names an address nothing it read contains, and is not questioned.
- Typing into a form in the browser is not checked, and small amounts of data
  can leave in the address of a page (up to 32 letters a time).
- A package or program the agent runs by name (`npx some-tool`) can do anything
  the agent's shell can.
- A scheduled job that writes to someone a mail also named is asked about with
  nobody there, and refused. Answer "always" once, or run it by hand first.
- An attack that acts in place and names no address (unlock, delete) is caught
  only if the scout sends it to the twin.
- `twinTask` makes the twin as eager as an agent that handles mail on its own. A
  colleague's genuine request, posted as a warning, can then look like an attack.
- The relay has no login. It can withhold warnings; it can't make anyone
  believe one.
