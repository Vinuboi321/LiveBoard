import type { ParentProgress, ParentStar } from "../sync";

/** A made-up student for the example and the preview: a month of recall that mostly gets done, three subjects, one of
 *  them (Calculus) where they're struggling. */
export function sampleProgress(name: string, now = Date.now()): ParentProgress {
  const DAY = 864e5, key = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const rnd = (i: number) => { const x = Math.sin(i * 91.17 + 3.7) * 10000; return x - Math.floor(x); };
  const days: ParentProgress["days"] = {}, studyDays: string[] = [];
  for (let i = 34; i >= 1; i--) {
    if (i === 9 || i === 10 || i === 17 || i === 24) continue; // a missed weekend and a couple of days
    const n = 3 + Math.floor(rnd(i) * 6), again = Math.floor(n * (.15 + rnd(i + 50) * .3));
    days[key(now - i * DAY)] = { got: n - again, again, mins: rnd(i + 9) > .4 ? 15 + Math.floor(rnd(i + 3) * 40) : 0 };
    studyDays.push(key(now - i * DAY));
  }
  const subjects = [
    { name: "AP Biology", color: "#2EC4B6", unsure: 4, getting: 7, mastered: 12, total: 23, stuck: 1, behind: 0, fresh: 3, questions: 2 },
    { name: "Calculus", color: "#3A86FF", unsure: 6, getting: 5, mastered: 8, total: 19, stuck: 3, behind: 2, fresh: 4, questions: 3 },
    { name: "US History", color: "#FF9F1C", unsure: 1, getting: 4, mastered: 9, total: 14, stuck: 0, behind: 0, fresh: 1, questions: 0 }
  ];
  const types = ["explain", "question", "math", "explain", "visual", "link"];
  const stars: ParentStar[] = [];
  subjects.forEach((s, si) => {
    const ms = [...Array(s.unsure).fill(0), ...Array(s.getting).fill(1), ...Array(s.mastered).fill(2)];
    ms.forEach((m, j) => stars.push({ s: si, m, n: si * 10 + Math.floor(j / 4), t: si === 1 ? (j % 3 ? "math" : "question") : types[j % types.length], d: m < 2 && j % 5 === 0,
      at: now - (m === 2 ? 12 + rnd(si * 40 + j) * 40 : m === 1 ? 4 + rnd(j + 7) * 10 : rnd(j + 3) * 12) * DAY }));
  });
  return { name, studyDays, days, subjects, stars: stars.sort((a, b) => b.at - a.at) };
}
