/* In a note the app's top line (search, themes, Review, settings, Focus) waits past the top edge (src/editor/noteBar.ts).
   `top(page)` makes a click on one of its buttons do what a person does: pull the tab at the edge first. */
const LINE = /^(header\.top |\.top )?(#(focusBtn|searchBtn|settingsBtn|paletteBtn|themeBtn|rvBtn|proBtn|discussionJoin|feedbackBtn|syncState)|\.brand|\.focusbtn)\b/;
async function down(page) {
  if (!(await page.$("#barPull[aria-expanded='false']"))) return;
  if (await page.evaluate(() => !!document.querySelector('[aria-modal="true"], .fcback'))) return;
  await page.click("#barPull"); await page.waitForTimeout(380);
}
module.exports = page => {
  const raw = page.click.bind(page);
  page.click = async (sel, o) => { if (typeof sel === "string" && LINE.test(sel)) await down(page); return raw(sel, o); };
  return page;
};
module.exports.down = down;
