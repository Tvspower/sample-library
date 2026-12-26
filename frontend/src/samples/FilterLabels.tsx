import { type Project, projectBpm } from "../project/useProject";
import { type Filters, isRanked, type Sort } from "./filters";

interface Props {
  filters: Filters;
  onChange: (changes: Partial<Filters>) => void;
  onProject: (changes: Partial<Project>) => void;
}

const SORTS: Record<Exclude<Sort, "">, string> = {
  newest: "Newest first",
  bpm: "By BPM",
  random: "Shuffled",
};

/** What is chosen in the small window's folded filters. A click takes one away. */
export function FilterLabels({ filters, onChange, onProject }: Props) {
  const { place, type, fitsProject, project } = filters;
  const bpm = projectBpm(project);
  const labels: { text: string; remove: () => void }[] = [];
  const add = (text: string, remove: () => void) => labels.push({ text, remove });
  const showAll = () => {
    onChange({ place: { view: "all" } });
  };

  if (place.view === "favorites") add("Favorites", showAll);
  if (place.view === "recent") add("Recent", showAll);
  if (type) {
    add(type === "loop" ? "Loops" : "One-shots", () => {
      onChange({ type: "" });
    });
  }
  if (bpm !== null) {
    add(`${String(bpm)} BPM`, () => {
      onProject({ bpm: "" });
    });
  }
  if (project.key) {
    add(project.key, () => {
      onProject({ key: "" });
    });
  }
  if (fitsProject && (bpm !== null || project.key)) {
    add("Fits my project", () => {
      onChange({ fitsProject: false });
    });
  }

  if (filters.sort && !isRanked(filters)) {
    add(SORTS[filters.sort], () => {
      onChange({ sort: "" });
    });
  }

  if (labels.length === 0) return null;
  return (
    <div role="group" aria-label="Filters in use" className="flex flex-wrap gap-1.5 text-sm">
      {labels.map(({ text, remove }) => (
        <button
          key={text}
          aria-label={`Remove ${text}`}
          onClick={remove}
          className="h-7 rounded-lg bg-selected px-2.5 hover:bg-raised"
        >
          {text} <span className="text-soft">×</span>
        </button>
      ))}
    </div>
  );
}
