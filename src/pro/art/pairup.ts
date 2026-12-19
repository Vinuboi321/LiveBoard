/* Pair Up's art drawn in code (first plain version; the look workstream owns this file once it's on main). */

/** The game card's art on the games tab (inside `.pgart`). */
export const pairupCard = () => `<span class="pucard">${["Q", "A", "A", "Q", "Q", "A"].map((k, i) => `<i class="${i === 1 || i === 3 ? "m" : ""}">${k}</i>`).join("")}</span>`;
