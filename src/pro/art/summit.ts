/** The scarf and jacket distinguish the two climbers even on a shared step. */
export const climber = () => `<svg viewBox="0 0 42 48" aria-hidden="true" stroke="#24213c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
  <path d="M14 34L11 44H17M24 34L25 44H31M34 28L37 45" fill="none" stroke-width="4"/>
  <rect x="3" y="22" width="12" height="15" rx="4" fill="var(--mark)"/>
  <path d="M11 37L12 20H27L30 36Z" fill="currentColor"/>
  <path d="M26 26L33 29L37 23" fill="none" stroke-width="5"/>
  <circle cx="20" cy="15" r="13" fill="currentColor"/>
  <rect x="13" y="12" width="20" height="11" rx="5.5" fill="#fff"/>
  <path d="M20 16V18M27 16V18M6 27L2 31"/>
  <path d="M10 24L29 25V30L10 29Z" fill="var(--mark)"/>
</svg>`;

export const summitCard = () => `<span class="sucard">${Array.from({ length: 6 }, (_, i) => `<i style="--n:${i}"></i>`).join("")}<b>${climber()}</b></span>`;
