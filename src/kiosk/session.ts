/** Kiosk mode: entering, leaving, and resetting everything a visitor left behind. */
import { routeHref } from "../app/router";
import { conversation } from "../conversation/store";
import { sentences } from "../language/sentence";
import { learnSession } from "../learn/scoring";
import { updateSettings } from "../state/settings";

export const KIOSK_IDLE_MS = 60_000;

export function enterKiosk(): void {
  updateSettings({ kioskMode: true });
  window.location.hash = routeHref("translate");
  // Full screen needs a click or key press; this runs inside one.
  document.documentElement.requestFullscreen?.().catch(() => undefined);
}

export function exitKiosk(): void {
  updateSettings({ kioskMode: false });
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}

/** Clears the last visitor's sentences, chat and Learn score, stops speech, closes dialogs, returns home. */
export function resetForNextVisitor(): void {
  sentences.clear();
  sentences.clearTranscript();
  conversation.clear();
  learnSession.reset();
  window.speechSynthesis?.cancel();
  document.querySelectorAll("dialog[open]").forEach((dialog) => (dialog as HTMLDialogElement).close());
  window.location.hash = routeHref("translate");
}
