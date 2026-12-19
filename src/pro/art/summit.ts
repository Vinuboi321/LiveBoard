/* Summit's art drawn in code (first plain version; the look workstream owns this file once it's on main). */

/** A climber on the mountain (inside `.suclimber`). */
export const climber = () => "🧗";

/** The game card's art on the games tab (inside `.pgart`). */
export const summitCard = () => `<span class="sucard">${[...Array(6)].map((_, i) => `<i style="--n:${i}"></i>`).join("")}<b>🧗</b></span>`;
