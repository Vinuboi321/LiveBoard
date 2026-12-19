// Builds the same single-file preview as the claude.ai artifact (sample notes, markers, recall, crew) from whatever is
// checked out here, writes it to preview-sample.html and opens it. Use it to look at a branch before it merges:
//   npm run sample            (build and open)
//   npm run sample -- --no-open
//   node scripts/sample.mjs --no-build --out <file>   (reuse dist-artifact/; tests/preview.cjs opens the result)
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const out = path.resolve(arg("--out") || path.join(root, "preview-sample.html"));
const run = (cmd, env = {}) => execSync(cmd, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
if (!process.argv.includes("--no-build")) {
  run("node scripts/prepare-ocr.mjs");
  run("npx vite build --logLevel error", { ARTIFACT: "1" });
}
run(`node scripts-artifact.mjs "${out}"`);
// scripts-artifact.mjs writes what goes inside the artifact host's page (it brings the doctype and charset). Opened
// straight from disk there's no host, and without a charset the browser reads the file as Windows-1252: the text turns
// to "âœ¦" and the app's script stops at the first mangled character. So give it the page shell the host would.
const inner = fs.readFileSync(out, "utf8");
// The first time, it opens straight on the sample notes as a student, without the tour or the morning's Recall over
// them (the welcome dial is under DEV; Recall is on the home screen).
const OPEN_ON_NOTES = `<script>try { if (!localStorage.getItem("liveboard-role")) { localStorage.setItem("liveboard-role", "student"); localStorage.setItem("lb-toured", "1"); const d = new Date(); localStorage.setItem("lb-recall-auto", d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0")); } } catch {}</script>`;
fs.writeFileSync(out, `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${OPEN_ON_NOTES}</head><body>\n${inner}\n</body></html>\n`);
console.log(`Sample preview: ${out}`);
if (!process.argv.includes("--no-open")) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start \"\"" : "xdg-open";
  try { run(`${opener} "${out}"`); } catch { console.log("Open that file in a browser."); }
}
