import { currentUser, myStudents, parentProgress, parentRedeem, parentRequest, parentUnlink, sessionKnown, syncConfigured, type ChildLink, type ParentProgress, type ParentSubject } from "../sync";
import { ACCOUNTS } from "../pilot";
import { renderSky, type SkyData, type SkyStar } from "../home/sky";
import { armButton, esc, toast } from "../util";
import { sampleProgress } from "./sample";
import "./parents.css";

/*
  The parent side: how a student is doing, from what the server shares once the student allows it
  (supabase/schema.sql, "Parents"). The week at a glance, recall day by day, where they need help, and their learning
  map drawn the same way the student sees it, but without any of their words.
*/

const DAY = 864e5;
const MASTERY = ["Unsure", "Getting it", "Mastered"];
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Days in a row with recall done, counting back from today (or from yesterday, if today's isn't done yet). */
export function streak(days: string[], now = Date.now()) {
  const set = new Set(days);
  let t = set.has(dayKey(now)) ? now : now - DAY, n = 0;
  while (set.has(dayKey(t))) { n++; t -= DAY; }
  return n;
}
const didRecall = (p: ParentProgress, k: string) => p.studyDays.includes(k) || (p.days[k]?.got || 0) + (p.days[k]?.again || 0) > 0;

/** The week in numbers, from the day counts. */
export function week(p: ParentProgress, now = Date.now()) {
  const keys = [...Array(7)].map((_, i) => dayKey(now - (6 - i) * DAY));
  const sum = (k: "got" | "again" | "mins") => keys.reduce((t, d) => t + (p.days[d]?.[k] || 0), 0);
  const got = sum("got"), again = sum("again");
  return { recallDays: keys.filter(d => didRecall(p, d)).length, got, again, answered: got + again, rate: got + again ? Math.round(100 * got / (got + again)) : null, mins: sum("mins") };
}

/** How much a subject needs attention: stuck markers count most, then ones behind on review, then the rest unsure. */
export const need = (s: ParentSubject) => (s.stuck || 0) * 3 + (s.behind || 0) * 2 + s.unsure + (s.questions || 0);

/** What to say about one subject, from its numbers. */
function talkingPoints(name: string, s: ParentSubject, who: string) {
  const out: string[] = [];
  if (s.stuck) out.push(`${s.stuck} marker${s.stuck === 1 ? " has" : "s have"} been unsure for over a week. Ask ${who} what's been the hardest part of ${name} lately.`);
  if (s.behind) out.push(`${s.behind} ${s.behind === 1 ? "is" : "are"} waiting to be reviewed. A few minutes of recall would catch ${name} up.`);
  if (s.questions) out.push(`${s.questions} open question${s.questions === 1 ? "" : "s"} ${s.questions === 1 ? "is" : "are"} still being worked out. Asking ${who} to explain one to you is a good way to help it stick.`);
  if (s.fresh) out.push(`${s.fresh} new this week. Ask what they've just started in ${name}.`);
  if (!out.length && s.mastered) out.push(`${s.mastered} of ${s.total} mastered. ${name} is going well: worth saying so.`);
  if (!out.length) out.push(`Nothing stuck in ${name} right now. Ask ${who} what they're working on there.`);
  return out;
}

type Source = {
  configured(): boolean; signedIn(): boolean; ready(): Promise<void>;
  list(): Promise<ChildLink[]>; progress(id: string): Promise<ParentProgress>;
  redeem(code: string, name: string): Promise<string>; request(email: string, name: string): Promise<string>; unlink(id: string): Promise<void>;
};
const server: Source = {
  configured: () => syncConfigured() && (ACCOUNTS || !!currentUser()), signedIn: () => !!currentUser(),
  ready: () => Promise.race([sessionKnown, new Promise<void>(r => setTimeout(r, 5000))]),
  list: myStudents, progress: parentProgress, redeem: parentRedeem, request: parentRequest, unlink: async id => { await parentUnlink(id); }
};
/** The preview has no server: a sample student, so every part of the screen can be tried. A code entered here makes a
 *  second sample student, who says yes a few seconds later. */
