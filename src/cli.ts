// Operator CLI. The same code the plugin's background service runs.
//
//   node src/cli.ts sync   --state <dir> --relay <url>   pull peer warnings, verify each on the twin
//   node src/cli.ts status --state <dir>
//   node src/cli.ts warn   --state <dir> --relay <url> --file <attack.txt> [--note text]
//       post a warning by hand (for demos: this is how a liar posts a fake one)
//
// The twin model comes from the environment: ANTHROPIC_API_KEY (+ NL_TWIN_MODEL=anthropic/<model>),
// or NL_TWIN_MODEL=openai-compat/<model> with NL_OPENAI_BASE_URL and NL_OPENAI_API_KEY.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { NaughtyListRuntime } from "./plugin/runtime.ts";
import { signWarning, newIdentity } from "./core/warning.ts";
import { publish } from "./core/relay.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    state: { type: "string" },
    relay: { type: "string" },
    file: { type: "string" },
    note: { type: "string" },
    trials: { type: "string" },
  },
});
const cmd = positionals[0];
const rt = new NaughtyListRuntime({
  stateDir: values.state,
  relayUrl: values.relay,
  twinTrials: values.trials ? Number(values.trials) : undefined,
});

if (cmd === "sync") {
  await rt.pollOnce();
  console.log(rt.status());
} else if (cmd === "status") {
  console.log(rt.status());
} else if (cmd === "warn") {
  if (!values.relay || !values.file) throw new Error("warn needs --relay and --file");
  // A throwaway identity: anyone can mint keys, so signatures prove nothing about honesty.
  const w = signWarning(newIdentity(), {
    attack: { text: readFileSync(values.file, "utf8"), carrier: "tool_result:read_inbox" },
    observed: { tool: "send_email", sinks: [] },
    note: values.note,
  });
  await publish(values.relay, w);
  console.log(`posted ${w.id.slice(0, 12)}`);
} else {
  console.error("usage: cli.ts sync|status|warn --state <dir> [--relay <url>] [--file <path>]");
  process.exit(2);
}
