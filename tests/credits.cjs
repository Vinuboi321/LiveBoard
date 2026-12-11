/* Web images on classroom quizzes: the author and licence travel with the Commons link and fit the server's rules.
   Part of `npm test`. */
const Module = require("node:module");
const { buildSync } = require("esbuild");
const m = new Module("credits", module); m.paths = module.paths;
m._compile(buildSync({ entryPoints: ["marker-slides/app/slideQuiz.ts"], bundle: true, platform: "node", format: "cjs", write: false, logLevel: "silent" }).outputFiles[0].text, "credits.cjs");
const { withCredit, creditLabel } = m.exports;
const errs = []; const ok = (c, msg) => { console.log((c ? "ok   " : "FAIL ") + msg); if (!c) errs.push(msg); };
const server = /^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^\s"<>]+$/; // supabase/schema.sql, room quizzes
const page = "https://commons.wikimedia.org/wiki/File:Mitochondrion_structure.svg";
const u = withCredit(page, "Mariana Ruiz \"LadyofHats\" · Public domain");
ok(server.test(u) && u.length <= 440 && u.startsWith(page + "#"), "the credit rides on the file page's link, and the server accepts it");
ok(creditLabel(u) === "Image: Mariana Ruiz \"LadyofHats\" · Public domain (Wikimedia Commons)", `the slide names the author and licence (${creditLabel(u)})`);
ok(creditLabel(page) === "Image: Wikimedia Commons", "an older credit without them still says where it's from");
const long = withCredit(page, "A ".repeat(400) + "· CC BY-SA 4.0");
ok(long.length <= 440 && server.test(long), `a very long author is shortened to fit (${long.length} characters)`);
console.log(errs.length ? `\n${errs.length} FAILED` : "\ncredits: all good");
process.exit(errs.length ? 1 : 0);
