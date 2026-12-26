import type { Match } from "../project/match";
import type { components } from "./schema";

export type Sample = components["schemas"]["Sample"];
export type SampleDetails = components["schemas"]["SampleDetails"];
export type Correction = Partial<components["schemas"]["Correction"]>;
export type SamplePage = components["schemas"]["SamplePage"] &
  Partial<components["schemas"]["RankedPage"]>;
export type KitPiece = components["schemas"]["KitPiece"];
export type Collection = components["schemas"]["Collection"];
export type CopyReport = components["schemas"]["CopyReport"];
export type Credit = components["schemas"]["Credit"];
export type SavedCredits = components["schemas"]["SavedCredits"];
export type Import = components["schemas"]["Import"];
export type FolderPage = components["schemas"]["FolderPage"];
export type RemovalPreview = components["schemas"]["RemovalPreview"];
export type ImportFailure = components["schemas"]["ImportFailure"];
export type OptionCount = components["schemas"]["OptionCount"];
export type FilterCounts = components["schemas"]["FilterCounts"];
export type AnalysisStatus = components["schemas"]["AnalysisStatus"];
export type FeedbackLinks = components["schemas"]["Feedback"];
export type SharedMaker = components["schemas"]["Maker"];
export type SharedLibraryStatus = components["schemas"]["SharedLibraryStatus"];

/** The backend refused a request. The message is meant for the person. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Empty in the browser, where the page and the API share one address.
let backendUrl = "";

export function setBackendUrl(url: string) {
  backendUrl = url;
}

export function audioUrl(sampleId: number, semitones = 0): string {
  const shift = semitones === 0 ? "" : `?semitones=${String(semitones)}`;
  return `${backendUrl}/api/samples/${String(sampleId)}/audio${shift}`;
}

/**
 * The filters are written as in a web address, such as "q=dusty&category=Drums".
 * "similar" is the id of the sound to compare with.
 */
export function fetchSamples(filters: string, limit: number, offset: number, signal: AbortSignal) {
  const params = new URLSearchParams(filters);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  const similar = params.get("similar");
  params.delete("similar");
  let path = "/api/samples";
  if (similar) path = `/api/samples/${similar}/similar`;
  else if (params.has("description")) path = "/api/samples/by-description";
  return fetchJson<SamplePage>(`${path}?${params.toString()}`, { signal });
}

export function fetchDetails(sampleId: number, signal: AbortSignal) {
  return fetchJson<SampleDetails>(`/api/samples/${String(sampleId)}`, { signal });
}

export function correctSample(sampleId: number, correction: Correction) {
  return fetchJson<SampleDetails>(`/api/samples/${String(sampleId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(correction),
  });
}

/** Downloads the sound's file if it is only online. Its filepath is never empty afterwards. */
export function fetchOriginal(sampleId: number) {
  return fetchJson<SampleDetails>(`/api/samples/${String(sampleId)}/original`, { method: "POST" });
}

/** The backend keeps the preview of an online sound, so it plays at once after this. */
export async function fetchAudio(sampleId: number): Promise<ArrayBuffer> {
  return (await request(`/api/samples/${String(sampleId)}/audio`)).arrayBuffer();
}

export async function removeMissingSample(sampleId: number) {
  await request(`/api/samples/${String(sampleId)}`, { method: "DELETE" });
}

export async function setFavorite(sampleId: number, favorite: boolean) {
  await request(`/api/samples/${String(sampleId)}/favorite`, {
    method: favorite ? "PUT" : "DELETE",
  });
}

/** Remembers that the sound was dragged out of the app just now. */
export async function recordDrag(sampleId: number) {
  await request(`/api/samples/${String(sampleId)}/drags`, { method: "POST" });
}

function postSelection(action: string, sampleIds: number[], values: object = {}) {
  return request(`/api/selection/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sample_ids: sampleIds, ...values }),
  });
}

export async function setFavorites(sampleIds: number[], favorite: boolean) {
  await postSelection("favorite", sampleIds, { favorite });
}

export async function collectSamples(sampleIds: number[], collectionId: number) {
  await postSelection("collect", sampleIds, { collection_id: collectionId });
}

/** Saves the same corrections for every sound, and returns the sounds as they are now. */
export async function correctSamples(sampleIds: number[], correction: Correction) {
  const response = await postSelection("correct", sampleIds, { correction });
  return (await response.json()) as Sample[];
}

/** Remembers that these sounds were dragged out of the app together. */
export async function recordDrags(sampleIds: number[]) {
  await postSelection("drags", sampleIds);
}

/** Picks sounds that go together. `skip` are only used if there is nothing else. */
export async function fetchNewKit(keep: number[], skip: number[], projectKey: string) {
  const params = new URLSearchParams();
  for (const id of keep) params.append("keep", String(id));
  for (const id of skip) params.append("skip", String(id));
  if (projectKey) params.set("project_key", projectKey);
  const { pieces } = await fetchJson<components["schemas"]["Kit"]>(
    `/api/kits/new?${params.toString()}`,
  );
  return pieces;
}

/** Gives the path of a copy with another tempo or pitch, for a project to keep. */
export async function makeMatchedCopy(
  sampleId: number,
  { speed, semitones, tempo }: Match,
  folder: string,
): Promise<string> {
  const path = `/api/samples/${String(sampleId)}/matched`;
  const { filepath } = await fetchJson<{ filepath: string }>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ speed, semitones, tempo, folder }),
  });
  return filepath;
}

