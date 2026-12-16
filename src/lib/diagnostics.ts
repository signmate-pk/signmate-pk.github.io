/**
 * In-app diagnostics log (Settings → Diagnostics). Vendor info/warning chatter (MediaPipe's WASM logs)
 * is routed here instead of the browser console, and runtime problems are recorded here too, so
 * nothing is hidden — it is just shown in the right place.
 */

export type DiagnosticLevel = "info" | "warn" | "error";

export interface DiagnosticEntry {
  id: number;
  time: number;
  level: DiagnosticLevel;
  source: string;
  message: string;
}

const MAX_ENTRIES = 200;
let entries: readonly DiagnosticEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

export function recordDiagnostic(level: DiagnosticLevel, source: string, message: string): void {
  const entry: DiagnosticEntry = { id: nextId++, time: Date.now(), level, source, message: message.slice(0, 2000) };
  entries = entries.length >= MAX_ENTRIES ? [...entries.slice(1), entry] : [...entries, entry];
  for (const listener of listeners) listener();
}

export function getDiagnostics(): readonly DiagnosticEntry[] {
  return entries;
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function clearDiagnostics(): void {
  entries = [];
  for (const listener of listeners) listener();
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
