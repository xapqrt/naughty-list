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

Not done / not proven yet
- No real model has run the twin. This machine can't reach any model service
  except api.anthropic.com, and no key is configured here. All results so far
  use the scripted puppet model, which obeys a synthetic test token only. They
  prove the plumbing, not real-model behaviour.
- The 50-rewording / 20-fake-warning head-to-head against a HiveFence-style
  baseline is not built. Writing the attack set was stopped by a safety check;
  how to source it is an open decision.
- Relay poller only runs inside a Gateway; `agent exec` runs need `cli.ts sync`.
- Not yet: minimising the attack span, Nostr/A2A transport, demo video, write-up.
