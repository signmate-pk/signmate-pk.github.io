import { Hand, MessageSquareText, Sparkles, Type } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { InactivityTimer } from "../../kiosk/inactivity";
import { KIOSK_IDLE_MS, resetForNextVisitor } from "../../kiosk/session";
import { getEngine } from "../../tracking/engine";
import { Logo } from "../Logo";
import { QrCode } from "../QrCode";

const TIPS: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <Hand aria-hidden="true" />, title: "Sign to the camera", text: "SignMate turns your signs into English text and speech." },
  { icon: <Type aria-hidden="true" />, title: "Type or speak", text: "Watch your sentence signed by the 3D avatar." },
  { icon: <Sparkles aria-hidden="true" />, title: "Learn a sign", text: "Copy the avatar and earn up to three stars." },
  { icon: <MessageSquareText aria-hidden="true" />, title: "Have a conversation", text: "A signer and a hearing person, on one screen." },
];

/** How long hands must be seen before the attract screen steps aside. */
const HANDS_TO_WAKE_MS = 600;

/**
 * Kiosk mode runtime: an attract screen while nobody is using SignMate, and a full reset after
 * 60 s without activity (touch, mouse, keys, or hands in front of the camera all count).
 */
export function KioskLayer() {
  const [attract, setAttract] = useState(true);
  const [tip, setTip] = useState(0);
  const attractRef = useRef(attract);
  useEffect(() => {
    attractRef.current = attract;
  });

  useEffect(() => {
    document.documentElement.dataset.kiosk = "on";
    const timer = new InactivityTimer(KIOSK_IDLE_MS, performance.now());
    let handsSince: number | null = null;

    const wake = () => {
      timer.poke(performance.now());
      if (attractRef.current) {
        setAttract(false);
        if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined);
      }
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((name) => window.addEventListener(name, wake, { passive: true }));

    // Signing counts as activity; hands held up for a moment also wake the attract screen.
    const offFrames = getEngine().onFrame((frame) => {
      const hands = frame.left.present || frame.right.present;
      if (!hands) {
        handsSince = null;
        return;
      }
      timer.poke(frame.time);
      handsSince ??= frame.time;
      if (attractRef.current && frame.time - handsSince >= HANDS_TO_WAKE_MS) setAttract(false);
    });

    const interval = window.setInterval(() => {
      if (timer.check(performance.now())) {
        resetForNextVisitor();
        setAttract(true);
      }
    }, 1000);

    return () => {
      delete document.documentElement.dataset.kiosk;
      events.forEach((name) => window.removeEventListener(name, wake));
      offFrames();
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!attract) return;
    const id = window.setInterval(() => setTip((current) => (current + 1) % TIPS.length), 4000);
    return () => window.clearInterval(id);
  }, [attract]);

  if (!attract) return null;
  const current = TIPS[tip];
  return (
    <div className="attract" role="dialog" aria-modal="true" aria-label="Welcome to SignMate">
      <div className="attract__blobs" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="attract__content">
        <div className="attract__logo">
          <Logo size={96} />
        </div>
        <h1 className="attract__title">SignMate</h1>
        <p className="attract__tagline">Breaking the silence, one sign at a time.</p>
        <div key={tip} className="attract__tip">
          <span className="attract__tip-icon">{current.icon}</span>
          <span>
            <strong>{current.title}</strong>
            <span>{current.text}</span>
          </span>
        </div>
        <p className="attract__cta">
          <Hand aria-hidden="true" className="attract__wave" /> Touch the screen or raise your hand to start
        </p>
      </div>
      <div className="attract__qr">
        <QrCode size={128} label="QR code: open SignMate on your phone" />
        <span>
          <strong>Try it on your phone</strong>
          <span>signmate-pk.github.io</span>
        </span>
      </div>
    </div>
  );
}
