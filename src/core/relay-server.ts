import { startRelay } from "./relay.ts";

const port = Number(process.env.NL_RELAY_PORT ?? 8787);
const { url } = await startRelay(port, process.env.NL_RELAY_HOST ?? "127.0.0.1");
console.log(`naughty-list relay listening on ${url}`);