export function fetchCollections() {
  return fetchJson<Collection[]>("/api/collections");
}

export function createCollection(name: string) {
  return fetchJson<Collection>("/api/collections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function renameCollection(collectionId: number, name: string) {
  return fetchJson<Collection>(`/api/collections/${String(collectionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function deleteCollection(collectionId: number) {
  await request(`/api/collections/${String(collectionId)}`, { method: "DELETE" });
}

export async function setInCollection(collectionId: number, sampleId: number, inside: boolean) {
  await request(`/api/collections/${String(collectionId)}/samples/${String(sampleId)}`, {
    method: inside ? "PUT" : "DELETE",
  });
}

export function saveCredits(collectionId: number, folder: string, replace: boolean) {
  return fetchJson<SavedCredits>(`/api/collections/${String(collectionId)}/credits`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder, replace }),
  });
}

export function fetchCounts(filters: string, signal: AbortSignal) {
  return fetchJson<FilterCounts>(`/api/samples/counts?${filters}`, { signal });
}

export function fetchTagCounts(filters: string, signal: AbortSignal) {
  return fetchJson<OptionCount[]>(`/api/samples/tag-counts?${filters}`, { signal });
}

export async function fetchWaveform(sampleId: number): Promise<Uint8Array> {
  const response = await request(`/api/samples/${String(sampleId)}/waveform`);
  return new Uint8Array(await response.arrayBuffer());
}

export function fetchCredits(sampleId: number, signal: AbortSignal) {
  return fetchJson<Credit[]>(`/api/samples/${String(sampleId)}/credits`, { signal });
}

/** Opens a web form about a sound of the shared library in the browser. */
export async function reportSample(sampleId: number) {
  await request(`/api/samples/${String(sampleId)}/report`, { method: "POST" });
}

/** What a folder holds, or without a path, the folders of the library. */
export function fetchFolders(path: string | null, signal: AbortSignal) {
  const query = path === null ? "" : `?${new URLSearchParams({ path }).toString()}`;
  return fetchJson<FolderPage>(`/api/folders${query}`, { signal });
}

export function fetchImports() {
  return fetchJson<Import[]>("/api/imports");
}

export function startImport(folder: string) {
  return fetchJson<Import>("/api/imports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder }),
  });
}

export function stopImport(importId: number) {
  return fetchJson<Import>(`/api/imports/${String(importId)}/stop`, { method: "POST" });
}

/** What removing the folder from the library would do. */
export function fetchRemoval(importId: number, signal: AbortSignal) {
  return fetchJson<RemovalPreview>(`/api/imports/${String(importId)}/removal`, { signal });
}

/** Takes the folder out of the library. Its files stay. */
export async function removeImport(importId: number) {
  await request(`/api/imports/${String(importId)}`, { method: "DELETE" });
}

export function fetchFailures(importId: number) {
  return fetchJson<ImportFailure[]>(`/api/imports/${String(importId)}/failures`);
}

export function fetchAnalysis() {
  return fetchJson<AnalysisStatus>("/api/analysis");
}

export function pauseAnalysis() {
  return fetchJson<AnalysisStatus>("/api/analysis/pause", { method: "POST" });
}

export function resumeAnalysis() {
  return fetchJson<AnalysisStatus>("/api/analysis/resume", { method: "POST" });
}

export function fetchSharedLibrary() {
  return fetchJson<SharedLibraryStatus>("/api/shared-library");
}

export function turnSharedLibrary(on: boolean) {
  return fetchJson<SharedLibraryStatus>("/api/shared-library", { method: on ? "PUT" : "DELETE" });
}

export function fetchSharedMakers() {
  return fetchJson<SharedMaker[]>("/api/shared-library/makers");
}

/** The web pages for feedback, with the versions filled in. */
export function fetchFeedbackLinks(version: string) {
  return fetchJson<FeedbackLinks>(`/api/feedback?${new URLSearchParams({ version }).toString()}`);
}

/** Opens one of the pages in the browser. */
export async function openFeedbackPage(page: "form" | "github", version: string) {
  const query = new URLSearchParams({ version }).toString();
  await request(`/api/feedback/${page}?${query}`, { method: "POST" });
}

/** The folder that collections were copied to last. */
export async function fetchFlStudioFolder(): Promise<string | null> {
  const { folder } = await fetchJson<{ folder: string | null }>("/api/fl-studio/folder");
  return folder;
}

export function copyToFlStudioFolder(collectionId: number, folder: string) {
  return fetchJson<CopyReport>("/api/fl-studio/copies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection_id: collectionId, folder }),
  });
}

export function errorMessage(error: unknown): string {
  // fetch reports an unreachable server as a TypeError with a different text in each browser.
  if (error instanceof TypeError) return "The backend is not running.";
  return error instanceof Error ? error.message : String(error);
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, init);
  return (await response.json()) as T;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(backendUrl + path, init);
  if (!response.ok) throw new ApiError(response.status, await problem(response));
  return response;
}

async function problem(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const { detail } = JSON.parse(text) as { detail?: unknown };
    if (typeof detail === "string") return detail;
  } catch {
    // Vite answers with plain text when the backend is down.
  }
  return `The backend answered with error ${String(response.status)}.`;
}
