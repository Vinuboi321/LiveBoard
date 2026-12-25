import { GOOGLE } from "./importers";
import { toast } from "./util";

/* Dropping lecture files anywhere on LiveBoard brings them in as notes, the same as picking them. A picture dropped on a
   note's page is the note's own (noteView.ts), and a screen with its own place to drop things (Pro) keeps it: both mark
   the drop as handled first. Without this the browser would leave LiveBoard and open the file itself. */
export function installDrop(bring: (files: File[]) => void) {
  const here = () => (!location.hash || location.hash.startsWith("#note-")) && !document.querySelector('[aria-modal="true"]');
  const carries = (e: DragEvent, type: string) => !!e.dataTransfer?.types.includes(type);
  const light = (on: boolean) => document.body.classList.toggle("filedrag", on);
  let gone = 0;
  addEventListener("dragover", e => {
    if (!carries(e, "Files")) return;
    e.preventDefault();
    light(here());
    clearTimeout(gone); // dragover repeats while a file hovers; when it stops, the file has left the window
    gone = window.setTimeout(() => light(false), 220);
  });
  addEventListener("drop", e => {
    clearTimeout(gone); light(false);
    if (e.defaultPrevented) return;
    if (carries(e, "Files")) {
      e.preventDefault();
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length || !here()) return;
      const pictures = files.filter(f => f.type.startsWith("image/"));
      if (pictures.length === files.length) { toast("Pictures go inside a note: open one and drop them on the page."); return; }
      bring(files.filter(f => !pictures.includes(f)));
    } else if (!inText(e.target) && here() && isGoogle(e.dataTransfer?.getData("text/uri-list") || e.dataTransfer?.getData("text/plain"))) { e.preventDefault(); toast(GOOGLE, 8000); }
  });
  // a Google Docs link pasted anywhere but into writing was meant as an import
  addEventListener("paste", e => { if (!inText(e.target) && here() && isGoogle(e.clipboardData?.getData("text/plain"))) toast(GOOGLE, 8000); });
}
const inText = (t: EventTarget | null) => t instanceof Element && !!t.closest("input, textarea, [contenteditable='true']");
const isGoogle = (s: string | undefined) => /^\s*https:\/\/(docs|drive)\.google\.com\/\S+\s*$/i.test(s || "");
