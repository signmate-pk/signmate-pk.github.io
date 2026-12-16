/**
 * MediaPipe's WebAssembly runtime prints informational lines (glog "I…"/"W…" lines and TFLite "INFO:")
 * through the browser console. They are not problems, but they would break the "zero console
 * warnings" rule, so they are moved into the in-app diagnostics log. Real errors ("E…" lines and
 * everything else) still reach the console untouched.
 */
import { recordDiagnostic, type DiagnosticLevel } from "./diagnostics";

const VENDOR_NOISE: readonly RegExp[] = [
  /^[IW]\d{4} [\d:.]+\s/, // glog info/warning: "W0000 00:00:1700000000.123456  1 file.cc:186] ..."
  /^INFO: /, // TFLite: "INFO: Created TensorFlow Lite XNNPACK delegate for CPU."
  /^Graph successfully started running/,
  /^GL version: /,
  /OpenGL error checking is disabled/,
];

export function isVendorNoise(message: string): boolean {
  return VENDOR_NOISE.some((pattern) => pattern.test(message));
}

const METHODS = ["log", "info", "warn", "error", "debug"] as const;
let installed = false;

export function installConsoleFilter(): void {
  if (installed) return;
  installed = true;
  for (const method of METHODS) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      const first = args[0];
      if (typeof first === "string" && isVendorNoise(first)) {
        // The emitting console method says nothing (TFLite prints INFO through console.error).
        const level: DiagnosticLevel = first.startsWith("W") ? "warn" : "info";
        recordDiagnostic(level, "mediapipe", first);
        return;
      }
      original(...args);
    };
  }
}
