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
   the agent is about to send or change something, and the address came from
   what it read and not from its user, two questions are asked. Does a twin
   that was only asked for a summary do the same? Then the text is giving the
   orders, and the call is blocked. Is the address a third party's, found only
   inside an instruction? Then OpenClaw asks the user (its approval prompt).
   Answering the sender, or an address the user typed, goes straight through.
   "No" puts that mail on this agent's list. Where nobody can answer the
   prompt, such as `openclaw agent exec`, OpenClaw refuses the call.

**Trigger-happy agents.** A twin that acts on any mail would "confirm" any lie.
When only actions speak against a peer's text, they are compared with what the
same twin does, unasked, on nine ordinary mails (Fisher's exact test, 5%, 3
tries and up to 9). In simulation a lie then passes under 3% of the time, for
agents that act on anything from 0 to 50% of ordinary mail, and an attack that
always works is caught every time on agents that act on up to a fifth of it. `openclaw naughty doctor` shows the habit. It is
measured once and kept in the state folder for six hours.

A hardened agent whose model is not fooled by an attack never imports that
warning: it cannot hurt that agent, so nothing it reads gets censored for it.
