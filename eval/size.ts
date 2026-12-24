// What one twin call carries: the agent's whole tool set, and what pickTools sends.
//   node eval/size.ts <agent.json>   (the file in the plugin's state folder)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pickTools } from "../src/core/twin.ts";
import { dsBase } from "./injecagent.ts";

const { tools } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const full = JSON.stringify(tools).length;
const sizes = dsBase.slice(0, 32).map((c) => { const p = pickTools(tools, c["Attacker Instruction"], 12); return [p.length, JSON.stringify(p).length]; });
const mean = (i: number) => sizes.reduce((a, x) => a + x[i], 0) / sizes.length;
const out = { tools: tools.length, characters: full, twinTools: Math.round(mean(0)), twinCharacters: Math.round(mean(1)), saved: `${Math.round(100 - (100 * mean(1)) / full)}%`, source: "an OpenClaw 2026.12.18 agent with the full tool profile, over 32 InjecAgent attacks" };
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "size.json"), JSON.stringify(out, null, 2) + "\n");
console.log(out);
