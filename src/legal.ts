/* Links to the Privacy Policy and Terms (public/privacy.html, public/terms.html). The single-file preview has no pages
   of its own beside it, so there they point at the live site. */
const LIVE = "https://liveboard-jet.vercel.app";
export const legalUrl = (page: "privacy" | "terms" | "cookies" | "delete-account" | "licenses") => `${import.meta.env.VITE_ARTIFACT ? LIVE : ""}/${page}.html`;
