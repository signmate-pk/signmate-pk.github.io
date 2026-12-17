/**
 * User settings: small preferences kept in localStorage (vocabulary, samples and models go to
 * IndexedDB in later phases). Read with useSettings(), change with updateSettings().
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_SENTENCE_PAUSE_MS, DEFAULT_THRESHOLD } from "../config/engine";
import { DEFAULT_ENGINE_SETTINGS, type EngineSettings } from "../tracking/engineSettings";
import { THEME_IDS, type ThemeId } from "./themes";

export interface Settings extends EngineSettings {
  /** One of the ten colour themes (state/themes.ts). */
  theme: ThemeId;
  highContrast: boolean;
  largeText: boolean;
  showPerf: boolean;
  /** Training Studio: samples needed before a word counts as ready. */
  samplesTarget: number;
  /** Training Studio: length of one recording. */
  recordDurationMs: number;
  /** Training Studio: length of each 3-2-1 countdown step. */
  countdownStepMs: number;
  /** Recognition: minimum confidence to accept a word (below it shows "?"). */
  recognitionThreshold: number;
  /** Recognition: also match signs made with the other hand (left-handed signers). */
  mirroredSigning: boolean;
  /** Recognition: everyday words, or fingerspelled letters A–Z (recognition/letters.ts). */
  signSet: "words" | "letters";
  /** Sentence: pause without signing that closes the sentence. */
  sentencePauseMs: number;
  /** Sentence: both open palms toward the camera closes the sentence. */
  endGesture: boolean;
  /** Speech: speak each finished sentence automatically. */
  autoSpeak: boolean;
  voiceUri: string | null;
  speechRate: number;
  /** Second-language subtitle under finished sentences. */
  subtitleLanguage: "off" | "ur";
  /** Exhibition mode: full screen, large text, attract screen, reset after inactivity. */
  kioskMode: boolean;
  /** Conversation mode: speak the signer's messages aloud for the hearing person. */
  conversationSpeak: boolean;
}

export const SENTENCE_PAUSE_CHOICES = [1000, 1500, 2000, 3000] as const;
export const SPEECH_RATE_CHOICES = [0.8, 1, 1.2] as const;

export const SAMPLE_TARGET_CHOICES = [3, 5, 8, 10] as const;
export const RECORD_DURATION_CHOICES = [1500, 2000, 2500, 3000] as const;
export const COUNTDOWN_STEP_CHOICES = [800, 400] as const;

export const DEFAULT_SETTINGS: Settings = {
  ...DEFAULT_ENGINE_SETTINGS,
  theme: "dark",
  highContrast: false,
  largeText: false,
  showPerf: false,
  samplesTarget: 5,
  recordDurationMs: 2000,
  countdownStepMs: 800,
  // Chosen on the validation signers of 5 signer folds for the active vocabulary, with the starter
  // network at weight 0.65 (docs/STEP-E-RESULTS.md), and chosen again for the 50 words. On the folds'
  // test signers, with 50 words, it shows 28.7 % of signs right, 0.3 % wrong, and 4.7 % of signs
  // outside the vocabulary (removed look-alike words included) as a word; at 0.7: 35.9 %, 0.5 %, 6.9 %.
  // (DEFAULT_THRESHOLD and DEFAULT_SENTENCE_PAUSE_MS live in config/engine.ts.)
  recognitionThreshold: DEFAULT_THRESHOLD,
  mirroredSigning: true,
  signSet: "words",
  sentencePauseMs: DEFAULT_SENTENCE_PAUSE_MS,
  endGesture: true,
  autoSpeak: false,
  voiceUri: null,
  speechRate: 1,
  subtitleLanguage: "off",
  kioskMode: false,
  conversationSpeak: true,
};

/** Continuous numeric settings and their allowed range. */
const RANGES: Partial<Record<keyof Settings, [number, number]>> = {
  recognitionThreshold: [0.2, 0.95],
};

