// Public-launch pages: each exists, links its siblings, is in the offline denylist, and the licence list matches the
// packages LiveBoard actually ships. No browser needed.
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const root = path.join(__dirname, ".."), pub = f => path.join(root, "public", f);
const fail = m => { console.error("legal: " + m); process.exit(1); };
const pages = ["privacy", "terms", "cookies", "delete-account", "licenses"];
for (const p of pages) if (!fs.existsSync(pub(p + ".html"))) fail(`public/${p}.html is missing`);
const read = p => fs.readFileSync(pub(p + ".html"), "utf8");
for (const from of ["privacy", "terms"]) for (const to of pages.filter(x => x !== from && x !== "terms" && x !== "privacy"))
  if (!read(from).includes(`/${to}.html`)) fail(`${from}.html doesn't link ${to}.html`);
if (!read("privacy").includes("/terms.html") || !read("terms").includes("/privacy.html")) fail("privacy and terms must link each other");
for (const p of pages) { const h = read(p); if (!/<html lang="en">/.test(h) || !/<title>[^<]+<\/title>/.test(h) || !/<h1>/.test(h)) fail(`${p}.html needs lang, title and h1`); }
if (!/id="pro"/.test(read("terms")) || !/renews automatically until you cancel/.test(read("terms"))) fail("terms must say how paid plans renew (#pro)");
if (!/mailto:26menonv@gmail\.com/.test(read("delete-account"))) fail("delete-account.html must give an email route");
if (/cookie banner|consent banner/i.test(read("cookies")) && !/doesn't show one/.test(read("cookies"))) fail("cookie page wording changed: check the banner claim");
const vite = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
for (const p of pages) if (!new RegExp(`navigateFallbackDenylist[^\\n]*${p}`).test(vite)) fail(`${p}.html isn't in the service worker's navigateFallbackDenylist`);
const pro = fs.readFileSync(path.join(root, "src/pro/pro.ts"), "utf8");
if (!/renewing each/.test(pro) || !/legalUrl\("terms"\)}#pro/.test(pro)) fail("Pro checkout must disclose renewal and link the terms");
// The licence page is generated; regenerate into memory and compare.
const before = read("licenses");
execFileSync(process.execPath, [path.join(root, "scripts/licenses.mjs")], { stdio: "ignore" });
const after = read("licenses");
if (before !== after) { fs.writeFileSync(pub("licenses.html"), before); fail("public/licenses.html is out of date: run node scripts/licenses.mjs"); }
const bad = [...after.matchAll(/<td>([^<]*)<\/td><\/tr>/g)].map(m => m[1]).filter(l => /GPL|AGPL|SSPL|See the package/.test(l) && !/LGPL/.test(l));
if (bad.length) fail("licences that need a look: " + bad.join(", "));
console.log("legal: all good");
