import { parseBrochureCostingPdf } from "../lib/itinerary-costing-pdf";

const input = document.querySelector<HTMLInputElement>("#costing-pdf-input");
const status = document.querySelector<HTMLElement>("#status");
const errorBox = document.querySelector<HTMLElement>("#error-box");
const preview = document.querySelector<HTMLElement>("#preview");
if (!input || !status || !errorBox || !preview) throw new Error("Local preview markup unavailable.");

function addText(parent: HTMLElement, tag: string, value: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  parent.append(node);
  return node;
}
function replaceList(selector: string, values: readonly string[]): void {
  const list = document.querySelector<HTMLElement>(selector);
  if (!list) return;
  list.replaceChildren();
  for (const value of values.length ? values : ["Not found in the uploaded PDF."]) {
    addText(list, "li", value);
  }
}
function metadataItem(label: string, value: string): void {
  const parent = document.querySelector<HTMLElement>("#metadata");
  if (!parent) return;
  const box = addText(parent, "div", "", "meta");
  addText(box, "dt", label);
  addText(box, "dd", value);
}
input.addEventListener("change", async () => {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  preview.hidden = true;
  errorBox.hidden = true;
  status.textContent = "Reading local PDF…";
  try {
    const parsed = await parseBrochureCostingPdf(await file.arrayBuffer(), file.name);
    const data = parsed.data;
    document.querySelector("#metadata")?.replaceChildren();
    metadataItem("Programme", data.title || "Needs review");
    metadataItem("Source query", parsed.sourceQuery || "Not found");
    metadataItem("Duration", `${data.nights ?? "—"} Nights / ${data.daysCount ?? "—"} Days`);
    metadataItem("Package route", `${data.startCity || "—"} → ${data.endCity || "—"}`);
    const tbody = document.querySelector<HTMLElement>("#day-rows");
    tbody?.replaceChildren();
    for (const day of data.days || []) {
      const row = addText(tbody!, "tr", "");
      for (const value of [String(day.day), day.route || "Not found", day.title || "Not found", day.meals || "—", day.overnightCity || "Departure / not found"]) {
        addText(row, "td", value);
      }
    }
    replaceList("#inclusions", data.inclusions || []);
    replaceList("#exclusions", data.exclusions || []);
    replaceList("#notes", data.notes || []);
    replaceList("#warnings", parsed.warnings);
    for (const [selector, count] of [
      ["#inclusions-head", (data.inclusions || []).length],
      ["#exclusions-head", (data.exclusions || []).length],
      ["#notes-head", (data.notes || []).length],
      ["#warnings-head", parsed.warnings.length],
    ] as const) {
      const element = document.querySelector<HTMLElement>(selector);
      if (element) element.textContent = element.textContent?.replace(/\s+\(\d+\)$/, "") + ` (${count})`;
    }
    status.textContent = `Preview generated for ${file.name}. ${data.days?.length || 0} days extracted. Review warnings; no data was saved.`;
    preview.hidden = false;
  } catch (error) {
    errorBox.textContent = error instanceof Error ? error.message : "Unable to read PDF locally.";
    errorBox.hidden = false;
    status.textContent = "PDF preview could not be generated.";
  }
});
