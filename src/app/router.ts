/**
 * Tiny hash router (#/translate, #/settings). Hash routing needs no server configuration, so the
 * built app works from any local folder or static server — important for an offline exhibition laptop.
 */
import { useSyncExternalStore } from "react";

export type Route = "translate" | "text" | "conversation" | "learn" | "train" | "settings" | "accuracy";

export const ROUTES: readonly { id: Route; label: string; operatorOnly?: boolean; inNav?: false }[] = [
  { id: "translate", label: "Translate" },
  { id: "text", label: "Text → Sign" },
  { id: "conversation", label: "Conversation" },
  { id: "learn", label: "Learn" },
  { id: "train", label: "Train", operatorOnly: true },
  { id: "settings", label: "Settings", operatorOnly: true },
  // Opened from the Training Studio and Settings, not the top bar.
  { id: "accuracy", label: "Accuracy Test", operatorOnly: true, inNav: false },
];

const DEFAULT_ROUTE: Route = "translate";

export function parseRoute(hash: string): Route {
  const id = hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return ROUTES.some((route) => route.id === id) ? (id as Route) : DEFAULT_ROUTE;
}

/** Query parameters after the route, e.g. #/train?word=hello → { word: "hello" }. */
export function routeParams(hash: string = window.location.hash): URLSearchParams {
  const query = hash.indexOf("?");
  return new URLSearchParams(query >= 0 ? hash.slice(query + 1) : "");
}

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => parseRoute(window.location.hash));
}

export function routeHref(route: Route, params?: Record<string, string>): string {
  const query = params ? new URLSearchParams(params).toString() : "";
  return `#/${route}${query ? `?${query}` : ""}`;
}