function sample(): Source {
  const kids: ChildLink[] = [{ id: "sample-alex", name: "Alex", status: "active" }];
  return {
    configured: () => true, signedIn: () => true, ready: async () => {},
    list: async () => kids.map(k => ({ ...k })), progress: async id => sampleProgress(kids.find(k => k.id === id)?.name || "Alex"),
    redeem: async () => { kids.push({ id: "sample-" + kids.length, name: "", status: "asked" }); setTimeout(() => { const k = kids.find(x => x.status === "asked"); if (k) Object.assign(k, { status: "active", name: "Sam" }); }, 4000); return "asked"; },
    request: async () => { kids.push({ id: "sample-" + kids.length, name: "", status: "asked" }); return "sent"; },
    unlink: async id => { const i = kids.findIndex(k => k.id === id); if (i >= 0) kids.splice(i, 1); }
  };
}
const src: Source = import.meta.env.VITE_ARTIFACT ? sample() : server;
const NAME = "lb-parent-name";
const savedName = () => { try { return localStorage.getItem(NAME) || ""; } catch { return ""; } };
/** Subject colours come from the student's synced data: only a plain hex colour is used. */
const safeColor = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : fallback);
const PALETTE = ["#2EC4B6", "#3A86FF", "#FF9F1C", "#8338EC", "#FF4FA3", "#FF5A5F"];
const subjColor = (p: ParentProgress, i: number) => safeColor(p.subjects[i]?.color, PALETTE[i % PALETTE.length]);

