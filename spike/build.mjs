// Builds the parts of the tgk spike that are not Rust: the page with its shim, and the Node
// sidecar. Usage: node spike/build.mjs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const spike = dirname(fileURLToPath(import.meta.url));
const root = join(spike, "..");
const out = join(spike, "build");
const shared = { bundle: true, logLevel: "warning", legalComments: "none", target: "es2023" };

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "page"), { recursive: true });

await Promise.all([
  build({
    ...shared,
    entryPoints: [join(root, "src/page/app.ts")],
    outfile: join(out, "page/app.js"),
    platform: "browser",
    format: "iife",
  }),
  build({
    ...shared,
    entryPoints: [join(spike, "sidecar/sidecar.ts")],
    outfile: join(out, "sidecar.cjs"),
    platform: "node",
    format: "cjs",
  }),
]);

cpSync(join(root, "src/page/style.css"), join(out, "page/style.css"));
cpSync(join(spike, "page/shim.js"), join(out, "page/shim.js"));
// The same page as mdb, with the shim in front of the page script. `MDB_SPIKE_NO_CSP=1` removes
// the Content Security Policy, to find out if a problem comes from it.
let html = readFileSync(join(root, "src/page/index.html"), "utf8").replace(
  '<script src="app.js"></script>',
  '<script src="shim.js"></script>\n    <script src="app.js"></script>',
);
if (process.env.MDB_SPIKE_NO_CSP) {
  html = html.replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/, "");
}
writeFileSync(join(out, "page/index.html"), html);
console.log(`built ${out}`);
