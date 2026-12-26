import { type Project, projectBpm } from "../project/useProject";
import { kindFilters, type PickedKind } from "./kinds";

/** Which sounds to look through. The filters then narrow these down. */
export type Place =
  | { view: "all" }
  | { view: "favorites" }
  | { view: "missing" }
  /** Without the sounds of the shared library that are only online. */
  | { view: "here" }
  /** Sounds that were dragged out of the app, the latest first. */
  | { view: "recent" }
  // Without a collection to show, the id is null.
  | { view: "collections"; id: number | null };

export interface Filters {
  place: Place;
  /** Words from names, tags and authors. */
  search: string;
  /** Sorts by how well sounds fit this text, instead of searching for its words. */
  description: string | null;
  /** Sorts by how alike sounds are to this one, instead of searching. */
  similar: { id: number; filename: string } | null;
  kind: PickedKind | null;
  type: "" | "one_shot" | "loop";
  key: string;
  tag: string;
  /** As typed, so these may not be numbers. */
  bpmMin: string;
  bpmMax: string;
  /** Leaves out sounds that do not go with the project. */
  fitsProject: boolean;
  project: Project;
}

export const NO_FILTERS: Filters = {
  place: { view: "all" },
  search: "",
  description: null,
  similar: null,
  kind: null,
  type: "",
  key: "",
  tag: "",
  bpmMin: "",
  bpmMax: "",
  fitsProject: false,
  project: { bpm: "", key: "" },
};

/** The filters as the API reads them. The same filters always give the same text. */
export function toQuery(filters: Filters): string {
  const { place, search, description, similar, kind, type, key, tag, bpmMin, bpmMax } = filters;
  const query = new URLSearchParams(kind ? kindFilters(kind) : []);
  if (place.view === "favorites") query.set("favorite", "true");
  if (place.view === "recent") query.set("recently_used", "true");
  if (place.view === "here") query.set("on_this_computer", "true");
  if (place.view === "missing") query.set("missing", "true");
  if (place.view === "collections" && place.id !== null) {
    query.set("collection", String(place.id));
  }
  if (similar) query.set("similar", String(similar.id));
  else if (description !== null) query.set("description", description);
  else if (search.trim()) query.set("q", search.trim());
  if (type) query.set("sample_type", type);
  if (key) query.set("key", key);
  if (tag) query.set("tags", tag);
  if (Number(bpmMin) > 0) query.set("bpm_min", bpmMin.trim());
  if (Number(bpmMax) > 0) query.set("bpm_max", bpmMax.trim());
  if (filters.fitsProject) {
    const { project } = filters;
    if (projectBpm(project) !== null) query.set("project_bpm", project.bpm.trim());
    if (project.key) query.set("project_key", project.key);
  }
  return query.toString();
}

/** Each filter in use, with the filters that are left when it is removed. */
export function filtersInUse(filters: Filters): { label: string; rest: Filters }[] {
  const { search, description, similar, kind, type, key, tag, bpmMin, bpmMax } = filters;
  const all: [string, Partial<Filters>][] = [
    [`Search: ${description ?? search.trim()}`, { search: "", description: null }],
    [`Similar to: ${similar?.filename ?? ""}`, { similar: null }],
    [`Kind: ${kind?.part ?? kind?.kind.name ?? ""}`, { kind: null }],
    [type === "loop" ? "Loops" : "One-shots", { type: "" }],
    [`Key: ${key}`, { key: "" }],
    [`Tag: ${tag}`, { tag: "" }],
    [`BPM: ${bpmMin || "any"} to ${bpmMax || "any"}`, { bpmMin: "", bpmMax: "" }],
    ["Fits my project", { fitsProject: false }],
  ];
  const now = toQuery(filters);
  return all
    .map(([label, removed]) => ({ label, rest: { ...filters, ...removed } }))
    .filter(({ rest }) => toQuery(rest) !== now);
}