/** Renders the parent home into the stage. Returns a function that tears it down. */
export function renderParents(stage: HTMLElement, h: { openSettings: (sec?: string) => void }) {
  const root = document.createElement("div");
  root.className = "parents";
  stage.replaceChildren(root);
  let alive = true, picked: string | null = null, example = false;
  // what's being looked at: the chart's measure and range, the day picked on it, and the subject opened
  let view: { measure: "recall" | "focus"; range: 14 | 30; day: string | null; subject: number | null } = { measure: "recall", range: 14, day: null, subject: null };
  const refreshSoon = () => { if (!document.hidden && alive && !document.querySelector(".pmodal, .pbigmap")) void draw(); };
  document.addEventListener("visibilitychange", refreshSoon);

  async function draw() {
    if (!alive) return;
    await src.ready();
    if (!alive) return;
    if (example) return void showOne({ id: "example", name: "Alex", status: "active" }, [], true);
    if (!src.configured() || !src.signedIn()) return void welcome();
    let kids: ChildLink[];
    try { kids = await src.list(); } catch (e) { return void problem((e as Error).message); }
    if (!alive) return;
    const active = kids.filter(k => k.status === "active");
    if (!active.length) return void connectScreen(kids);
    const kid = active.find(k => k.id === picked) || active[0];
    if (kid.id !== picked) view = { ...view, day: null, subject: null };
    picked = kid.id;
    void showOne(kid, kids, false);
  }

  function problem(msg: string) {
    root.innerHTML = `<div class="pcard perr" role="alert"><p>${esc(msg)}</p><button class="btn" id="pRetry">Try again</button></div>`;
    root.querySelector<HTMLElement>("#pRetry")!.onclick = () => void draw();
  }

  function welcome() {
    const can = src.configured();
    root.innerHTML = `<section class="pwelcome">
      <h1>See how your student is doing</h1>
      <p class="plead">Follow along with what they're learning: their daily recall, how much they remember, what's getting easier and where they could use a hand.</p>
      <div class="row">${can ? `<button class="btn primary" id="pSignIn">Sign in</button>` : ""}<button class="btn" id="pExample">See an example</button></div>
    </section>`;
    root.querySelector<HTMLElement>("#pSignIn")?.addEventListener("click", () => h.openSettings("account"));
    root.querySelector<HTMLElement>("#pExample")!.onclick = () => { example = true; void draw(); };
  }

  /** The way to connect: a code from the student, or a request to their email. Inline when there's no student yet,
   *  a dialog over the dashboard otherwise. */
  function connectForm(kids: ChildLink[], modal: boolean) {
    const waiting = kids.filter(k => k.status === "asked");
    return `<section class="padd${modal ? " inmodal" : ""}" aria-labelledby="pAddH">
      <h2 id="pAddH">${modal ? "Add a student" : "Connect to your student"}</h2>
      <div class="seg" role="radiogroup" aria-label="How to connect"><button type="button" role="radio" aria-checked="true" data-how="code">I have a code</button><button type="button" role="radio" aria-checked="false" data-how="email">Use their email</button></div>
      <form class="pform" id="pForm">
        <label class="field" data-for="code">Code<input id="pCode" autocomplete="off" autocapitalize="characters" maxlength="12" placeholder="e.g. K7Q2M9XP"></label>
        <label class="field" data-for="email" hidden>Their email<input id="pEmail" type="email" autocomplete="off" placeholder="student@example.com"></label>
        <label class="field">Your name<input id="pName" maxlength="40" value="${esc(savedName())}" placeholder="e.g. Mom"></label>
        <div class="row"><button class="btn primary">Connect</button>${modal ? `<button class="btn" type="button" id="pCancel">Cancel</button>` : ""}</div>
      </form>
      <p class="muted small" id="pHow">They'll find the code in LiveBoard under Settings → Parents.</p>
      ${waiting.length ? `<div class="pwait">${waiting.map(k => `<p><span class="pdot" aria-hidden="true"></span>Waiting for your student to say yes. <button class="linkbtn" data-cancel="${esc(k.id)}">Cancel</button></p>`).join("")}</div>` : ""}
      ${modal ? "" : `<p class="row"><button class="linkbtn" id="pExample2">See an example</button></p>`}
    </section>`;
  }
  function wireConnect(box: HTMLElement, done: () => void) {
    let how: "code" | "email" = "code";
    box.querySelectorAll<HTMLButtonElement>("[data-how]").forEach(b => b.onclick = () => {
      how = b.dataset.how as "code" | "email";
      box.querySelectorAll("[data-how]").forEach(x => x.setAttribute("aria-checked", String(x === b)));
      box.querySelectorAll<HTMLElement>("[data-for]").forEach(x => x.hidden = x.dataset.for !== how);
      box.querySelector<HTMLElement>("#pHow")!.textContent = how === "code" ? "They'll find the code in LiveBoard under Settings → Parents." : "They'll get your request the next time they open LiveBoard.";
      box.querySelector<HTMLInputElement>(how === "code" ? "#pCode" : "#pEmail")!.focus();
    });
    box.querySelector<HTMLFormElement>("#pForm")!.onsubmit = async e => {
      e.preventDefault();
      const name = box.querySelector<HTMLInputElement>("#pName")!.value.trim();
      if (!name) { toast("Add your name, so your student knows who it is."); box.querySelector<HTMLInputElement>("#pName")!.focus(); return; }
      try { localStorage.setItem(NAME, name); } catch { /* fine */ }
      try {
        if (how === "code") {
          const code = box.querySelector<HTMLInputElement>("#pCode")!.value.replace(/\s/g, "");
          if (!code) { box.querySelector<HTMLInputElement>("#pCode")!.focus(); return; }
          const r = await src.redeem(code, name);
          toast(r === "already" ? "You're already connected." : "Sent. Once your student says yes, they'll show up here.", 6000);
        } else {
          const email = box.querySelector<HTMLInputElement>("#pEmail")!.value.trim();
          if (!email) { box.querySelector<HTMLInputElement>("#pEmail")!.focus(); return; }
          await src.request(email, name);
          toast("Request sent.", 5000);
        }
        done();
      } catch (err) { toast((err as Error).message, 7000); }
    };
    box.querySelectorAll<HTMLButtonElement>("[data-cancel]").forEach(b => b.onclick = async () => { try { await src.unlink(b.dataset.cancel!); done(); } catch (err) { toast((err as Error).message); } });
  }
  function connectScreen(kids: ChildLink[]) {
    root.innerHTML = connectForm(kids, false);
    const box = root.querySelector<HTMLElement>(".padd")!;
    wireConnect(box, () => void draw());
    box.querySelector<HTMLElement>("#pExample2")?.addEventListener("click", () => { example = true; void draw(); });
  }
  function addDialog(kids: ChildLink[]) {
    const wrap = document.createElement("div");
    wrap.className = "pmodal"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-labelledby", "pAddH");
    wrap.innerHTML = connectForm(kids, true);
    document.body.appendChild(wrap);
    const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    wrap.addEventListener("pointerdown", e => { if (e.target === wrap) close(); });
    wrap.querySelector<HTMLElement>("#pCancel")!.onclick = close;
    wireConnect(wrap.querySelector<HTMLElement>(".padd")!, () => { close(); void draw(); });
    wrap.querySelector<HTMLInputElement>("#pCode")!.focus();
  }

  async function showOne(kid: { id: string; name: string; status: string }, kids: ChildLink[], isExample: boolean) {
    let p: ParentProgress;
    try { p = isExample ? sampleProgress("Alex") : await src.progress(kid.id); }
    catch (e) { return void problem((e as Error).message); }
    if (!alive) return;
    const active = kids.filter(k => k.status === "active");
    const w = week(p), st = streak(p.studyDays), today = dayKey(Date.now()), first = p.name.split(" ")[0];
    const ranked = p.subjects.map((s, i) => ({ s, i })).sort((a, b) => need(b.s) - need(a.s));
    const mastered = p.subjects.reduce((t, s) => t + s.mastered, 0), total = p.subjects.reduce((t, s) => t + s.total, 0);
    root.innerHTML = `
      ${isExample ? `<div class="pexample" role="note">Example <button class="linkbtn" id="pLeave">${src.configured() && src.signedIn() ? "Back" : "Close"}</button></div>` : ""}
      <section class="phead">
        <div><h1>How ${esc(first)} is doing</h1>
          <p class="pstatus ${didRecall(p, today) ? "ok" : ""}"><i aria-hidden="true"></i>${didRecall(p, today) ? "Today's recall is done" : "Today's recall isn't done yet"}</p></div>
        <div class="pkids">${active.length > 1 ? active.map(k => `<button class="pkid" data-kid="${esc(k.id)}" aria-pressed="${k.id === kid.id}">${esc(k.name)}</button>`).join("") : ""}
          <button class="btn small" id="pAdd">+ Add a student</button></div>
      </section>
      <section class="ptiles" aria-label="This week">
        ${tile("streak", "Streak", st ? `${st} day${st === 1 ? "" : "s"}` : "0 days", st ? "in a row" : "starts with today's recall", "--g2")}
        ${tile("recall", "Recall this week", `${w.recallDays} of 7 days`, `${w.answered} question${w.answered === 1 ? "" : "s"} answered`, "--g5")}
        ${tile("remembered", "Remembered", w.rate === null ? "–" : `${w.rate}%`, w.answered ? `${w.got} of ${w.answered} this week` : "nothing answered yet", "--g4")}
        ${tile("focus", "Focus", w.mins >= 60 ? `${Math.floor(w.mins / 60)} h ${w.mins % 60} min` : `${w.mins} min`, "studying this week", "--g6")}
      </section>
      <section class="pcard" id="pChartCard">
        <div class="pcardhead"><h2>${view.measure === "recall" ? "Recall, day by day" : "Focus time, day by day"}</h2>
          <div class="pctl"><div class="seg small" role="radiogroup" aria-label="Show"><button role="radio" data-measure="recall" aria-checked="${view.measure === "recall"}">Recall</button><button role="radio" data-measure="focus" aria-checked="${view.measure === "focus"}">Focus</button></div>
          <div class="seg small" role="radiogroup" aria-label="Range"><button role="radio" data-range="14" aria-checked="${view.range === 14}">2 weeks</button><button role="radio" data-range="30" aria-checked="${view.range === 30}">30 days</button></div></div></div>
        ${chart(p, view.measure, view.range, view.day)}
        <p class="pdaynote" id="pDayNote" aria-live="polite">${dayNote(p, view.day)}</p>
      </section>
      <section class="pcard" id="pHelp">
        <div class="pcardhead"><h2>Where ${esc(first)} could use help</h2><span class="muted small">${mastered} of ${total} mastered</span></div>
        ${p.subjects.length ? `<div class="ptable" role="table" aria-label="Subjects">
          <div class="prow phdr" role="row"><span role="columnheader">Subject</span><span role="columnheader">Progress</span><span role="columnheader" title="Marked as not understood yet">Unsure</span><span role="columnheader" title="Unsure for more than a week">Stuck</span><span role="columnheader" title="Due for review and not done">Behind</span><span role="columnheader" title="Questions they're still working out">Questions</span></div>
          ${ranked.map(({ s, i }) => subjectRow(p, s, i, view.subject === i, first)).join("")}</div>` : `<p class="muted">Nothing marked yet.</p>`}
      </section>
      <section class="pcard" id="pMapCard">
        <div class="pcardhead"><h2>Learning map</h2>${p.stars.length >= 2 ? `<button class="btn small" id="pMapBig">Open full map</button>` : ""}</div>
        <div class="sky pmap" id="pSky"></div>
        ${p.stars.length < 2 ? `<p class="muted">The map fills in as ${esc(first)} marks things in their notes.</p>` : ""}
      </section>
      ${isExample ? "" : `<p class="pfoot"><button class="linkbtn" id="pUnlink">Disconnect from ${esc(first)}</button></p>`}`;

    // the chart: what to show, over how long, and a tap on a day says what happened that day
    root.querySelectorAll<HTMLButtonElement>("[data-measure]").forEach(b => b.onclick = () => { view.measure = b.dataset.measure as "recall"; void showOne(kid, kids, isExample); });
    root.querySelectorAll<HTMLButtonElement>("[data-range]").forEach(b => b.onclick = () => { view.range = +b.dataset.range! as 14; view.day = null; void showOne(kid, kids, isExample); });
    root.querySelectorAll<HTMLButtonElement>("[data-day]").forEach(b => b.onclick = () => {
      view.day = view.day === b.dataset.day ? null : b.dataset.day!;
      root.querySelectorAll("[data-day]").forEach(x => x.setAttribute("aria-pressed", String((x as HTMLElement).dataset.day === view.day)));
      root.querySelector("#pDayNote")!.innerHTML = dayNote(p, view.day);
    });
    // the tiles jump to what they're about
    root.querySelectorAll<HTMLButtonElement>("[data-tile]").forEach(b => b.onclick = () => {
      view.measure = b.dataset.tile === "focus" ? "focus" : "recall";
      void showOne(kid, kids, isExample).then(() => root.querySelector("#pChartCard")?.scrollIntoView({ block: "center", behavior: "smooth" }));
    });
    // a subject opens to say what's going on there, and lights its part of the map
    root.querySelectorAll<HTMLButtonElement>("[data-subj]").forEach(b => b.onclick = () => {
      const i = +b.dataset.subj!;
      view.subject = view.subject === i ? null : i;
      void showOne(kid, kids, isExample);
    });
    root.querySelectorAll<HTMLButtonElement>("[data-kid]").forEach(b => b.onclick = () => { picked = b.dataset.kid!; view = { ...view, day: null, subject: null }; void draw(); });
    root.querySelector<HTMLElement>("#pAdd")!.onclick = () => addDialog(kids);
    root.querySelector<HTMLElement>("#pLeave")?.addEventListener("click", () => { example = false; void draw(); });
    const un = root.querySelector<HTMLElement>("#pUnlink");
    if (un) armButton(un, un.textContent || "Disconnect", "Tap again to disconnect", async () => { try { await src.unlink(kid.id); picked = null; void draw(); } catch (err) { toast((err as Error).message); } });

    // the learning map: the same sky the student sees, without their words
    const sky = root.querySelector<HTMLElement>("#pSky")!, data = skyData(p);
    const pickStar = (id: string) => { const s = p.stars[+id.slice(1)]; if (s) { view.subject = view.subject === s.s ? null : s.s; void showOne(kid, kids, isExample).then(() => root.querySelector("#pHelp")?.scrollIntoView({ block: "center", behavior: "smooth" })); } };
    renderSky(sky, pickStar, { data });
    // with a subject open, the rest of the sky dims so its stars stand out
    sky.querySelectorAll<SVGGElement>(".con").forEach(c => c.classList.toggle("dim", view.subject !== null && c.dataset.c !== String(view.subject)));
    root.querySelector<HTMLElement>("#pMapBig")?.addEventListener("click", () => bigMap(p, pickStar));
  }

  void draw();
  return () => { alive = false; document.removeEventListener("visibilitychange", refreshSoon); document.querySelectorAll(".pmodal, .pbigmap").forEach(x => x.remove()); root.remove(); };
}

