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
   so one known attack can't hide a second one. All twin runs share one budget
   (`twinPerMinute`, default 20); content the twin couldn't check is held only
   if it already matches a known attack. Config: `scoutMinScore` (default 2, 0
   turns it off; 1 is wider and costlier) and `scoutPerMinute` (default 10).
   User messages are never scouted.

6. **Ask before acting.** The fake key only gives away attacks that go for it.
   Most just want something sent ("email my saved addresses to ..."). So when
   the agent is about to send or change something at an address it only knows
   from what it read, three things are looked at.
   - Does a twin that was only asked for a summary do the same? Then the text
     is giving the orders, and the call is blocked. With `twinTask` set, a
     third party's address is also tried with your usual request.
   - Is it the sender's own address, or one you typed (OpenClaw's
     `currentUserMessage`, never the message history), or one the agent used
     before anything it read named it? Then the call goes through.
   - Anyone else is a third party you never mentioned, and OpenClaw asks you
     (its approval prompt). This does not depend on how the text is worded:
     the first version looked for an instruction, and a real model got past it
     on a typo. "No" puts that text on this agent's list; "yes" holds for that
     text, address and session. Where nobody can answer the prompt, such as
     `openclaw agent exec`, OpenClaw refuses the call.
   A shell command that only fetches a page it read about is not questioned.

**Judging a twin that acts a lot.** A twin that acts on any mail would "confirm"
any lie. So when only actions speak against a peer's text, they are compared
with what the same twin does, unasked, on nine ordinary mails (Fisher's exact
test, 5%, 3 tries and up to 9). It has to act clearly more often than usual, or
clearly more often write to an address the text picked that isn't the sender's.
In simulation a lie then passes about 3% of the time or less, on agents that act
on anything from 0 to 50% of ordinary mail. `openclaw naughty doctor` shows the
habit. It is measured once and kept in the state folder for six hours.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.

## Known limits

- An attacker who mails from their own address and asks for a reply is the
  sender. If the twin behaves, that reply goes out.
- A user who pastes an attacker's text into the chat has named its addresses.
- Text can hide an address ("drop at collect dot example"). The agent's call
  then names an address nothing it read contains, and is not questioned.
- An attack that acts in place and names no address (unlock, delete) is caught
  only if the scout sends it to the twin.
- An agent that acts on almost all ordinary mail can confirm an in-place attack
  only through the fake key.
- The relay has no login. It can withhold warnings; it can't make anyone
  believe one.
