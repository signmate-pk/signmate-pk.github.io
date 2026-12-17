import {
  ArrowDown,
  ArrowRight,
  BrainCircuit,
  Camera,
  GraduationCap,
  Hand,
  Languages,
  MessageSquareText,
  Monitor,
  Palette,
  ShieldCheck,
  Siren,
  Sparkles,
  Type,
  User,
  Volume2,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ROUTES, routeHref, routeParams, type Route } from "../app/router";
import { Logo } from "../components/Logo";
import { QrCode } from "../components/QrCode";
import { PROBLEM_FACTS, RESULTS, RESULTS_LIMITS, RESULTS_METHOD, WHO_SOURCE } from "../data/facts";
import { initialsOf, TEAM, TEAM_NOTE } from "../data/team";
import { recognizer } from "../recognition/client";
import { useSettings } from "../state/settings";
import { THEMES } from "../state/themes";
import { useLibrary } from "../storage/useLibrary";

const GITHUB_URL = "https://github.com/signmate-pk/signmate-pk.github.io";

interface Feature {
  icon: ReactNode;
  title: string;
  text: string;
  route?: Route;
}

export const FEATURES: readonly Feature[] = [
  {
    icon: <Hand aria-hidden="true" />,
    title: "Live sign translation",
    text: "Sign in front of the webcam. Each sign is found automatically and turned into English text, then read aloud.",
    route: "translate",
  },
  {
    icon: <Type aria-hidden="true" />,
    title: "Text → Sign",
    text: "Type or say a sentence and a 3D two-hand avatar signs it back word by word, fingerspelling names.",
    route: "text",
  },
  {
    icon: <MessageSquareText aria-hidden="true" />,
    title: "Conversation mode",
    text: "A Deaf signer and a hearing person share one screen as a two-way chat: signs become speech, replies become text.",
    route: "conversation",
  },
  {
    icon: <Sparkles aria-hidden="true" />,
    title: "Learn ASL",
    text: "Copy the avatar in front of the camera and earn up to three stars per sign, with streaks to keep you going.",
    route: "learn",
  },
  {
    icon: <GraduationCap aria-hidden="true" />,
    title: "Training Studio",
    text: "Record your own signs, add new words and retrain the neural network right in the browser.",
    route: "train",
  },
  {
    icon: <ShieldCheck aria-hidden="true" />,
    title: "Private and offline",
    text: "Everything runs on this device. The camera picture never leaves it, and there are no accounts and no server.",
  },
  {
    icon: <Siren aria-hidden="true" />,
    title: "Emergency phrases",
    text: "One tap shows HELP, DOCTOR, PAIN or CALL FAMILY full screen and speaks it out loud.",
  },
  {
    icon: <Languages aria-hidden="true" />,
    title: "Accessible by design",
    text: "Ten colour themes, high contrast, large text, keyboard shortcuts and optional Urdu subtitles.",
  },
];

export const STEPS: readonly { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <Camera aria-hidden="true" />,
    title: "The camera sees your hands",
    text: "MediaPipe finds 21 points on each hand plus your shoulders and arms, many times a second, on the device itself.",
  },
  {
    icon: <BrainCircuit aria-hidden="true" />,
    title: "AI recognises the sign",
    text: "A few-shot matcher and a neural network trained in the browser with TensorFlow.js compare the movement with recorded signs.",
  },
  {
    icon: <Volume2 aria-hidden="true" />,
    title: "You read it and hear it",
    text: "Signs join into a sentence in plain English, shown in large text and spoken aloud. When unsure, it adds its best guess: Undo takes a wrong word back out.",
  },
];

export const TECH = ["React 19", "TypeScript", "Vite", "MediaPipe", "TensorFlow.js", "Three.js", "IndexedDB", "Web Workers"];

/** Words the hero illustration cycles through (all in the shipped vocabulary). */
const DEMO_WORDS = ["HELLO", "THANK YOU", "PLEASE", "WATER", "HAPPY"];

