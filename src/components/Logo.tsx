import { useId } from "react";

/** SignBridge mark: a bridge whose cables double as raised fingers. */
export function Logo({ size = 32 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          {/* Follows the colour theme (styles/tokens.css); the fallbacks are the original teal mark. */}
          <stop offset="0" stopColor="#19E3CF" style={{ stopColor: "var(--stage-accent, #19E3CF)" }} />
          <stop offset="1" stopColor="#0EA5E9" style={{ stopColor: "var(--accent-2, #0EA5E9)" }} />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${gradient})`} />
      <path d="M6 24 C9 10 23 10 26 24" fill="none" stroke="#03211E" style={{ stroke: "var(--stage-accent-ink, #03211E)" }} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M11 24 V16.4 M16 24 V13.9 M21 24 V16.4" stroke="#03211E" style={{ stroke: "var(--stage-accent-ink, #03211E)" }} strokeWidth="2.1" strokeLinecap="round" />
      <path d="M5 24 H27" stroke="#03211E" style={{ stroke: "var(--stage-accent-ink, #03211E)" }} strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
