/** The app's single library instance and its React bindings. */
import { useEffect, useState, useSyncExternalStore } from "react";
import vocabularyData from "../data/vocabulary.json";
import { LIBRARY_CHANNEL } from "../recognition/protocol";
import type { VocabularyFile } from "../vocabulary/types";
import { Library, type LibrarySnapshot, type StorageInfo } from "./library";
import { loadStarterIfNeeded } from "./starter";
import type { SampleRecord } from "./types";

/** Announces library changes to the recognition worker (and any other open SignBridge tab). */
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(LIBRARY_CHANNEL);

export const library = new Library(vocabularyData as unknown as VocabularyFile, undefined, (notice) => channel?.postMessage(notice));

let starting: Promise<void> | null = null;

/** Opens the library, then adds the shipped starter library if this browser does not have it yet. */
function start(): void {
  starting ??= library
    .init()
    .then(async () => {
      if (library.getSnapshot().status.state !== "ready") {
        starting = null; // the library could not open (its own error is shown); try again next time
        return;
      }
      const added = await loadStarterIfNeeded(library);
      if (added) console.info(`Starter library ${added.version} added: ${added.samplesAdded} recordings; model ${added.modelInstalled ? "installed" : "kept (yours)"}.`);
    })
    .catch((error: unknown) => console.warn(`Starter library not added: ${error instanceof Error ? error.message : String(error)}`));
}

export function useLibrary(): LibrarySnapshot {
  useEffect(start, []);
  return useSyncExternalStore(library.subscribe, library.getSnapshot);
}

/**
 * The samples of one word, reloaded whenever that word's sample count changes (add/delete/import).
 * `null` while loading.
 */
export function useSamples(wordId: string | null, samplesCount: number): SampleRecord[] | null {
  const [state, setState] = useState<{ key: string; samples: SampleRecord[] } | null>(null);
  const key = `${wordId}:${samplesCount}`;
  useEffect(() => {
    if (!wordId) return;
    let cancelled = false;
    library
      .listSamples(wordId)
      .then((samples) => {
        if (!cancelled) setState({ key, samples });
      })
      .catch(() => {
        if (!cancelled) setState({ key, samples: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [wordId, key]);
  if (!wordId) return [];
  return state?.key === key ? state.samples : null;
}

export function useStorageInfo(refreshKey: unknown): StorageInfo | null {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    void library.storageInfo().then((value) => {
      if (!cancelled) setInfo(value);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);
  return info;
}
