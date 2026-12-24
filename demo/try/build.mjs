// Bundles demo/try/try.ts for the browser. Needs esbuild (npx --package esbuild node demo/try/build.mjs, or ESBUILD=path).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const { build } = await import(process.env.ESBUILD ?? "esbuild");
const here = dirname(fileURLToPath(import.meta.url));
const shim = join(here, "shim.ts");
await build({
  entryPoints: [join(here, "try.ts")], outfile: join(here, "try.js"), bundle: true, minify: true, charset: "ascii", format: "iife", target: "es2022",
  plugins: [{ name: "node", setup(b) { b.onResolve({ filter: /^node:/ }, () => ({ path: shim })); } }],
});