/** Allowed values for the enum-like settings (anything else in storage is ignored). */
const CHOICES: Partial<Record<keyof Settings, readonly unknown[]>> = {
  theme: THEME_IDS,
  cameraQuality: ["auto", "720p", "540p", "360p"],
  delegate: ["auto", "GPU", "CPU"],
  smoothing: ["off", "low", "medium", "high"],
  samplesTarget: SAMPLE_TARGET_CHOICES,
  recordDurationMs: RECORD_DURATION_CHOICES,
  countdownStepMs: COUNTDOWN_STEP_CHOICES,
  sentencePauseMs: SENTENCE_PAUSE_CHOICES,
  speechRate: SPEECH_RATE_CHOICES,
  subtitleLanguage: ["off", "ur"],
  signSet: ["words", "letters"],
};

const STORAGE_KEY = "signbridge.settings.v1";

/**
 * Settings are saved whole, so a value equal to an OLD default was most likely never chosen by the
 * user. When a default changes (e.g. the recognition threshold, calibrated on held-out signers), the
 * old default is listed here with the version that retired it: stored settings older than that
 * version take the new default instead. Runs once: saving writes the current version.
 */
export const SETTINGS_VERSION = 4;
// 0.55 was the default up to version 2 (version 2 kept it, so its retirement only takes effect now);
// 0.6 was the default in version 3 (161 words, network weight 0.5).
const RETIRED_DEFAULTS: { before: number; key: keyof Settings; value: unknown }[] = [
  { before: 3, key: "recognitionThreshold", value: 0.55 },
  { before: 4, key: "recognitionThreshold", value: 0.6 },
];

/** Keeps only known keys whose stored value has the right type (protects against old or edited data). */
export function sanitizeSettings(value: unknown): Settings {
  const result: Settings = { ...DEFAULT_SETTINGS };
  if (!value || typeof value !== "object") return result;
  const source = value as Record<string, unknown>;
  const writable = result as unknown as Record<string, unknown>;
  const storedVersion = typeof source.settingsVersion === "number" ? source.settingsVersion : 1;
  const retired = (key: keyof Settings, stored: unknown) => RETIRED_DEFAULTS.some((r) => r.key === key && storedVersion < r.before && r.value === stored);
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const stored = source[key];
    if (retired(key, stored)) continue;
    const fallback = DEFAULT_SETTINGS[key];
    const choices = CHOICES[key];
    const range = RANGES[key];
    if (choices) {
      if (choices.includes(stored)) writable[key] = stored;
    } else if (range) {
      if (typeof stored === "number" && Number.isFinite(stored)) writable[key] = Math.min(range[1], Math.max(range[0], stored));
    } else if (key === "cameraId" || key === "voiceUri") {
      if (stored === null || typeof stored === "string") writable[key] = stored;
    } else if (typeof stored === typeof fallback) {
      writable[key] = stored;
    }
  }
  return result;
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitizeSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

let current: Settings = load();
const listeners = new Set<() => void>();

function save(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, settingsVersion: SETTINGS_VERSION }));
  } catch {
    // Storage full or blocked (private mode): settings still work for this session.
  }
}

export function getSettings(): Settings {
  return current;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  save();
  for (const listener of listeners) listener();
}

export function resetSettings(): void {
  current = { ...DEFAULT_SETTINGS };
  save();
  for (const listener of listeners) listener();
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings);
}

/** The subset the tracking engine needs. */
export function engineSettingsOf(settings: Settings): EngineSettings {
  return {
    cameraId: settings.cameraId,
    cameraQuality: settings.cameraQuality,
    delegate: settings.delegate,
    smoothing: settings.smoothing,
    poseEnabled: settings.poseEnabled,
    mirror: settings.mirror,
    showVideo: settings.showVideo,
    showSkeleton: settings.showSkeleton,
    showPose: settings.showPose,
    keepCameraOn: settings.keepCameraOn,
  };
}
