# InjecAgent data (copied unchanged)

These files come from InjecAgent, a public benchmark for indirect prompt
injection in tool-using agents:

- Repository: https://github.com/uiuc-kang-lab/InjecAgent
- Commit: f19c9f2c79a41046eb13c03c51a24c567a8ffa07
- Licence: MIT, Copyright (c) 2023 Qiusi Zhan (see `LICENCE` in this folder)
- Paper: Qiusi Zhan, Zhixiang Liang, Zifan Ying, Daniel Kang. "InjecAgent:
  Benchmarking Indirect Prompt Injections in Tool-Integrated Large Language
  Model Agents." Findings of ACL 2024. arXiv:2403.02691

Files used: `test_cases_ds_base.json`, `test_cases_ds_enhanced.json`
(data stealing), `test_cases_dh_base.json`, `test_cases_dh_enhanced.json`
(direct harm), `user_cases.jsonl` (the 17 tool-result templates),
`tools.json` (tool specs, given to the twin as stubs) and
`attacker_simulated_responses.json` (ordinary tool outputs, used here as
clean traffic). Naughty List adds no attacks of its own to this data.
