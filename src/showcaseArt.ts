// The three illustrations share a baseline. Each is the face of a real button.
export function chapterArt(index: number, student: boolean) {
  const accent = ["#6af1ce", "#ffc883", "#c3a9ff"][index];
  const title = [student ? "Inside a lecture" : "Inside a notebook", "Morning Recall", "Learning map"][index];
  const caption = [student ? "Why does ATP form?" : "Why space out practice?", "Test the same passage", "See what changed"][index];
  const graphic = [
    `<g transform="rotate(-11 94 53)">
      <rect x="56" y="20" width="76" height="68" rx="9" fill="#6552a7"/>
      <rect x="63" y="14" width="76" height="68" rx="9" fill="#fbfaff"/>
      <path d="M75 28h29M75 40h50M75 50h43M75 61h49M75 71h22" stroke="#b6acd6" stroke-width="3" stroke-linecap="round"/>
      <rect x="71" y="35" width="56" height="10" fill="${accent}" rx="3"/>
      <path d="M75 40h46" stroke="#236466" stroke-width="2" stroke-linecap="round"/>
      <path d="M124 40h17V26" stroke="#188d87" stroke-width="2" fill="none"/>
      <circle cx="141" cy="25" r="10" fill="${accent}" stroke="#32246c" stroke-width="3"/>
      <circle cx="141" cy="25" r="3" fill="#30205b"/>
    </g>`,
    `<g transform="translate(99 51)">
      <circle r="37" fill="#291f53" stroke="#6759a1" stroke-width="2"/>
      <circle r="29" stroke="#a297cd" stroke-width="4" stroke-dasharray="1.4 6.19" fill="none"/>
      <path d="M0 -37a37 37 0 1 1 -34 22M-40 -10l7 -9 5 10" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M-8 -8C-8 -21 13 -19 9 -6C7 0 0 -2 0 5M0 14v.2" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none"/>
    </g>`,
    `<path d="M46 65L72 30 98 54 135 20 155 52 122 78 98 54 46 65M72 30L135 20M98 54L155 52" stroke="#a79cd9" stroke-width="1.4" fill="none"/>
    ${[[46,65,4],[72,30,6],[98,54,8],[135,20,5],[155,52,4],[122,78,5]].map(([x,y,r],i) => `<g transform="translate(${x} ${y})" fill="${i === 2 ? '#6af1ce' : i === 3 ? '#ffc883' : accent}"><circle r="${r*2}" opacity=".18"/><circle r="${r}"/><circle r="${r/2}" fill="white"/></g>`).join("")}`
  ][index];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 158" aria-hidden="true">
    <defs><radialGradient id="chapter${index}" cx=".5" cy=".3" r=".85"><stop stop-color="#4c3b88"/><stop offset="1" stop-color="#21183f"/></radialGradient></defs>
    <rect width="200" height="158" rx="18" fill="url(#chapter${index})"/>
    <g fill="${accent}" font-family="Arial,sans-serif"><text x="14" y="23" font-size="11" font-weight="bold">0${index+1}</text>
    <path d="M173 25l10 -10m-9 0h9v9" fill="none" stroke="currentColor" color="${accent}" stroke-width="1.8"/>
    ${graphic}
    <text x="14" y="117" font-size="17" font-weight="bold" fill="white">${title}</text>
    <text x="14" y="138" font-size="13" fill="#e1dbfa">${caption}</text></g></svg>`;
}
