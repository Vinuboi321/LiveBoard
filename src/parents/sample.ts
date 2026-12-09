import type { ParentProgress } from "../sync";

/** A made-up student for the example and the preview: a few weeks of recall that mostly gets done, three subjects. */
export function sampleProgress(name: string, now = Date.now()): ParentProgress {
  const DAY = 864e5, key = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const rnd = (i: number) => { const x = Math.sin(i * 91.17 + 3.7) * 10000; return x - Math.floor(x); };
  const days: ParentProgress["days"] = {}, studyDays: string[] = [];
  for (let i = 30; i >= 0; i--) {
    if (i === 0 || (i === 9 || i === 10 || i === 17)) continue; // today not done yet; a missed weekend and a day
    const n = 3 + Math.floor(rnd(i) * 6), again = Math.floor(n * (.15 + rnd(i + 50) * .3));
    days[key(now - i * DAY)] = { got: n - again, again, mins: rnd(i + 9) > .45 ? 15 + Math.floor(rnd(i + 3) * 40) : 0 };
    studyDays.push(key(now - i * DAY));
  }
  const subjects = [
    { name: "AP Biology", color: "#2EC4B6", unsure: 4, getting: 7, mastered: 12, total: 23 },
    { name: "Calculus", color: "#3A86FF", unsure: 6, getting: 5, mastered: 8, total: 19 },
    { name: "US History", color: "#FF9F1C", unsure: 1, getting: 4, mastered: 9, total: 14 }
  ];
  const stars: ParentProgress["stars"] = [];
  subjects.forEach((s, si) => {
    const ms = [...Array(s.unsure).fill(0), ...Array(s.getting).fill(1), ...Array(s.mastered).fill(2)];
    ms.forEach((m, j) => stars.push({ s: si, m, at: now - (m === 2 ? 12 + rnd(si * 40 + j) * 40 : m === 1 ? 4 + rnd(j + 7) * 10 : rnd(j + 3) * 5) * DAY }));
  });
  return { name, studyDays, days, subjects, stars: stars.sort((a, b) => b.at - a.at) };
}
