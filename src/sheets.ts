/* Note themes: the colour of a note's sheet. Each note keeps its own (it syncs with the note); unset follows the app's
   theme. A dark sheet (Blueprint, Chalkboard, Night) shows black ink as light ink, like dark mode does. */
export interface Sheet { id: string; name: string; bg: string; dark?: boolean }
export const SHEETS: Sheet[] = [
  { id: "", name: "Match app", bg: "var(--paper)" },
  { id: "white", name: "White", bg: "#FFFFFF" },
  { id: "cream", name: "Cream", bg: "#FBF5E6" },
  { id: "legal", name: "Legal pad", bg: "#FFF6BF" },
  { id: "rose", name: "Blush", bg: "#FDEEF1" },
  { id: "mint", name: "Mint", bg: "#E9F6EF" },
  { id: "sky", name: "Sky", bg: "#EAF3FD" },
  { id: "kraft", name: "Kraft", bg: "#D9BC91" },
  { id: "blueprint", name: "Blueprint", bg: "#1F4F8A", dark: true },
  { id: "chalk", name: "Chalkboard", bg: "#22392E", dark: true },
  { id: "night", name: "Night", bg: "#16161F", dark: true }
];
export const SHEET_IDS = SHEETS.map(s => s.id).filter(Boolean);
export const isDarkSheet = (id: string | null | undefined) => !!id && !!SHEETS.find(s => s.id === id)?.dark;
