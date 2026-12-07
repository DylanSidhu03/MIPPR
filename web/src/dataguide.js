// The data guide (data.html): find a column or flag, and download the guide as a CSV data dictionary.
// Each table row names the columns it describes in data-col (several separated by spaces; "s:" marks summary.csv, "c:" concentrations.csv).

const rows = [...document.querySelectorAll("table.guide tbody tr")];
const search = document.querySelector("#guide-search");
const count = document.querySelector("#guide-count");

/** The section a row is in: the nearest heading before its table. */
function sectionOf(tr) {
  let el = tr.closest("table");
  while ((el = el.previousElementSibling)) if (/^H[23]$/.test(el.tagName)) return el.textContent.trim();
  return "";
}

function filter() {
  const q = search.value.trim().toLowerCase();
  let shown = 0;
  for (const tr of rows) {
    const hit = !q || `${tr.dataset.col ?? ""} ${tr.textContent}`.toLowerCase().includes(q);
    tr.hidden = !hit;
    if (hit) shown++;
  }
  for (const table of document.querySelectorAll("table.guide")) {
    table.classList.toggle("no-match", ![...table.tBodies[0].rows].some((r) => !r.hidden));
  }
  count.textContent = q ? (shown ? `${shown} matching row${shown === 1 ? "" : "s"}` : "Nothing matches. Try part of a name, e.g. \"width\".") : "";
}
search.addEventListener("input", filter);

const cell = (v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/** One line per column, flag and photo check: file, name, section, kind, unit or range, meaning. */
export function dictionaryRows(doc = document) {
  const out = [["file", "name", "section", "kind", "unit_or_range", "meaning"]];
  for (const tr of doc.querySelectorAll("table.guide tbody tr[data-col]")) {
    const tds = [...tr.cells].map((td) => td.textContent.replace(/\s+/g, " ").trim());
    const table = tr.closest("table");
    const section = sectionOf(tr);
    for (const raw of tr.dataset.col.split(" ")) {
      const summary = raw.startsWith("s:");
      const conc = raw.startsWith("c:");
      const name = raw.replace(/^[sc]:/, "");
      if (table.classList.contains("flags")) out.push(["particles.csv", name, "Flags", "flag", "True/False", `Set when: ${tds[1]}. ${tds[2]}`]);
      else if (table.classList.contains("checks")) out.push(["run.json", name, "Photo checks", "photo check", "", `Set when: ${tds[1]}. What to do: ${tds[2]}`]);
      else if (summary) out.push(["summary.csv", name, "summary.csv", "derived", "", tds[1]]);
      else if (conc) out.push(["concentrations.csv", name, "concentrations.csv", "derived", "", tds[1]]);
      else out.push(["particles.csv", name, section, tds[1], tds[2], tds[3]]);
    }
  }
  return out;
}

document.querySelector("#guide-download").addEventListener("click", () => {
  const csv = dictionaryRows().map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "mippr_data_dictionary.csv",
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
