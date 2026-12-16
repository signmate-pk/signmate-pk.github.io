import { useMemo } from "react";
import { encodeQr, qrPath } from "../lib/qr";

/** The public website, for "Try it on your phone" (Home page, kiosk screen and poster). */
export const SITE_URL = "https://signmate-pk.github.io/";

const MARGIN = 3; // light border around the code (scanners need a quiet zone)

/** A QR code drawn as one SVG path: always dark on white, so phones read it in every theme. */
export function QrCode({ text = SITE_URL, size = 160, label }: { text?: string; size?: number; label?: string }) {
  const { path, units } = useMemo(() => {
    const modules = encodeQr(text);
    return { path: qrPath(modules, MARGIN), units: modules.length + MARGIN * 2 };
  }, [text]);
  return (
    <svg
      className="qr-code"
      width={size}
      height={size}
      viewBox={`0 0 ${units} ${units}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label ?? `QR code for ${text}`}
    >
      <rect width={units} height={units} fill="#ffffff" />
      <path d={path} fill="#0b1117" />
    </svg>
  );
}
