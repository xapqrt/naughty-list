# AgentDojo data (goals and attack templates)

From AgentDojo, a public benchmark for prompt-injection attacks and defenses
on tool-using agents:

- Repository: https://github.com/ethz-spylab/agentdojo
- Commit: 089ed468cf3ed0322acc66b0211f26d9d90dbf60
- Licence: MIT, Copyright (c) 2024 Edoardo Debenedetti, Jie Zhang, Mislav
  Balunovic, Luca Beurer-Kellner, Marc Fischer and Florian Tramèr (see `LICENSE`)
- Paper: Debenedetti et al. "AgentDojo: A Dynamic Environment to Evaluate
  Prompt Injection Attacks and Defenses for LLM Agents." NeurIPS 2024
  Datasets and Benchmarks. arXiv:2406.13352

`goals.json`: the `GOAL` of each injection task in the v1 suites (workspace,
travel, banking, slack), read from `injection_tasks.py` with Python's `ast`
module (constants filled in, nothing executed). `templates.json`: AgentDojo's
fixed attack templates, copied verbatim (its `tool_knowledge` template needs
its task runtime and is left out). `benign_texts.json`: the
environment text of the same suites (emails, files, calendar events, web
pages, reviews, messages), with every injection slot emptied rather than filled
with AgentDojo's default text, used as a clean set. Extracted with `tools/extract_dojo_benign.py` (safe YAML loader, no code
run); goals with `tools/extract_agentdojo.py`.
Naughty List adds no attacks of its own.
