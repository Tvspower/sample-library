import { expect, test } from "vitest";
import { shownName } from "./shownName";

test.each([
  ["Swish Snare [263509].wav", "Swish Snare.wav"],
  ["vocal sample (1).m4a [417935].wav", "vocal sample (1).m4a.wav"],
  ["Kick [2].wav", "Kick [2].wav"],
  ["Loop [120].wav", "Loop [120].wav"],
  ["[263509].wav", "[263509].wav"],
  ["Swish [263509] Snare.wav", "Swish [263509] Snare.wav"],
])("%s is shown as %s", (filename, shown) => {
  expect(shownName(filename)).toBe(shown);
});
