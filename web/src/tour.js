// The first-time walkthrough on the app page: four short steps shown in a card above the form, each pointing at
// the part of the page it describes. Shown once; "Skip" or "Done" remembers that in this browser (localStorage),
// and "Show the tour" brings it back. A card rather than an overlay, so it never blocks the page.

const KEY = "mippr-tour-done";

export const STEPS = [
  { target: "#measure .hint", title: "Print a sheet",
    text: "Every photo is taken on a printed MIPPR sheet, printed at actual size on matte paper. Put one particle in the middle of each box, not touching a line." },
  { target: "#measure .fields", title: "Enter the sample",
    text: "A sample ID is all that's needed; the photos are named from it (S042-P01, …). The other details go into every row of the results. Add the sample amount to get particles per litre or per gram." },
  { target: "#measure .camera-buttons", title: "Add the photos",
    text: "Upload photos from this computer, take them with this device's camera, or use your phone as the camera. Keep all four black corner squares in the photo, in even light, without flash." },
  { target: "#run", title: "Measure, then check",
    text: "Press Measure. Particles the app is unsure about come first: confirm, reject or relabel them, then download the results or save them to your Google Drive. Everything runs in this browser." },
];

const seen = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false; // storage blocked: show it, it can always be skipped
  }
};
const remember = () => {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* storage blocked: nothing to remember */
  }
};

/** Set up the tour on the app page: shown now if it hasn't been finished or skipped here before. */
export function setUpTour(doc = document) {
  const main = doc.querySelector("main#app");
  const measure = doc.querySelector("#measure");
  if (!main || !measure) return null;
  const card = doc.createElement("aside");
  card.className = "tour";
  card.id = "tour";
  card.setAttribute("aria-label", "A quick tour of this page");
  card.hidden = true;
  main.insertBefore(card, measure);
  let at = 0;
  let lit = null;

  const highlight = (el) => {
    lit?.classList.remove("tour-target");
    lit = el;
    el?.classList.add("tour-target");
  };
  const close = () => {
    card.hidden = true;
    highlight(null);
    remember();
  };
  const show = (i) => {
    at = i;
    const s = STEPS[i];
    const last = i === STEPS.length - 1;
    card.innerHTML = `
      <p class="tour-count">Quick tour · ${i + 1} of ${STEPS.length}</p>
      <h2>${s.title}</h2>
      <p>${s.text}${i === 0 ? ' <a href="index.html#sheets">Download the sheets</a> · <a href="help.html#photo-tips">Good and bad photos</a>' : ""}</p>
      <div class="buttons">
        ${i ? '<button type="button" data-tour="back">Back</button>' : ""}
        <button type="button" class="primary" data-tour="${last ? "done" : "next"}">${last ? "Done" : "Next"}</button>
        ${last ? "" : '<button type="button" class="link" data-tour="skip">Skip the tour</button>'}
      </div>`;
    card.hidden = false;
    highlight(doc.querySelector(s.target));
  };
  card.addEventListener("click", (e) => {
    const act = e.target.closest("[data-tour]")?.dataset.tour;
    if (act === "next") show(at + 1);
    else if (act === "back") show(at - 1);
    else if (act === "done" || act === "skip") close();
  });
  card.addEventListener("keydown", (e) => e.key === "Escape" && close());

  // "Show the tour" link, kept after the page's intro.
  const again = doc.createElement("button");
  again.type = "button";
  again.className = "link tour-again";
  again.id = "tour-again";
  again.textContent = "Show the tour";
  again.addEventListener("click", () => {
    show(0);
    card.scrollIntoView({ block: "nearest" });
  });
  measure.querySelector(".hint")?.append(" ", again);

  if (!seen()) show(0);
  return { show, close, card };
}
