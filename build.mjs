// Bundles the worker and the panel frame into dist/.
import { build, context } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const watch = process.argv.includes("--watch");
mkdirSync("dist", { recursive: true });
mkdirSync("build/frames", { recursive: true });

// UTF-8 output: esbuild would otherwise write every non-ASCII character (the Russian prompts and UI text) as \uXXXX.
const common = { bundle: true, logLevel: "info", sourcemap: false, legalComments: "none", charset: "utf8" };
const targets = [
  { ...common, entryPoints: ["src/worker/main.ts"], outfile: "dist/worker.mjs", platform: "node", format: "esm", target: "node20", banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } },
  { ...common, entryPoints: ["src/ui/panel.tsx"], outfile: "build/frames/panel.js", platform: "browser", format: "iife", target: "es2022", jsx: "automatic", minify: !watch, define: { "process.env.NODE_ENV": watch ? '"development"' : '"production"' } },
];

/** The panel as one HTML file with its script and styles inlined, so it also runs in a browser client's sandboxed frame. */
function writeFrame() {
  const css = readFileSync("src/ui/styles.css", "utf8");
  const js = readFileSync("build/frames/panel.js", "utf8").replace(/<\/script/gi, "<\\/script>");
  writeFileSync("dist/panel.html", `<!doctype html>\n<html><head><meta charset="utf-8"><title>Roles</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>\n`);
}

if (watch) {
  const contexts = await Promise.all(targets.map((options) => context({ ...options, plugins: [{ name: "frame", setup(b) { b.onEnd(() => { try { writeFrame(); } catch {} }); } }] })));
  await Promise.all(contexts.map((ctx) => ctx.watch()));
} else {
  await Promise.all(targets.map((options) => build(options)));
  writeFrame();
}
