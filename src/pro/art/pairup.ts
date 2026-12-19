/** The two lifted cards form a matching question and answer. */
export const pairupCard = () => `<span class="pucard">${["Q", "A", "A", "Q", "Q", "A"].map((k, i) =>
  `<i class="${i === 1 || i === 4 ? "m" : ""}">${k}</i>`).join("")}</span>`;
