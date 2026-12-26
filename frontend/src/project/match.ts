import type { Sample } from "../api/client";
import { ROOTS } from "../samples/keys";

/** What makes a loop fit the project. */
export interface Match {
  /** Above 1 makes the loop faster. */
  speed: number;
  semitones: number;
  /** The BPM that programs such as FL Studio start from when they fit the loop to a project. */
  tempo: number | null;
  /** The BPM that the loop gets, such as 110 in a project of 220. Null without a project's BPM. */
  bpm: number | null;
}

// The backend refuses longer ones. They are songs, not loops.
const LONGEST_MS = 60_000;
// A folder with a BPM in its name can hold short hits too.
const SHORTEST_MS = 1000;
// Half a thousandth is 4 ms in an 8 second loop, which nobody hears.
const SAME_SPEED = 0.0005;

/** Whether a sound has a tempo to keep. Many loops have a BPM in their name, but not the word "loop". */
export function isLoop({ sample_type, bpm, duration_ms }: Sample): boolean {
  return (
    sample_type === "loop" ||
    (sample_type === "unknown" && bpm !== null && duration_ms >= SHORTEST_MS)
  );
}

/** The change that makes a loop fit, or null when it fits as it is or cannot be matched. */
export function matchOf(
  sample: Sample,
  projectBpm: number | null,
  projectKey: string,
): Match | null {
  if (!isLoop(sample) || sample.duration_ms > LONGEST_MS) return null;
  const { bpm } = sample;
  const exact = matchingSpeed(sample, projectBpm);
  const speed = Math.abs(exact - 1) < SAME_SPEED ? 1 : exact;
  const semitones = matchingSemitones(sample, projectKey);
  // An unsure BPM counts too: when it is wrong, it is nearly always half or double, which still fits.
  const tempo = bpm ? (projectBpm ?? bpm) : null;
  if (speed === 1 && semitones === 0 && tempo === null) return null;
  return { speed, semitones, tempo, bpm: bpm && projectBpm !== null ? bpm * exact : null };
}

/** The speed at which a loop goes with the project. A loop at half or double its BPM goes too. */
export function matchingSpeed(sample: Sample, projectBpm: number | null): number {
  if (!isLoop(sample) || !sample.bpm || projectBpm === null) return 1;
  const speed = projectBpm / sample.bpm;
  return speed / 2 ** Math.round(Math.log2(speed));
}

/** The shortest way to the notes of the project's key. */
function matchingSemitones({ category, key, key_unsure }: Sample, projectKey: string): number {
  // Drums sound worse in another pitch, and moving by a wrong guess makes a loop fit less.
  if (!key || key_unsure || !projectKey || category === "Drums") return 0;
  const up = (majorRoot(projectKey) - majorRoot(key) + 12) % 12;
  return up < 6 ? up : up - 12;
}

/** The major key with the same notes, as a number. A minor has the notes of C major. */
function majorRoot(key: string): number {
  const [root = "", mode] = key.split(" ");
  return ROOTS.indexOf(root) + (mode === "minor" ? 3 : 0);
}

/** Such as "110 BPM (half time), +3 semitones". Empty when only another program will fit the loop. */
export function describeMatch({ semitones, tempo, bpm }: Match): string {
  const changes = [];
  if (bpm !== null && tempo !== null) {
    const times = Math.round((tempo / bpm) * 100) / 100;
    const note = times === 2 ? " (half time)" : times === 0.5 ? " (double time)" : "";
    changes.push(`${String(Math.round(bpm * 10) / 10)} BPM${note}`);
  }
  if (semitones !== 0) {
    const count = Math.abs(semitones);
    changes.push(
      `${semitones > 0 ? "+" : "−"}${String(count)} ${count === 1 ? "semitone" : "semitones"}`,
    );
  }
  return changes.join(", ");
}
