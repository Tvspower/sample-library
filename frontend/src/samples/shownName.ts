// The collector ends names with the sound's number on Freesound, which only takes up room.
// Shorter numbers stay, because those may be a take or a tempo in the user's own files.
const FREESOUND_NUMBER = / \[\d{4,}\](?=\.\w+$)/;

/** The name of a sound's file, without the number that means nothing to the user. */
export function shownName(filename: string): string {
  return filename.replace(FREESOUND_NUMBER, "");
}