const tile = (id: string, label: string, big: string, small: string, c: string) =>
  `<button class="ptile" data-tile="${id}" style="--tc:var(${c})"><span class="plabel">${esc(label)}</span><b>${esc(big)}</b><span class="muted small">${esc(small)}</span></button>`;

function chart(p: ParentProgress, measure: "recall" | "focus", range: number, picked: string | null) {
  const days = [...Array(range)].map((_, i) => Date.now() - (range - 1 - i) * DAY);
  const val = (k: string) => (measure === "recall" ? (p.days[k]?.got || 0) + (p.days[k]?.again || 0) : p.days[k]?.mins || 0);
  const max = Math.max(measure === "recall" ? 4 : 30, ...days.map(t => val(dayKey(t))));
  return `<div class="pbars ${range > 14 ? "dense" : ""}" style="--n:${range}">${days.map(t => {
    const k = dayKey(t), d = p.days[k] || { got: 0, again: 0, mins: 0 }, done = didRecall(p, k);
    const label = `${new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}: ${measure === "recall" ? `${d.got} remembered, ${d.again} to go again` : `${d.mins} minutes in Focus`}`;
    const bars = measure === "recall" ? `<i class="again" style="height:${100 * d.again / max}%"></i><i class="got" style="height:${100 * d.got / max}%"></i>` : `<i class="mins" style="height:${100 * d.mins / max}%"></i>`;
    return `<button class="pday${k === dayKey(Date.now()) ? " today" : ""}" data-day="${k}" aria-pressed="${k === picked}" aria-label="${esc(label)}"><span class="pcol">${bars}</span><span class="pdone${done ? " on" : ""}"></span><span class="pdow">${range > 14 ? new Date(t).getDate() : new Date(t).toLocaleDateString(undefined, { weekday: "narrow" })}</span></button>`;
  }).join("")}</div>
  <p class="plegend">${measure === "recall" ? `<span><i class="lg got"></i>Remembered</span><span><i class="lg again"></i>Again</span>` : `<span><i class="lg mins"></i>Minutes in Focus</span>`}<span><i class="lg done"></i>Recall done</span></p>`;
}
function dayNote(p: ParentProgress, k: string | null) {
  if (!k) return `<span class="muted">Tap a day to see it.</span>`;
  const d = p.days[k] || { got: 0, again: 0, mins: 0 }, date = new Date(k + "T12:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  if (!didRecall(p, k) && !d.mins) return `<b>${esc(date)}</b> · No study that day.`;
  return `<b>${esc(date)}</b> · ${didRecall(p, k) ? `Recall done: ${d.got} remembered${d.again ? `, ${d.again} to go again` : ""}` : "No recall"}${d.mins ? ` · ${d.mins} min in Focus` : ""}`;
}

function subjectRow(p: ParentProgress, s: ParentSubject, i: number, open: boolean, who: string) {
  const t = Math.max(1, s.total), c = subjColor(p, i);
  const num = (v: number | undefined, warn: boolean, l: string) => `<span role="cell" class="pnum${v && warn ? " warn" : ""}" data-l="${l}">${v || "–"}</span>`;
  return `<button class="prow" role="row" data-subj="${i}" aria-expanded="${open}" style="--sc:${c}">
      <span role="cell" class="pname"><i></i>${esc(s.name)}</span>
      <span role="cell" class="pstack" aria-label="${s.unsure} unsure, ${s.getting} getting it, ${s.mastered} mastered"><i class="u" style="width:${100 * s.unsure / t}%"></i><i class="g" style="width:${100 * s.getting / t}%"></i><i class="m" style="width:${100 * s.mastered / t}%"></i></span>
      ${num(s.unsure, false, "Unsure")}${num(s.stuck, true, "Stuck")}${num(s.behind, true, "Behind")}${num(s.questions, false, "Questions")}</button>
    ${open ? `<div class="pdetail" style="--sc:${c}">
      <div class="pdstats"><span><b>${s.total}</b> marked</span><span><b>${s.mastered}</b> mastered</span><span><b>${s.getting}</b> getting it</span><span><b>${s.unsure}</b> unsure</span>${s.fresh ? `<span><b>${s.fresh}</b> new this week</span>` : ""}</div>
      <ul>${talkingPoints(s.name, s, who).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}`;
}

/** The parent's stars as the student's sky draws them: each subject a region, each note a constellation, no words. */
function skyData(p: ParentProgress): SkyData {
  const stars: SkyStar[] = p.stars.slice(0, 320).map((s, i) => ({ id: "s" + i, group: `${s.s}:${s.n ?? i}`, course: String(s.s), mastery: s.m, type: s.t || "explain", due: !!s.d, closed: false, at: s.at, size: 1 }));
  return {
    stars,
    courseName: c => p.subjects[+c]?.name || "Other", courseColor: c => subjColor(p, +c), groupTitle: () => "",
    tip: st => { const s = p.stars[+st.id.slice(1)]; return `<b>${esc(p.subjects[s?.s ?? 0]?.name || "")}</b><small>${MASTERY[st.mastery] || ""}${st.due ? " · up for review" : ""}${st.at ? ` · marked ${new Date(st.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</small>`; },
    label: `${p.name}'s learning map: ${p.stars.length} markers, ${p.stars.filter(s => s.m === 2).length} mastered`
  };
}
function bigMap(p: ParentProgress, pick: (id: string) => void) {
  const wrap = document.createElement("div");
  wrap.className = "pbigmap"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-modal", "true"); wrap.setAttribute("aria-label", "Learning map");
  wrap.innerHTML = `<div class="pbighead"><h2>${esc(p.name.split(" ")[0])}'s learning map</h2><button class="mx" id="pBigX" aria-label="Close map">×</button></div><div class="sky big" id="pSkyBig"></div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  wrap.querySelector<HTMLElement>("#pBigX")!.onclick = close;
  renderSky(wrap.querySelector<HTMLElement>("#pSkyBig")!, id => { close(); pick(id); }, { tall: true, data: skyData(p) });
}
