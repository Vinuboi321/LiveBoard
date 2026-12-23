import type { Paper } from "./types";

/*
  A new note starts with a choice of paper, the way a new notebook does: Blank, Lined, Graph or Dotted.
  Resolves with the paper picked, or null if the picker was closed (Esc, ×, or a tap outside).
*/
export const NEW_PAPERS: [Paper, string, string][] = [
  ["blank", "Blank", "An open page for typing and sketching"],
  ["ruled", "Lined", "Writing rests on the rules, with a margin"],
  ["graph", "Graph", "A square grid for maths, charts and diagrams"],
  ["dotted", "Dotted", "A dot grid for bullet journals and mind maps"]
];

let open: Promise<Paper | null> | null = null;

/** `first`: the paper to offer first (Add page offers the last page's paper first, then the others). */
export function pickPaper(o: { title?: string; sub?: string; first?: Paper } = {}): Promise<Paper | null> {
  if (open) return open; // a second tap while it's up shows the same picker
  const list = o.first ? [...NEW_PAPERS.filter(p => p[0] === o.first), ...NEW_PAPERS.filter(p => p[0] !== o.first)] : NEW_PAPERS;
  open = new Promise<Paper | null>(resolve => {
    const back = document.createElement("div");
    back.className = "newpaper";
    back.innerHTML = `<div class="npcard" role="dialog" aria-modal="true" aria-labelledby="npTitle">
      <button class="npx" type="button" aria-label="Cancel">×</button>
      <h2 id="npTitle">${o.title || "New note"}</h2>
      <p class="npsub">${o.sub || "Pick the paper. You can switch it later from the top of the page."}</p>
      <div class="npgrid" role="group" aria-label="Paper">
        ${list.map(([k, l, d], i) => `<button type="button" class="npopt${o.first === k ? " same" : ""}" data-newpaper="${k}" style="--i:${i}"><span class="npsheet ${k}" aria-hidden="true"><i></i><u></u></span><b>${l}</b><small>${o.first === k ? "Same as the last page" : d}</small></button>`).join("")}
      </div>
    </div>`;
    const prev = document.activeElement as HTMLElement | null;
    const done = (p: Paper | null) => {
      removeEventListener("keydown", onKey, true);
      back.classList.add("closing");
      setTimeout(() => back.remove(), 160);
      open = null;
      prev?.focus?.();
      resolve(p);
    };
    const opts = () => [...back.querySelectorAll<HTMLButtonElement>(".npopt")];
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); return; }
      const i = opts().indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key) && i >= 0) {
        e.preventDefault();
        const n = opts().length, step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
        opts()[(i + step + n) % n].focus();
      } else if (/^[1-4]$/.test(e.key)) { e.preventDefault(); done(list[+e.key - 1][0]); }
    };
    back.addEventListener("click", e => {
      const t = e.target as HTMLElement;
      const b = t.closest<HTMLButtonElement>("[data-newpaper]");
      if (b) done(b.dataset.newpaper as Paper);
      else if (t === back || t.closest(".npx")) done(null);
    });
    addEventListener("keydown", onKey, true);
    document.body.appendChild(back);
    opts()[0].focus();
  });
  return open;
}
