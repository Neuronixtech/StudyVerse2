/**
 * Runs in the page, where the document's own scripts are off. It decides what CSS cannot:
 *  - [data-columns="4 2 1"]: the most columns in which every child fits on one line, by
 *    its natural width. The style reads the number from --columns.
 *  - [data-fit]: content wider than its place (a long formula, a wide table) is scaled
 *    down until it fits.
 */
export async function arrange() {
  await document.fonts.ready;
  // The page area of the document, so that everything is measured at its printed width.
  document.body.style.width = getComputedStyle(document.body).getPropertyValue("--page-width");
  for (const image of document.images)
    if (!image.complete || !image.naturalWidth) return { problem: "A picture cannot be shown." };
  for (const font of document.fonts)
    if (font.status === "error") return { problem: "A font cannot be loaded." };

  for (const list of document.querySelectorAll("[data-columns]")) {
    const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
    list.style.setProperty("--columns", "1");
    list.classList.add("measuring");
    const widest = Math.max(0, ...[...list.children].map((child) => child.getBoundingClientRect().width));
    list.classList.remove("measuring");
    const width = list.clientWidth;
    const fits = (n) => (width - gap * (n - 1)) / n >= widest;
    const columns = list.dataset.columns.split(" ").map(Number);
    list.style.setProperty("--columns", String(columns.find(fits) ?? columns.at(-1)));
  }
  for (const box of document.querySelectorAll("[data-fit]")) {
    // Twice: at a smaller size, spaces and line breaks can fall differently.
    for (let zoom = 1, i = 0; i < 2 && box.scrollWidth > box.clientWidth + 1; i++) {
      zoom *= box.clientWidth / box.scrollWidth;
      box.firstElementChild.style.zoom = String(Math.max(0.35, zoom * 0.99));
    }
  }
  return {};
}
