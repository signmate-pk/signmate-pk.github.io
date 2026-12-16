/** IndexedDB schema: vocabulary, recorded samples, trained models, and small metadata. */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { WordRecord } from "../vocabulary/types";
import type { MetaRecord, ModelRecord, SampleRecord } from "./types";

export interface SignBridgeSchema extends DBSchema {
  words: { key: string; value: WordRecord; indexes: { byCategory: string } };
  samples: { key: string; value: SampleRecord; indexes: { byWord: string } };
  models: { key: string; value: ModelRecord };
  meta: { key: string; value: MetaRecord };
}

export type SignBridgeDB = IDBPDatabase<SignBridgeSchema>;

export const DB_NAME = "signbridge";
const DB_VERSION = 1;

export function openSignBridgeDB(name = DB_NAME): Promise<SignBridgeDB> {
  return openDB<SignBridgeSchema>(name, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains("words")) {
        db.createObjectStore("words", { keyPath: "id" }).createIndex("byCategory", "category");
      }
      if (!db.objectStoreNames.contains("samples")) {
        db.createObjectStore("samples", { keyPath: "id" }).createIndex("byWord", "wordId");
      }
      if (!db.objectStoreNames.contains("models")) db.createObjectStore("models", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    },
    blocking(_current, _next, event) {
      // Another tab opened a newer version of the app: let it upgrade instead of blocking it.
      (event.target as IDBDatabase | null)?.close();
    },
  });
}
