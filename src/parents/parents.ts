import { currentUser, myStudents, parentProgress, parentRedeem, parentRequest, parentUnlink, sessionKnown, syncConfigured, type ChildLink, type ParentProgress } from "../sync";
import { ACCOUNTS } from "../pilot";
import { armButton, esc, toast } from "../util";
import { sampleProgress } from "./sample";
import "./parents.css";

/*
  The parent side. A parent sees how their student is doing: whether recall got done each day and how it went, the
  streak, Focus time, and markers per subject by how well they're known, with the learning map drawn as stars. Never
  notes, what was marked, answers or grades. A student is added with a code the student gives them, or by asking at
  the student's email; either way the student allows it first, and can stop sharing at any time
  (supabase/schema.sql, "Parents").
*/

const DAY = 864e5;
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Days in a row with recall done, counting back from today (or from yesterday, if today's isn't done yet). */
export function streak(days: string[], now = Date.now()) {
  const set = new Set(days);
  let t = set.has(dayKey(now)) ? now : now - DAY, n = 0;
  while (set.has(dayKey(t))) { n++; t -= DAY; }
  return n;
}

/** The week in numbers, from the day counts. */
export function week(p: ParentProgress, now = Date.now()) {
  const keys = [...Array(7)].map((_, i) => dayKey(now - (6 - i) * DAY));
  const sum = (k: "got" | "again" | "mins") => keys.reduce((t, d) => t + (p.days[d]?.[k] || 0), 0);
  const recallDays = keys.filter(d => p.studyDays.includes(d) || (p.days[d]?.got || 0) + (p.days[d]?.again || 0) > 0).length;
  const got = sum("got"), again = sum("again");
  return { recallDays, got, again, answered: got + again, rate: got + again ? Math.round(100 * got / (got + again)) : null, mins: sum("mins") };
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
/** The preview has no server: one sample student, so the screen can be tried out. */
function sample(): Source {
  const kids: ChildLink[] = [{ id: "sample-alex", name: "Alex", status: "active" }];
  return {
    configured: () => true, signedIn: () => true, ready: async () => {},
    list: async () => kids.map(k => ({ ...k })), progress: async () => sampleProgress("Alex"),
    redeem: async () => { kids.push({ id: "sample-" + kids.length, name: "", status: "asked" }); return "asked"; },
    request: async () => { kids.push({ id: "sample-" + kids.length, name: "", status: "asked" }); return "sent"; },
    unlink: async id => { const i = kids.findIndex(k => k.id === id); if (i >= 0) kids.splice(i, 1); }
  };
}
const src: Source = import.meta.env.VITE_ARTIFACT ? sample() : server;
const NAME = "lb-parent-name";
const savedName = () => { try { return localStorage.getItem(NAME) || ""; } catch { return ""; } };

/** Renders the parent home into the stage. Returns a function that tears it down. */
export function renderParents(stage: HTMLElement, h: { openSettings: (sec?: string) => void }) {
  const root = document.createElement("div");
  root.className = "parents";
  stage.replaceChildren(root);
  let alive = true, picked: string | null = null, example = false;
  const refreshSoon = () => { if (!document.hidden && alive) void draw(); };
  document.addEventListener("visibilitychange", refreshSoon);

  async function draw() {
    if (!alive) return;
    await src.ready();
    if (!alive) return;
    if (example || !src.configured() || !src.signedIn()) return void (example ? showOne({ id: "example", name: "Alex", status: "active" }, [], true) : welcome());
    let kids: ChildLink[];
    try { kids = await src.list(); } catch (e) { root.innerHTML = `<div class="pcard perr" role="alert"><p>${esc((e as Error).message)}</p><button class="btn" id="pRetry">Try again</button></div>`; root.querySelector<HTMLElement>("#pRetry")!.onclick = () => void draw(); return; }
    if (!alive) return;
    const active = kids.filter(k => k.status === "active");
    if (!active.length) return void addScreen(kids);
    const kid = active.find(k => k.id === picked) || active[0];
    picked = kid.id;
    showOne(kid, kids, false);
  }

  /** Signed out (or no accounts in this version): what this is, a way in, and an example to look at. */
  function welcome() {
    const can = src.configured();
    root.innerHTML = `<section class="pwelcome">
      <h1>See how your student is doing</h1>
      <p class="plead">LiveBoard is where your student takes notes and marks what they want to understand. Each morning it quizzes them on what they marked. Here you can follow along: whether they did it, how it went, and what's getting easier. No grades, and never their notes.</p>
      <ul class="pwhat"><li><b>Recall</b> each day, and how much they remembered</li><li><b>Streak</b> and time spent studying in Focus</li><li><b>Subjects</b>: what's still unsure, getting there, mastered</li><li><b>Their learning map</b>, drawn as stars</li></ul>
      <div class="row">${can ? `<button class="btn primary" id="pSignIn">Sign in to connect</button>` : ""}<button class="btn" id="pExample">See an example</button></div>
      <p class="muted small">${can ? "Your student connects you from their LiveBoard (Settings → Parents), or you ask at their email. Nothing is shared until they allow it, and they can stop any time." : "Connecting to a student needs an account, which this test version doesn't have yet. The example shows what you'd see."}</p>
    </section>`;
    root.querySelector<HTMLElement>("#pSignIn")?.addEventListener("click", () => h.openSettings("account"));
    root.querySelector<HTMLElement>("#pExample")!.onclick = () => { example = true; void draw(); };
  }

  /** No student yet (or only ones still waiting): add one, by code or by email. */
  function addScreen(kids: ChildLink[], inline = false) {
    const waiting = kids.filter(k => k.status === "asked");
    const html = `<section class="padd${inline ? " inline" : ""}" aria-labelledby="pAddH">
      <h2 id="pAddH">${inline ? "Add another student" : "Connect to your student"}</h2>
      <div class="seg" role="tablist" aria-label="How to connect"><button role="tab" aria-selected="true" data-how="code">I have a code</button><button role="tab" aria-selected="false" data-how="email">Ask by email</button></div>
      <form class="pform" id="pForm">
        <label class="field" data-for="code">Code from your student<input id="pCode" autocomplete="off" autocapitalize="characters" maxlength="12" placeholder="e.g. K7Q2M9XP"></label>
        <label class="field" data-for="email" hidden>Their email (the one they sign in to LiveBoard with)<input id="pEmail" type="email" autocomplete="off" placeholder="student@example.com"></label>
        <label class="field">Your name, as they'll see it<input id="pName" maxlength="40" value="${esc(savedName())}" placeholder="e.g. Mom, Dad, Priya's dad"></label>
        <button class="btn primary">Send</button>
      </form>
      <p class="muted small" id="pHow">In LiveBoard your student goes to <b>Settings → Parents → Get a code</b>. They'll be asked to allow you before anything is shared.</p>
      ${waiting.length ? `<div class="pwait">${waiting.map(k => `<p><span class="pdot" aria-hidden="true"></span>Waiting for your student to allow it. <button class="linkbtn" data-cancel="${esc(k.id)}">Cancel</button></p>`).join("")}<p class="muted small">They'll see your request next time they open LiveBoard.</p></div>` : ""}
      ${inline ? "" : `<p class="row"><button class="linkbtn" id="pExample2">See an example first</button></p>`}
    </section>`;
    if (inline) root.querySelector(".padd")?.remove();
    if (inline) root.insertAdjacentHTML("beforeend", html); else root.innerHTML = html;
    const box = root.querySelector<HTMLElement>(".padd")!;
    let how: "code" | "email" = "code";
    box.querySelectorAll<HTMLButtonElement>("[data-how]").forEach(b => b.onclick = () => {
      how = b.dataset.how as "code" | "email";
      box.querySelectorAll("[data-how]").forEach(x => x.setAttribute("aria-selected", String(x === b)));
      box.querySelectorAll<HTMLElement>("[data-for]").forEach(x => x.hidden = x.dataset.for !== how);
      box.querySelector<HTMLElement>("#pHow")!.innerHTML = how === "code" ? "In LiveBoard your student goes to <b>Settings → Parents → Get a code</b>. They'll be asked to allow you before anything is shared." : "If they have a LiveBoard account at that email, they'll see your request and can allow it. You won't be told whether the email has an account.";
      box.querySelector<HTMLInputElement>(how === "code" ? "#pCode" : "#pEmail")!.focus();
    });
    box.querySelector<HTMLFormElement>("#pForm")!.onsubmit = async e => {
      e.preventDefault();
      const name = box.querySelector<HTMLInputElement>("#pName")!.value.trim();
      if (!name) { toast("Add your name, so your student knows who's asking."); box.querySelector<HTMLInputElement>("#pName")!.focus(); return; }
      try { localStorage.setItem(NAME, name); } catch { /* fine */ }
      try {
        if (how === "code") {
          const code = box.querySelector<HTMLInputElement>("#pCode")!.value.replace(/\s/g, "");
          if (!code) return;
          const r = await src.redeem(code, name);
          toast(r === "already" ? "You're already connected to this student." : "Sent. Your student will be asked to allow it.", 6000);
        } else {
          const email = box.querySelector<HTMLInputElement>("#pEmail")!.value.trim();
          if (!email) return;
          await src.request(email, name);
          toast("Asked. If they have an account at that email, they'll see your request.", 7000);
        }
        void draw();
      } catch (err) { toast((err as Error).message, 7000); }
    };
    box.querySelectorAll<HTMLButtonElement>("[data-cancel]").forEach(b => b.onclick = async () => { try { await src.unlink(b.dataset.cancel!); void draw(); } catch (err) { toast((err as Error).message); } });
    box.querySelector<HTMLElement>("#pExample2")?.addEventListener("click", () => { example = true; void draw(); });
  }

  async function showOne(kid: ChildLink, kids: ChildLink[], isExample: boolean) {
    let p: ParentProgress;
    try { p = isExample ? sampleProgress("Alex") : await src.progress(kid.id); }
    catch (e) { root.innerHTML = `<div class="pcard perr" role="alert"><p>${esc((e as Error).message)}</p><button class="btn" id="pRetry">Try again</button></div>`; root.querySelector<HTMLElement>("#pRetry")!.onclick = () => void draw(); return; }
    if (!alive) return;
    const active = kids.filter(k => k.status === "active");
    const w = week(p), st = streak(p.studyDays), today = dayKey(Date.now());
    const doneToday = p.studyDays.includes(today) || (p.days[today]?.got || 0) + (p.days[today]?.again || 0) > 0;
    const mastered = p.subjects.reduce((t, s) => t + s.mastered, 0), total = p.subjects.reduce((t, s) => t + s.total, 0);
    const ask = p.subjects.filter(s => s.unsure > 0).sort((a, b) => b.unsure - a.unsure)[0];
    root.innerHTML = `
      ${isExample ? `<div class="pexample" role="note"><b>Example.</b> This is what you'd see for your student. <button class="linkbtn" id="pLeave">${src.configured() && src.signedIn() ? "Back" : "Close example"}</button></div>` : ""}
      <section class="phead">
        <div><p class="pkicker">${isExample ? "Example" : "Your student"}</p><h1>How ${esc(p.name)} is doing</h1>
          <p class="muted">${doneToday ? `Today's recall is done.` : `Today's recall isn't done yet.`} Counts only: never their notes, what they marked, or grades.</p></div>
        <div class="pkids">${active.length > 1 ? active.map(k => `<button class="pkid" data-kid="${esc(k.id)}" aria-pressed="${k.id === kid.id}">${esc(k.name)}</button>`).join("") : ""}${isExample ? "" : `<button class="btn small" id="pAdd">+ Add a student</button>`}</div>
      </section>
      <section class="ptiles" aria-label="This week">
        ${tile("Streak", st ? `${st} day${st === 1 ? "" : "s"}` : "Not yet", st ? "in a row with recall done" : "a day counts once recall is done", "--g2")}
        ${tile("Recall this week", `${w.recallDays} of 7 days`, w.answered ? `${w.answered} question${w.answered === 1 ? "" : "s"} answered` : "nothing answered yet", "--g5")}
        ${tile("Remembered", w.rate === null ? "—" : `${w.rate}%`, w.answered ? `${w.got} got it, ${w.again} to go again` : "of this week's recall", "--g4")}
        ${tile("Focus", w.mins >= 60 ? `${Math.floor(w.mins / 60)} h ${w.mins % 60} min` : `${w.mins} min`, "studying with the Focus timer this week", "--g6")}
      </section>
      <section class="pcard"><h2>The last two weeks</h2>${fortnight(p)}
        <p class="plegend"><span><i class="lg got"></i>Got it</span><span><i class="lg again"></i>Again (comes back sooner)</span><span><i class="lg done"></i>Recall done</span></p></section>
      <div class="pcols">
        <section class="pcard"><h2>Subjects</h2>
          ${p.subjects.length ? `<ul class="psubjects">${p.subjects.map(s => subject(s)).join("")}</ul><p class="muted small">${mastered} of ${total} marker${total === 1 ? "" : "s"} mastered. A marker is something they chose to understand; it moves from unsure to mastered as recall goes well.</p>` : `<p class="muted">No markers yet. They'll show up here as your student marks things in their notes.</p>`}
          ${ask ? `<p class="pask"><b>Something to ask about:</b> ${esc(ask.name)} has ${ask.unsure} marker${ask.unsure === 1 ? "" : "s"} still unsure. "What's been tricky in ${esc(ask.name)}?" usually starts a good conversation.</p>` : ""}
        </section>
        <section class="pcard"><h2>Learning map</h2>${starMap(p)}<p class="muted small">Every marker is a star, grouped by subject. They brighten as they're mastered; the newest are nearest the middle.</p></section>
      </div>
      ${isExample ? "" : `<p class="muted small pfoot">${esc(p.name)} chose to share this with you, and can stop at any time. <button class="linkbtn" id="pUnlink">Disconnect</button></p>`}`;
    root.querySelectorAll<HTMLButtonElement>("[data-kid]").forEach(b => b.onclick = () => { picked = b.dataset.kid!; void draw(); });
    root.querySelector<HTMLElement>("#pAdd")?.addEventListener("click", () => addScreen(kids, true));
    root.querySelector<HTMLElement>("#pLeave")?.addEventListener("click", () => { example = false; void draw(); });
    const un = root.querySelector<HTMLElement>("#pUnlink");
    if (un) armButton(un, "Disconnect", "Tap again to disconnect", async () => { try { await src.unlink(kid.id); picked = null; void draw(); } catch (err) { toast((err as Error).message); } });
  }

  void draw();
  return () => { alive = false; document.removeEventListener("visibilitychange", refreshSoon); root.remove(); };
}

/** Subject colours come from the student's synced data: only a plain hex colour is used. */
const safeColor = (c: string | undefined, fallback: string) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : fallback);
const tile = (label: string, big: string, small: string, c: string) =>
  `<div class="ptile" style="--tc:var(${c})"><span class="plabel">${esc(label)}</span><b>${esc(big)}</b><span class="muted small">${esc(small)}</span></div>`;

function fortnight(p: ParentProgress) {
  const days = [...Array(14)].map((_, i) => Date.now() - (13 - i) * DAY);
  const max = Math.max(4, ...days.map(t => (p.days[dayKey(t)]?.got || 0) + (p.days[dayKey(t)]?.again || 0)));
  return `<div class="pbars" role="img" aria-label="${esc(days.map(t => { const d = p.days[dayKey(t)]; return `${new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}: ${d ? `${d.got} got it, ${d.again} again` : "none"}`; }).join("; "))}">${days.map(t => {
    const k = dayKey(t), d = p.days[k] || { got: 0, again: 0, mins: 0 }, done = p.studyDays.includes(k) || d.got + d.again > 0;
    return `<div class="pday${k === dayKey(Date.now()) ? " today" : ""}"><div class="pcol"><i class="again" style="height:${100 * d.again / max}%"></i><i class="got" style="height:${100 * d.got / max}%"></i></div><span class="pdone${done ? " on" : ""}"></span><span class="pdow">${new Date(t).toLocaleDateString(undefined, { weekday: "narrow" })}</span></div>`;
  }).join("")}</div>`;
}

function subject(s: ParentProgress["subjects"][number]) {
  const t = Math.max(1, s.total), c = safeColor(s.color, "var(--g5)");
  return `<li><span class="pname"><i style="background:${c}"></i>${esc(s.name)}</span>
    <span class="pstack" role="img" aria-label="${s.unsure} unsure, ${s.getting} getting there, ${s.mastered} mastered"><i class="u" style="width:${100 * s.unsure / t}%"></i><i class="g" style="width:${100 * s.getting / t}%"></i><i class="m" style="width:${100 * s.mastered / t}%;background:${c}"></i></span>
    <span class="pcount">${s.mastered}<span class="muted">/${s.total}</span></span></li>`;
}

/** Stars on a dark sky: a wedge per subject, older markers further out, brighter as they're mastered. */
function starMap(p: ParentProgress) {
  const n = Math.max(1, p.subjects.length), W = 320, R = 140, cx = W / 2, cy = W / 2;
  const newest = Math.max(0, ...p.stars.map(s => s.at)), oldest = Math.min(newest, ...p.stars.map(s => s.at || newest));
  const rnd = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
  const dots = p.stars.slice(0, 600).map((s, i) => {
    const age = newest > oldest ? (newest - (s.at || oldest)) / (newest - oldest) : rnd(i);
    const a = (s.s + .12 + rnd(i * 3) * .76) / n * Math.PI * 2 - Math.PI / 2, r = 18 + age * (R - 24) + rnd(i * 7) * 10;
    const col = safeColor(p.subjects[s.s]?.color, "#ffffff"), size = s.m === 2 ? 2.6 : s.m === 1 ? 1.9 : 1.3, op = s.m === 2 ? 1 : s.m === 1 ? .7 : .4;
    return `<circle cx="${(cx + Math.cos(a) * r).toFixed(1)}" cy="${(cy + Math.sin(a) * r).toFixed(1)}" r="${size}" fill="${s.m === 2 ? col : "#fff"}" opacity="${op}"${s.m === 2 ? ' class="bright"' : ""}/>`;
  }).join("");
  const labels = p.subjects.slice(0, 8).map((s, i) => { const a = (i + .5) / n * Math.PI * 2 - Math.PI / 2; return `<text x="${(cx + Math.cos(a) * (R - 22)).toFixed(0)}" y="${(cy + Math.sin(a) * (R - 22)).toFixed(0)}" text-anchor="middle">${esc(s.name.slice(0, 16))}</text>`; }).join("");
  return `<svg class="psky" viewBox="0 0 ${W} ${W}" role="img" aria-label="${p.stars.length} markers, ${p.stars.filter(s => s.m === 2).length} mastered"><circle cx="${cx}" cy="${cy}" r="${R + 14}" class="pskybg"/>${dots}${labels}</svg>`;
}
