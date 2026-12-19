// Builds the same single-file preview as the claude.ai artifact (sample notes, markers, recall, crew) from whatever is
// checked out here, writes it to preview-sample.html and opens it. Use it to look at a branch before it merges:
//   npm run sample            (build and open)
//   npm run sample -- --no-open
import { execSync } from "node:child_process";
import path from "node:path";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(root, "preview-sample.html");
const run = (cmd, env = {}) => execSync(cmd, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
run("node scripts/prepare-ocr.mjs");
run("npx vite build --logLevel error", { ARTIFACT: "1" });
run(`node scripts-artifact.mjs "${out}"`);
console.log(`Sample preview: ${out}`);
if (!process.argv.includes("--no-open")) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
  try { run(`${opener} "${out}"`); } catch { console.log("Open that file in a browser."); }
}
