import type { components } from "./schema";

export type Sample = components["schemas"]["Sample"];
export type SampleDetails = components["schemas"]["SampleDetails"];
export type Correction = Partial<components["schemas"]["Correction"]>;
export type SamplePage = components["schemas"]["SamplePage"] &
  Partial<components["schemas"]["RankedPage"]>;
export type Collection = components["schemas"]["Collection"];
export type CopyReport = components["schemas"]["CopyReport"];
export type Credit = components["schemas"]["Credit"];
export type SavedCredits = components["schemas"]["SavedCredits"];
export type Import = components["schemas"]["Import"];
export type ImportFailure = components["schemas"]["ImportFailure"];
export type OptionCount = components["schemas"]["OptionCount"];
export type FilterCounts = components["schemas"]["FilterCounts"];
export type AnalysisStatus = components["schemas"]["AnalysisStatus"];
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

export function audioUrl(sampleId: number): string {
  return `${backendUrl}/api/samples/${String(sampleId)}/audio`;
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

/** Lets the backend get the preview of an online sound, so that it plays at once later. */
export async function loadAhead(sampleId: number) {
  await (await request(`/api/samples/${String(sampleId)}/audio`)).arrayBuffer();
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
