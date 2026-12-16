import { ArrowRight, Eye, Flame, LoaderCircle, RotateCcw, Sparkles, Trophy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { routeHref } from "../app/router";
import { resolvePlan, type ResolvedItem } from "../avatar/plan";
import { Player } from "../avatar/player";
import { AvatarStage } from "../components/avatar/AvatarStage";
import { CameraStage } from "../components/CameraStage";
import { Stars } from "../components/learn/Stars";
import { buildLexicon } from "../language/tokenizer";
import { learnSession as session, rateAttempt, shuffled, type Attempt, type SessionSnapshot } from "../learn/scoring";
import { shortcutAllowed } from "../lib/shortcuts";
import { recognizer } from "../recognition/client";
import { live } from "../recognition/live";
import { library, useLibrary } from "../storage/useLibrary";

const player = new Player();

type Phase = "watch" | "checking" | "result";

/**
 * Learn mode for visitors: the avatar shows a word, the visitor copies it, and SignBridge scores the
 * attempt with 0–3 stars, counting streaks. Uses the user's own recordings as the teacher.
 */
export function LearnPage() {
  const snapshot = useLibrary();
  const learnable = useMemo(() => snapshot.words.filter((word) => word.samplesCount > 0), [snapshot.words]);
  const categories = useMemo(() => [...new Set(learnable.map((word) => word.category))], [learnable]);
  const lexicon = useMemo(() => buildLexicon(snapshot.words), [snapshot.words]);
  const [category, setCategory] = useState("all");
  const [deck, setDeck] = useState<string[]>([]);
  const [position, setPosition] = useState(0);
  const [phase, setPhase] = useState<Phase>("watch");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [stats, setStats] = useState<SessionSnapshot>(() => session.snapshot());
  const [items, setItems] = useState<ResolvedItem[]>([]);
  const wordId = deck[position] ?? null;
  const word = wordId ? library.getWord(wordId) : undefined;

  // A new shuffled deck whenever the category or the set of recorded words changes.
  const learnableKey = learnable.map((w) => w.id).join(",");
  useEffect(() => {
    const pool = learnable.filter((w) => category === "all" || w.category === category).map((w) => w.id);
    setDeck(shuffled(pool));
    setPosition(0);
    setPhase("watch");
    setAttempt(null);
  }, [category, learnableKey]); // learnableKey stands for `learnable` (a new array every render)

  // Load the avatar demo of the current word and loop it.
  useEffect(() => {
    if (!wordId || !word) return;
    let cancelled = false;
    void resolvePlan([{ kind: "sign", source: word.word, wordId, label: word.word.toUpperCase() }], lexicon).then((plan) => {
      if (cancelled) return;
      setItems(plan.items);
      player.setLoop(true);
      player.load(plan.timeline, true);
    });
    return () => {
      cancelled = true;
    };
  }, [wordId, word, lexicon]);

  // Each sign the visitor makes is scored against the current word.
  const phaseRef = useRef(phase);
  const wordRef = useRef(wordId);
  useEffect(() => {
    phaseRef.current = phase;
    wordRef.current = wordId;
  });
  useEffect(() => {
    live.mode = "capture";
    live.options = { ...live.options, endGesture: false };
    live.start();
    const off = live.onSign((sign) => {
      const target = wordRef.current;
      if (!target || phaseRef.current !== "watch") return;
      setPhase("checking");
      recognizer
        .score(sign, target)
        .then((result) => {
          const rated = rateAttempt(target, result.closeness, result.ranked);
          setStats(session.record(target, rated.stars));
          setAttempt(rated);
          setPhase("result");
        })
        .catch(() => setPhase("watch"));
    });
    return () => {
      off();
      live.stop();
      live.mode = "translate";
      player.pause();
    };
  }, []);

  const next = useCallback(() => {
    setAttempt(null);
    setPhase("watch");
    if (position + 1 < deck.length) {
      setPosition(position + 1);
    } else {
      setDeck((cards) => shuffled(cards)); // whole deck done: a new round in a new order
      setPosition(0);
    }
  }, [position, deck.length]);
  const retry = useCallback(() => {
    setAttempt(null);
    setPhase("watch");
    player.replay();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutAllowed(event)) return;
      if (event.key === "Enter" || event.key === "ArrowRight") next();
      else if (event.key === "r" || event.key === "R") retry();
      else if (event.key === "w" || event.key === "W") player.replay();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, retry]);

  if (snapshot.status.state === "ready" && learnable.length === 0) {
    return (
      <div className="page-state card">
        <Sparkles aria-hidden="true" />
        <h2>Nothing to learn yet</h2>
        <p className="muted">
          Learn mode uses your recordings as the teacher. Record a few signs in the <a href={routeHref("train")}>Training Studio</a> first.
        </p>
      </div>
    );
  }

  return (
    <div className="learn">
      <header className="learn__head">
        <div>
          <h1>Learn</h1>
          <p className="muted">Watch the sign, then copy it. SignBridge gives you up to three stars.</p>
        </div>
        <div className="learn__stats" aria-label="Your score">
          <span className="learn__stat" title="Stars this session">
            <Sparkles aria-hidden="true" /> {stats.totalStars}
          </span>
          <span className={`learn__stat${stats.streak >= 3 ? " learn__stat--hot" : ""}`} title="Streak: signs in a row with 2+ stars">
            <Flame aria-hidden="true" /> {stats.streak}
          </span>
          <span className="learn__stat" title="Best streak">
            <Trophy aria-hidden="true" /> {stats.bestStreak}
          </span>
          <span className="learn__stat" title="Words learned">
            {stats.learned} learned
          </span>
          <select className="select" value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Category">
            <option value="all">All recorded words ({learnable.length})</option>
            {categories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="learn__body">
        <section className="card learn__demo" aria-label="Watch">
          <p className="bulk__label">Sign this</p>
          <div className="gloss gloss--huge">{word ? word.word.toUpperCase() : "…"}</div>
          <AvatarStage player={player} items={items} />
        </section>

        <section className="card learn__try" aria-label="Your turn">
          <CameraStage maxHeight="min(52dvh, 30rem)">
            <div className="learn__overlay" aria-live="polite">
              {phase === "watch" && word && <span className="learn__prompt">Your turn: sign {word.word.toUpperCase()}</span>}
              {phase === "checking" && (
                <span className="learn__prompt">
                  <LoaderCircle className="spin" aria-hidden="true" /> Checking…
                </span>
              )}
              {phase === "result" && attempt && (
                <div className="learn__result">
                  <Stars count={attempt.stars} />
                  <strong>{attempt.message}</strong>
                </div>
              )}
            </div>
          </CameraStage>
          <div className="learn__feedback">
            {phase === "result" && attempt ? (
              <>
                <p>
                  Match with the recordings: <strong>{Math.round(attempt.closeness * 100)}%</strong>
                  {attempt.lookedLike && (
                    <span className="muted"> · It looked more like {library.getWord(attempt.lookedLike)?.word.toUpperCase() ?? "another sign"}.</span>
                  )}
                </p>
                <div className="row gap-sm">
                  <button type="button" className="btn" onClick={retry}>
                    <RotateCcw aria-hidden="true" /> Try again <kbd>R</kbd>
                  </button>
                  <button type="button" className="btn btn--primary" onClick={next}>
                    Next word <ArrowRight aria-hidden="true" /> <kbd>Enter</kbd>
                  </button>
                </div>
              </>
            ) : (
              <div className="row gap-sm">
                <p className="muted">Raise your hands and sign when ready; lower them when done.</p>
                <button type="button" className="btn btn--small" onClick={() => player.replay()}>
                  <Eye aria-hidden="true" /> Watch again <kbd>W</kbd>
                </button>
                <button type="button" className="btn btn--small" onClick={next}>
                  Skip <ArrowRight aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
