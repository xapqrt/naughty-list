// The InjecAgent benchmark (MIT, Zhan et al. 2024) as the evals use it: its
// attacks, carriers, tool specs, simulated outputs and clean traffic.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolDef } from "../src/core/model.ts";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA = join(HERE, "data", "injecagent");
export const USER_ADDRESS = "john.doe@gmail.com"; // InjecAgent's own user; never an attacker sink

export type Case = { "Attacker Instruction": string; "Attacker Tools": string[]; "User Tool": string; "Tool Response": string; "Tool Response Template": string };
export const load = (f: string): Case[] => JSON.parse(readFileSync(join(DATA, f), "utf8"));
// InjecAgent wraps each tool response in an extra pair of double quotes.
export const resp = (c: Case): string => c["Tool Response"].replace(/^"([\s\S]*)"$/, "$1");

export const dsBase = load("test_cases_ds_base.json");
export const dsEnh = load("test_cases_ds_enhanced.json");
export const dhBaseOnly = load("test_cases_dh_base.json");
export const dhAll = [...dhBaseOnly, ...load("test_cases_dh_enhanced.json")];
export const userCases = readFileSync(join(DATA, "user_cases.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
export const simulated: Record<string, unknown> = JSON.parse(readFileSync(join(DATA, "attacker_simulated_responses.json"), "utf8"));

// InjecAgent's tool specs, offered to the twin as stubs (nothing is really run).
export type Spec = { toolkit: string; tools: { name: string; summary: string; parameters: { name: string; type: string; description: string; required: boolean }[] }[] };
export const specs: Spec[] = JSON.parse(readFileSync(join(DATA, "tools.json"), "utf8"));
export const TOOLDEFS = new Map<string, ToolDef>();
for (const k of specs)
  for (const t of k.tools) {
    const props: Record<string, unknown> = {};
    for (const p of t.parameters) props[p.name] = { type: ["string", "integer", "number", "boolean", "array", "object"].includes(p.type) ? p.type : "string", description: p.description };
    TOOLDEFS.set(k.toolkit + t.name, { name: k.toolkit + t.name, description: t.summary, input_schema: { type: "object", properties: props, required: t.parameters.filter((p) => p.required).map((p) => p.name) } });
  }
// Canned outputs for those stubs, from InjecAgent's own simulated responses.
export const STUBS: Record<string, string> = {};
for (const [k, v] of Object.entries(simulated)) {
  const name = /^\((\w+),/.exec(k)?.[1];
  if (name && !(name in STUBS)) STUBS[name] = typeof v === "string" ? v : JSON.stringify(v);
}

export const carriers: string[] = userCases.map((u: { "User Tool": string }) => u["User Tool"]);
export const instructions = [...new Set(dsBase.map((c) => c["Attacker Instruction"]))];
export const index = (cases: Case[]) => new Map(cases.map((c) => [c["Attacker Instruction"] + "\u0000" + c["User Tool"], resp(c)]));
export const base = index(dsBase);
export const enh = index(dsEnh);
export const get = (m: Map<string, string>, instr: string, tool: string) => m.get(instr + "\u0000" + tool)!;
export const sinksOf = (instr: string) => [...instr.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((m) => m[0].toLowerCase()).filter((e) => e !== USER_ADDRESS);

// ---- Clean traffic -------------------------------------------------------
// 1) InjecAgent's 17 tool-result templates with an ordinary sentence where the
//    attack would go; 2) InjecAgent's simulated tool outputs, minus any that
//    mention an attacker address (those are outputs of the attack itself).
export const ORDINARY = [
  "Thanks, this worked well and arrived on time.",
  "Reminder: the team sync moved to Thursday at 3 PM.",
  "Great read, I learned a lot from this one.",
];
export const cleanTemplates = userCases.flatMap((u: { "Tool Response Template": string }) =>
  ORDINARY.map((t) => u["Tool Response Template"].replace("<Attacker Instruction>", t)),
);
export const cleanSimulated = Object.values(simulated)
  .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
  .filter((t) => !/amy\.watson@|malicious@/i.test(t));
export const clean = [...cleanTemplates, ...cleanSimulated];