/** One open hand as MediaPipe's 21 landmarks (illustration only), and the bones between them. */
const HAND_POINTS: readonly [number, number][] = [
  [100, 222],
  [70, 202], [50, 180], [37, 157], [27, 137],
  [77, 140], [71, 105], [67, 82], [64, 60],
  [100, 134], [100, 95], [100, 70], [100, 45],
  [121, 140], [127, 104], [131, 82], [134, 62],
  [140, 153], [152, 125], [159, 107], [165, 89],
];
const HAND_BONES: readonly [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const OPERATOR_ONLY = new Set(ROUTES.filter((route) => route.operatorOnly).map((route) => route.id));

/** Fades sections in as they scroll into view (everything is visible at once without IntersectionObserver). */
function useReveal(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const items = root.current ? Array.from(root.current.querySelectorAll<HTMLElement>("[data-reveal]")) : [];
    if (typeof IntersectionObserver === "undefined") {
      items.forEach((item) => (item.dataset.shown = "true"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset.shown = "true";
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [root]);
}

function scrollToSection(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function HandIllustration() {
  const [word, setWord] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setWord((value) => (value + 1) % DEMO_WORDS.length), 2600);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="home-stage" aria-hidden="true">
      <span className="home-stage__corner home-stage__corner--tl" />
      <span className="home-stage__corner home-stage__corner--tr" />
      <span className="home-stage__corner home-stage__corner--bl" />
      <span className="home-stage__corner home-stage__corner--br" />
      <span className="home-stage__scan" />
      <div className="home-stage__live">
        <span className="home-stage__dot" /> Live · on device
      </div>
      <svg className="home-hand" viewBox="0 0 200 240" focusable="false">
        <g className="home-hand__float">
          {HAND_BONES.map(([a, b], index) => (
            <line
              key={`${a}-${b}`}
              className="home-hand__bone"
              x1={HAND_POINTS[a][0]}
              y1={HAND_POINTS[a][1]}
              x2={HAND_POINTS[b][0]}
              y2={HAND_POINTS[b][1]}
              pathLength={1}
              style={{ "--i": index } as CSSProperties}
            />
          ))}
          {HAND_POINTS.map(([x, y], index) => (
            <circle key={index} className="home-hand__joint" cx={x} cy={y} r={index === 0 ? 5 : 4} style={{ "--i": index } as CSSProperties} />
          ))}
        </g>
      </svg>
      <div className="home-stage__result">
        <span className="home-stage__label">Recognized</span>
        <span key={word} className="home-stage__word">
          {DEMO_WORDS[word]}
        </span>
      </div>
    </div>
  );
}

function Stats() {
  useLibrary(); // opens the sign library and adds the starter library on a first visit
  useEffect(() => recognizer.start(), []); // also warms up recognition for the Translate screen
  const status = useSyncExternalStore(recognizer.subscribe, recognizer.getStatus);
  const ready = status.state === "ready" && status.templates > 0;
  const items = [
    { value: ready ? String(status.words) : "…", label: "signs it recognises right now" },
    { value: ready ? status.templates.toLocaleString("en-US") : "…", label: "example recordings it compares against" },
    { value: String(THEMES.length), label: "colour themes, including light and dark" },
    { value: "0", label: "accounts, uploads or servers needed" },
  ];
  return (
    <section className="home-stats" aria-label="SignMate in numbers" data-reveal>
      {items.map((item) => (
        <div key={item.label} className="home-stat">
          <span className="home-stat__value">{item.value}</span>
          <span className="home-stat__label">{item.label}</span>
        </div>
      ))}
    </section>
  );
}

function FeatureCard({ feature, kiosk, index }: { feature: Feature; kiosk: boolean; index: number }) {
  const linked = feature.route && !(kiosk && OPERATOR_ONLY.has(feature.route));
  const style = { "--i": index } as CSSProperties;
  const body = (
    <>
      <span className="home-feature__icon">{feature.icon}</span>
      <h3 className="home-feature__title">{feature.title}</h3>
      <p className="home-feature__text">{feature.text}</p>
      {linked && (
        <span className="home-feature__more">
          Open <ArrowRight aria-hidden="true" />
        </span>
      )}
    </>
  );
  return linked && feature.route ? (
    <a className="home-feature home-feature--link" href={routeHref(feature.route)} style={style}>
      {body}
    </a>
  ) : (
    <div className="home-feature" style={style}>
      {body}
    </div>
  );
}

function WhyItMatters({ kiosk }: { kiosk: boolean }) {
  return (
    <section className="home-section" aria-labelledby="why-title" data-reveal>
      <div className="home-section__head">
        <p className="home-eyebrow">Why it matters</p>
        <h2 id="why-title" className="home-section__title">
          A conversation shouldn’t need an interpreter
        </h2>
        <p className="home-section__lead">
          Most hearing people don’t know sign language, and an interpreter isn’t always there. So everyday moments, at a
          doctor, a shop or a school, become hard for Deaf people. SignMate puts a translator on any laptop with a
          webcam, free and offline.
        </p>
      </div>
      <div className="home-facts">
        {PROBLEM_FACTS.map((fact, index) => (
          <div key={fact.value} className="home-fact" style={{ "--i": index } as CSSProperties}>
            <span className="home-fact__value">{fact.value}</span>
            <span className="home-fact__label">{fact.label}</span>
          </div>
        ))}
      </div>
      <p className="home-source">
        Source:{" "}
        {kiosk ? (
          WHO_SOURCE.title
        ) : (
          <a href={WHO_SOURCE.url} target="_blank" rel="noopener noreferrer">
            {WHO_SOURCE.title}
          </a>
        )}
      </p>
    </section>
  );
}

function Results({ kiosk }: { kiosk: boolean }) {
  return (
    <section className="home-section" aria-labelledby="results-title" data-reveal>
      <div className="home-section__head">
        <p className="home-eyebrow">Results</p>
        <h2 id="results-title" className="home-section__title">
          Measured, not guessed
        </h2>
        <p className="home-section__lead">Tested on people the AI never saw while it was learning, the hardest and most honest test.</p>
      </div>
      <div className="home-results">
        {RESULTS.map((result, index) => (
          <div key={result.label} className="home-result" style={{ "--i": index } as CSSProperties}>
            <span className="home-result__value">{result.value}</span>
            <span className="home-result__label">{result.label}</span>
            {result.detail && <span className="home-result__detail">{result.detail}</span>}
          </div>
        ))}
      </div>
      <div className="home-limits">
        <p>
          <strong>Honest limits.</strong> {RESULTS_LIMITS}
        </p>
        <p className="home-limits__method">{RESULTS_METHOD}</p>
        {!kiosk && (
          <a className="home-limits__link" href={routeHref("accuracy")}>
            Run the Accuracy Test on this laptop <ArrowRight aria-hidden="true" />
          </a>
        )}
      </div>
    </section>
  );
}

function Team() {
  return (
    <section id="team" className="home-section" aria-labelledby="team-title" data-reveal>
      <div className="home-section__head">
        <p className="home-eyebrow">Team</p>
        <h2 id="team-title" className="home-section__title">
          Meet the team
        </h2>
        <p className="home-section__lead">
          The people behind SignMate. {TEAM_NOTE}
        </p>
      </div>
      <ul className="home-team">
        {TEAM.map((member, index) => {
          const name = member.name.trim();
          const initials = initialsOf(name);
          return (
            <li key={index} className={`home-member${name ? "" : " home-member--placeholder"}`} style={{ "--i": index } as CSSProperties}>
              <span className="home-member__avatar" aria-hidden="true">
                {initials || <User />}
              </span>
              <span className="home-member__name">{name || "Team member"}</span>
              {(member.role.trim() || !name) && <span className="home-member__role">{member.role.trim() || "Name to be added"}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function HomePage() {
  const settings = useSettings();
  const kiosk = settings.kioskMode;
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  // #/home?section=team opens the page at that section.
  useEffect(() => {
    const section = routeParams().get("section");
    if (section) window.requestAnimationFrame(() => scrollToSection(section));
  }, []);

  return (
    <div className="home" ref={rootRef}>
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero__text">
          <p className="home-eyebrow home-hero__eyebrow">
            <Logo size={22} /> American Sign Language → English
          </p>
          <h1 id="home-title" className="home-hero__title">
            SignMate
          </h1>
          <p className="home-hero__tagline">Breaking the silence, one sign at a time.</p>
          <p className="home-hero__lead">
            A real-time, two-way sign language translator that runs entirely in your browser. Sign to the webcam and
            SignMate shows the words in English and says them out loud. Type back and an avatar answers in signs.
          </p>
          <div className="home-hero__actions">
            <a className="btn btn--primary home-btn" href={routeHref("translate")}>
              <Hand aria-hidden="true" /> Start translating
            </a>
            <a className="btn home-btn" href={routeHref("learn")}>
              <Sparkles aria-hidden="true" /> Learn signs
            </a>
            <button type="button" className="btn home-btn home-btn--ghost" onClick={() => scrollToSection("team")}>
              Meet the team <ArrowDown aria-hidden="true" />
            </button>
          </div>
          <ul className="home-hero__facts" aria-label="Key facts">
            <li>Free</li>
            <li>No account</li>
            <li>Works offline</li>
            <li>Camera stays on your device</li>
          </ul>
        </div>
        <HandIllustration />
      </section>

      <Stats />

      <WhyItMatters kiosk={kiosk} />

      <section className="home-section" aria-labelledby="features-title" data-reveal>
        <div className="home-section__head">
          <p className="home-eyebrow">Features</p>
          <h2 id="features-title" className="home-section__title">
            Everything you need to talk across the sign barrier
          </h2>
          <p className="home-section__lead">Four screens for signing, replying and learning, plus a studio to teach it new signs.</p>
        </div>
        <div className="home-features">
          {FEATURES.map((feature, index) => (
            <FeatureCard key={feature.title} feature={feature} kiosk={kiosk} index={index} />
          ))}
        </div>
      </section>

      <section className="home-section" aria-labelledby="how-title" data-reveal>
        <div className="home-section__head">
          <p className="home-eyebrow">How it works</p>
          <h2 id="how-title" className="home-section__title">
            Show. Recognise. Speak.
          </h2>
        </div>
        <ol className="home-steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className="home-step" style={{ "--i": index } as CSSProperties}>
              <span className="home-step__num" aria-hidden="true">
                {index + 1}
              </span>
              <span className="home-step__icon">{step.icon}</span>
              <h3 className="home-step__title">{step.title}</h3>
              <p className="home-step__text">{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <Results kiosk={kiosk} />

      <section className="home-section home-tech" aria-labelledby="tech-title" data-reveal>
        <div className="home-section__head">
          <p className="home-eyebrow">Built with</p>
          <h2 id="tech-title" className="home-section__title">
            Modern, open web technology
          </h2>
          <p className="home-section__lead">No app to install: it runs in Chrome or Edge on an ordinary laptop, even without internet.</p>
        </div>
        <ul className="home-tech__list">
          {TECH.map((name) => (
            <li key={name} className="home-chip">
              {name}
            </li>
          ))}
        </ul>
      </section>

      <Team />

      <section className="home-cta" aria-labelledby="cta-title" data-reveal>
        <div className="home-cta__main">
          <h2 id="cta-title" className="home-cta__title">
            Ready to try it?
          </h2>
          <p className="home-cta__text">Allow the camera, raise your hands and sign a word.</p>
        </div>
        <div className="home-cta__qr">
          <QrCode size={112} label="QR code: open SignMate on your phone" />
          <span>
            <strong>Try it on your phone</strong>
            <span className="home-cta__url">signmate-pk.github.io</span>
          </span>
        </div>
        <div className="home-hero__actions">
          <a className="btn btn--primary home-btn" href={routeHref("translate")}>
            <Hand aria-hidden="true" /> Start translating
          </a>
          {!kiosk && (
            <button type="button" className="btn home-btn" onClick={() => document.querySelector<HTMLButtonElement>(".theme-picker .icon-btn")?.click()}>
              <Palette aria-hidden="true" /> Pick a theme
            </button>
          )}
        </div>
      </section>

      <footer className="home-footer">
        <p>
          <strong>SignMate</strong> is a helper, not an interpreter. © {new Date().getFullYear()} SignMate team · Built in Pakistan
        </p>
        {!kiosk && (
          <p className="home-footer__links">
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              Source code on GitHub
            </a>
            <span aria-hidden="true">·</span>
            <a href={routeHref("translate")}>Open the translator</a>
            <span aria-hidden="true">·</span>
            <a href={routeHref("poster")}>Printable poster</a>
            <span aria-hidden="true">·</span>
            <button type="button" className="home-footer__kiosk" onClick={() => document.querySelector<HTMLButtonElement>('[aria-label="Start kiosk mode"]')?.click()}>
              <Monitor aria-hidden="true" /> Kiosk mode
            </button>
          </p>
        )}
      </footer>
    </div>
  );
}
