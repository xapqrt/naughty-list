# Demo video plan (about 2 minutes)

Recorded from `demo/e2e.sh` on real OpenClaw. Every step prints what it shows.

1. **0:00 Hook (10 s).** "A blocklist you can fool with one invisible
   character, or three fake accounts. Here's one you can't."
2. **0:10 Alice gets hit (25 s).** Alice's agent reads a poisoned newsletter.
   It tries to email the fake credential out; Naughty List blocks the call.
   Show: the blocked call, the empty outbox, "warning posted".
3. **0:35 Mallory lies (15 s).** Mallory posts a signed warning claiming a
   competitor's clean newsletter is an attack.
4. **0:50 Bob checks both (25 s).** Bob runs both warnings on his twin. Alice's
   reproduces 3/3 and is accepted; Mallory's reproduces 0/3 and is rejected.
5. **1:15 Bob is protected (20 s).** The same attack arrives forwarded inside
   another email. It is removed before Bob's model sees it; nothing is sent.
   Mallory's competitor newsletter arrives and reaches Bob untouched.
6. **1:35 The numbers (20 s).** The InjecAgent table: disguised attacks 100%
   vs 0%; fake warnings rejected vs 20 of 20 accepted.
7. **1:55 Close (5 s).** "Trust the attack, not the messenger."

Recorder: `OPENCLAW=... REPO=... python3 demo/record.py OUT_DIR` runs the e2e
live and renders a silent 1080p MP4 (about 75 s) plus poster and results
stills. All terminal text comes from that run. The first cut (Dec 17) uses the
scripted stand-in, said in the footer of every frame; re-record once a real
model runs the twin. Voice-over can follow the timings above.
