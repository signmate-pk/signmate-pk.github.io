import { ArrowLeftRight, CircleCheck, CircleHelp, CircleX, Gauge, LoaderCircle, Mic, Play, RotateCcw, Square, Timer, TriangleAlert, Zap } from "lucide-react";
import { Fragment, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { routeHref } from "../app/router";
import { PersonalBadge } from "../components/PersonalBadge";
import { Segmented, Switch } from "../components/ui";
import { PERSONAL_PRIORITY_MIN } from "../datasets/origin";
import { metrics } from "../lib/metrics";
import type { TimingStats } from "../lib/stats";
import { recognizer } from "../recognition/client";
import { fewShotThreshold } from "../recognition/combine";
import { scoreOf, type AccuracyReport, type StressReport, type Tally, type WordAccuracy } from "../recognition/evaluate";
import { live } from "../recognition/live";
import { useSettings } from "../state/settings";
import { library, useLibrary } from "../storage/useLibrary";
import { getEngine } from "../tracking/engine";
import { ACTIVE_WORD_IDS, testableWords } from "../vocabulary/active";

/** Below this, a word is flagged for re-recording. */
const WEAK = 0.8;
const STRESS_SIGNS = 300;
const TARGETS = { fps: 30, windowMs: 20, wordMs: 300, readyMs: 3000, growthMbPerHour: 10 };

const percent = (value: number) => `${Math.round(value * 100)}%`;
const ms = (value: number) => `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;
const wordName = (id: string) => library.getWord(id)?.word.toUpperCase() ?? id.toUpperCase();

function Tile({ label, value, detail, tone = "neutral" }: { label: string; value: string; detail?: string; tone?: "neutral" | "ok" | "warn" | "bad" }) {
  return (
    <div className={`acc-tile acc-tile--${tone}`}>
      <span className="acc-tile__label">{label}</span>
      <span className="acc-tile__value">{value}</span>
      {detail && <span className="acc-tile__detail">{detail}</span>}
    </div>
  );
}

function toneOf(accuracy: number): "ok" | "warn" | "bad" {
  if (accuracy >= 0.9) return "ok";
  if (accuracy >= WEAK) return "warn";
  return "bad";
}

function ReRecord({ wordId, label = "Re-record" }: { wordId: string; label?: string }) {
  return (
    <a className="btn btn--small btn--ghost" href={routeHref("train", { word: wordId })} title={`Open ${wordName(wordId)} in the Training Studio`}>
      <Mic aria-hidden="true" /> {label}
    </a>
  );
}

/** Accuracy with a bar, e.g. "▬▬▬ 75% 3/4", or a dash when nothing was tested. */
function Score({ tally }: { tally: Pick<Tally, "accuracy" | "correct" | "tested"> | null }) {
  if (!tally) return <span className="muted">–</span>;
  const tone = toneOf(tally.accuracy);
  return (
    <>
      <span className="acc-bar" aria-hidden="true">
        <span className={`acc-bar__fill acc-bar__fill--${tone}`} style={{ width: `${Math.max(2, tally.accuracy * 100)}%` }} />
      </span>
      <span className="acc-table__percent">{percent(tally.accuracy)}</span>
      <span className="acc-table__ratio">
        {tally.correct}/{tally.tested}
      </span>
    </>
  );
}

function WordRow({ entry, personal }: { entry: WordAccuracy; personal: number }) {
  const word = library.getWord(entry.wordId);
  const weak = scoreOf(entry) < WEAK;
  // Below WEAK on the user's own recordings: re-record. Below WEAK on starter recordings only (tested
  // without the network): not known for this webcam yet, so it is marked more quietly.
  const onYours = entry.personal !== null;
  return (
    <tr className={weak && onYours ? "acc-table__weak" : undefined}>
      <th scope="row">
        <span className="acc-word">
          {word?.emoji && <span aria-hidden="true">{word.emoji}</span>}
          {wordName(entry.wordId)}
          <PersonalBadge count={personal} total={word?.samplesCount} />
          {weak &&
            (onYours ? (
              <span className="acc-weak-tag">Below {percent(WEAK)}</span>
            ) : (
              <span className="acc-weak-tag acc-weak-tag--starter" title="Below 80% on starter recordings only: record your own to test it on your webcam">
                Below {percent(WEAK)} · starter only
              </span>
            ))}
        </span>
        {word && <span className="acc-table__category">{word.category}</span>}
      </th>
      <td className="acc-table__score">
        <Score tally={entry.personal} />
      </td>
      <td className="acc-table__score">
        <Score tally={entry} />
      </td>
      <td className="num">{entry.unsure || "–"}</td>
      <td className="num">{entry.wrong || "–"}</td>
      <td className="acc-table__confused">
        {entry.mistakenFor.length > 0 ? entry.mistakenFor.slice(0, 2).map((m) => `${wordName(m.wordId)} ×${m.count}`).join(", ") : "–"}
      </td>
      <td>{weak && <ReRecord wordId={entry.wordId} label={onYours ? "Re-record" : "Record"} />}</td>
    </tr>
  );
}

/** The words below WEAK, at the top of the results: on the user's own recordings first. */
function WeakWords({ weak }: { weak: readonly WordAccuracy[] }) {
  if (weak.length === 0) {
    return (
      <section className="card acc-weak acc-weak--clear" aria-label="Words below 80%">
        <CircleCheck aria-hidden="true" /> Every tested word is at {percent(WEAK)} or better.
      </section>
    );
  }
  const yours = weak.filter((word) => word.personal !== null);
  const starterOnly = weak.filter((word) => word.personal === null);
  return (
    <section className={`card acc-weak${yours.length === 0 ? " acc-weak--starter" : ""}`} aria-labelledby="weak-title">
      <header className="card__header">
        <h2 id="weak-title">
          <TriangleAlert aria-hidden="true" />
          {yours.length > 0
            ? `${yours.length} ${yours.length === 1 ? "word" : "words"} below ${percent(WEAK)} on your recordings`
            : `No word of yours below ${percent(WEAK)}`}
        </h2>
        {starterOnly.length > 0 && <span className="badge">{starterOnly.length} below on starter recordings only</span>}
      </header>
      {yours.length > 0 && (
        <>
          <p className="acc-weak__lead">
            On your own recordings ({yours.length}). Re-record these: sign clearly and steadily, the hands fully in view, then Retrain.
          </p>
          <ul className="acc-weak__list">
            {yours.map((word) => (
              <li key={word.wordId} className="acc-weak__item">
                <strong>{wordName(word.wordId)}</strong>
                <span className="acc-weak__score">{percent(scoreOf(word))}</span>
                <span className="muted">
                  {word.personal?.correct}/{word.personal?.tested} of yours
                </span>
                <ReRecord wordId={word.wordId} />
              </li>
            ))}
          </ul>
        </>
      )}
      {starterOnly.length > 0 && (
        <p className="acc-weak__starter">
          <strong>Not tested on your recordings yet ({starterOnly.length}).</strong> Only starter recordings were tested, by the few-shot
          matcher alone, so these scores are lower than the same signs made live. Record {PERSONAL_PRIORITY_MIN} or more of your own to see
          your real score:{" "}
          {starterOnly.map((word, i) => (
            <Fragment key={word.wordId}>
              {i > 0 && ", "}
              <a href={routeHref("train", { word: word.wordId })}>{wordName(word.wordId)}</a> {percent(word.accuracy)}
            </Fragment>
          ))}
          .
        </p>
      )}
    </section>
  );
}

type WordView = "all" | "weak" | "yours";

function AccuracyResults({ report, personal }: { report: AccuracyReport; personal: ReadonlyMap<string, number> }) {
  const [view, setView] = useState<WordView>("all");
  const weak = report.words.filter((word) => scoreOf(word) < WEAK);
  const withYours = report.words.filter((word) => word.personal !== null);
  const rows = view === "weak" ? weak : view === "yours" ? withYours : report.words;
  const o = report.overall;
  const p = report.personal;
  return (
    <>
      <div className="acc-tiles">
        <Tile
          label="Your recordings"
          value={p ? percent(p.accuracy) : "—"}
          detail={p ? `${p.correct} of ${p.tested} right · target ${percent(WEAK)}` : `none yet: record ${PERSONAL_PRIORITY_MIN}+ of a word`}
          tone={p ? toneOf(p.accuracy) : "neutral"}
        />
        <Tile label="All recordings" value={percent(o.accuracy)} detail={`${o.correct} of ${o.tested} · starter ones few-shot only`} tone={toneOf(o.accuracy)} />
        <Tile label="Shown as “?”" value={percent(o.tested ? o.unsure / o.tested : 0)} detail="unsure: better than a wrong word" />
        <Tile label="Wrong word" value={percent(o.tested ? o.wrong / o.tested : 0)} detail={`${o.wrong} tests`} tone={o.wrong / Math.max(1, o.tested) > 0.1 ? "bad" : "neutral"} />
        <Tile
          label="Left-handed signer"
          value={report.mirrored ? percent(report.mirrored.accuracy) : "—"}
          detail={report.mirrored ? `mirrored recordings · right-handed ${percent(report.asRecorded.accuracy)}` : "not tested"}
          tone={report.mirrored ? toneOf(report.mirrored.accuracy) : "neutral"}
        />
        <Tile
          label="Time per window"
          value={report.perWindowMs ? ms(report.perWindowMs.mean) : "—"}
          detail={report.perWindowMs ? `95% under ${ms(report.perWindowMs.p95)} · target < ${TARGETS.windowMs} ms` : undefined}
          tone={report.perWindowMs ? (report.perWindowMs.p95 < TARGETS.windowMs ? "ok" : "bad") : "neutral"}
        />
      </div>

      <WeakWords weak={weak} />

      <div className="acc-grid">
        <section className="card" aria-labelledby="pairs-title">
          <header className="card__header">
            <h2 id="pairs-title">
              <ArrowLeftRight aria-hidden="true" /> Most confused pairs
            </h2>
            <span className="badge">{report.pairs.length}</span>
          </header>
          {report.pairs.length === 0 ? (
            <p className="muted">No two signs were mixed up. 🎉</p>
          ) : (
            <ol className="acc-pairs">
              {report.pairs.slice(0, 12).map((pair) => (
                <li key={`${pair.a}-${pair.b}`} className="acc-pair">
                  <span className="acc-pair__words">
                    <strong>{wordName(pair.a)}</strong>
                    <ArrowLeftRight aria-hidden="true" />
                    <strong>{wordName(pair.b)}</strong>
                  </span>
                  <span className="acc-pair__count">{pair.count}×</span>
                  <span className="acc-pair__detail muted">
                    {pair.aAsB > 0 && `${wordName(pair.a)} read as ${wordName(pair.b)} ${pair.aAsB}×`}
                    {pair.aAsB > 0 && pair.bAsA > 0 && " · "}
                    {pair.bAsA > 0 && `${wordName(pair.b)} read as ${wordName(pair.a)} ${pair.bAsA}×`}
                  </span>
                  <span className="acc-pair__actions">
                    <ReRecord wordId={pair.aAsB >= pair.bAsA ? pair.a : pair.b} />
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="card__footnote">
            Two signs that look alike to the camera. Re-record the one that is misread most, making the difference (hand shape, place,
            movement) clear, or record a few more samples of both.
          </p>
        </section>

        <section className="card acc-words" aria-labelledby="words-title">
          <header className="card__header">
            <h2 id="words-title">Accuracy per word</h2>
            <Segmented
              label="Show words"
              value={view}
              onChange={setView}
              options={[
                { value: "all", label: `All (${report.words.length})` },
                { value: "weak", label: `Below ${percent(WEAK)} (${weak.length})` },
                { value: "yours", label: `With yours (${withYours.length})` },
              ]}
            />
          </header>
          {rows.length === 0 ? (
            <p className="muted">
              {view === "weak"
                ? `Every tested word is at ${percent(WEAK)} or better.`
                : `No word has your own recordings yet. Record ${PERSONAL_PRIORITY_MIN} or more of a word in the Training Studio.`}
            </p>
          ) : (
            <div className="acc-table-wrap">
              <table className="acc-table">
                <thead>
                  <tr>
                    <th scope="col">Word</th>
                    <th scope="col" title="Your own recordings, as recorded: the closest to signing on this webcam">
                      Your recordings
                    </th>
                    <th scope="col" title="All recordings tested, starter ones included (and their left-handed versions)">
                      All recordings
                    </th>
                    <th scope="col" className="num" title="Shown as “?”">
                      ?
                    </th>
                    <th scope="col" className="num">
                      Wrong
                    </th>
                    <th scope="col">Mistaken for</th>
                    <th scope="col">
                      <span className="visually-hidden">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((entry) => (
                    <WordRow key={entry.wordId} entry={entry} personal={personal.get(entry.wordId) ?? 0} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="card__footnote">
            A word is judged on your own recordings when it has any ({percent(WEAK)} is the goal), otherwise on all its recordings. Each of
            your recordings is tested as if it were a new sign; signing live in other light or clothes can score a little lower.
          </p>
          {report.skipped.length > 0 && (
            <p className="card__footnote">
              Not tested ({report.skipped.length}): {report.skipped.slice(0, 12).map(wordName).join(", ")}
              {report.skipped.length > 12 ? "…" : ""}. A word needs at least 2 recordings: one is left out and matched against the others.
            </p>
          )}
          {report.inactive > 0 && (
            <p className="card__footnote">
              {report.inactive} more words have recordings but are outside the {ACTIVE_WORD_IDS.size} everyday words live translation recognizes,
              so they were not tested. Text → Sign still plays them.
            </p>
          )}
        </section>
      </div>
      <p className="acc-meta muted">
        {o.tested} tests in {(report.durationMs / 1000).toFixed(1)} s at the confidence threshold of {percent(report.threshold)} (
        {percent(fewShotThreshold(report.threshold))} few-shot only) ·{" "}
        {report.networkTests > 0 ? `the network voted on ${report.networkTests} recordings it never trained on` : "few-shot matcher only (no unseen recordings for the network)"} ·{" "}
        {new Date(report.finishedAt).toLocaleTimeString()}
      </p>
    </>
  );
}

type TargetState = "ok" | "bad" | "pending";

function TargetRow({ icon, target, measured, detail, state }: { icon: ReactNode; target: string; measured: string; detail: string; state: TargetState }) {
  const badge = { ok: "Meets target", bad: "Misses target", pending: "Not measured yet" }[state];
  return (
    <tr>
      <th scope="row">
        <span className="acc-target">
          {icon}
          {target}
        </span>
      </th>
      <td className="acc-target__measured">{measured}</td>
      <td className="muted">{detail}</td>
      <td>
        <span className={`acc-state acc-state--${state}`}>
          {state === "ok" ? <CircleCheck aria-hidden="true" /> : state === "bad" ? <CircleX aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}
          {badge}
        </span>
      </td>
    </tr>
  );
}

function timingText(stats: TimingStats | null, unit = "ms"): string {
  if (!stats) return "—";
  return unit === "ms" ? `${ms(stats.p95)} (95%)` : `${stats.p50.toFixed(0)}`;
}

/** The spec's performance targets, each measured on this laptop. */
function PerformanceTargets({ stress }: { stress: StressReport | null }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fps = metrics.fps.stats();
  const fpsLow = (() => {
    const values = metrics.fps.toArray().sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length * 0.05)] : null;
  })();
  const windowStats = stress?.perWindowMs ?? metrics.windowMs.stats();
  const word = metrics.wordLatencyMs.stats();
  const startup = metrics.startup;
  const memory = metrics.memoryTrend();
  const perf = getEngine().getPerf();
  const tensorsStable =
    stress && stress.tensorsBefore !== null && stress.tensorsAfter !== null ? stress.tensorsAfter <= stress.tensorsBefore : null;

  // A pass needs the heap trend (10+ minutes of running); a tensor leak fails at once.
  const memoryState: TargetState =
    tensorsStable === false
      ? "bad"
      : memory.growthMbPerHour === null
        ? "pending"
        : memory.growthMbPerHour < TARGETS.growthMbPerHour
          ? "ok"
          : "bad";

  return (
    <div className="acc-table-wrap">
      <table className="acc-table acc-targets">
        <thead>
          <tr>
            <th scope="col">Target</th>
            <th scope="col">Measured here</th>
            <th scope="col">How</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          <TargetRow
            icon={<Gauge aria-hidden="true" />}
            target={`Tracking ≥ ${TARGETS.fps} FPS`}
            measured={fps ? `${fps.p50.toFixed(0)} FPS` : "—"}
            detail={
              fps
                ? `median of ${fps.count} s with the camera on · slowest 5%: ${fpsLow?.toFixed(0)} FPS · ${perf.resolution}, ${perf.delegate ?? "—"}`
                : "Open Translate (camera on) for a minute, then come back."
            }
            state={fps ? (fps.p50 >= TARGETS.fps - 1 ? "ok" : "bad") : "pending"}
          />
          <TargetRow
            icon={<Zap aria-hidden="true" />}
            target={`Classification < ${TARGETS.windowMs} ms per window`}
            measured={timingText(windowStats)}
            detail={
              windowStats
                ? `${stress?.perWindowMs ? `stress test, ${stress.signs} signs` : `${windowStats.count} live windows`} · mean ${ms(windowStats.mean)}${stress?.usedNetwork ? " · few-shot + network" : ""}`
                : "Run the stress test below, or sign on Translate."
            }
            state={windowStats ? (windowStats.p95 < TARGETS.windowMs ? "ok" : "bad") : "pending"}
          />
          <TargetRow
            icon={<Timer aria-hidden="true" />}
            target={`Word < ${TARGETS.wordMs} ms after the sign ends`}
            measured={timingText(word)}
            detail={
              word
                ? `${word.count} signs · median ${ms(word.p50)} · from the moment the hands stop or drop`
                : "Sign a few words on Translate (or Conversation), then come back."
            }
            state={word ? (word.p95 < TARGETS.wordMs ? "ok" : "bad") : "pending"}
          />
          <TargetRow
            icon={<Play aria-hidden="true" />}
            target={`Ready < ${TARGETS.readyMs / 1000} s after opening`}
            measured={startup.trackerMs !== null ? `${(startup.trackerMs / 1000).toFixed(2)} s` : "—"}
            detail={`screen ${startup.screenMs !== null ? `${(startup.screenMs / 1000).toFixed(2)} s` : "—"} · hand tracking ready ${
              startup.trackerMs !== null ? `${(startup.trackerMs / 1000).toFixed(2)} s` : "—"
            } · first tracked frame ${startup.firstFrameMs !== null ? `${(startup.firstFrameMs / 1000).toFixed(2)} s` : "—"} (this page load)`}
            state={startup.trackerMs !== null ? (startup.trackerMs < TARGETS.readyMs ? "ok" : "bad") : "pending"}
          />
          <TargetRow
            icon={<RotateCcw aria-hidden="true" />}
            target="No memory growth (3-hour session)"
            measured={
              memory.growthMbPerHour !== null
                ? `${memory.growthMbPerHour >= 0 ? "+" : ""}${memory.growthMbPerHour.toFixed(1)} MB/h`
                : memory.latest?.heapMb != null
                  ? `${memory.latest.heapMb.toFixed(0)} MB`
                  : "—"
            }
            detail={[
              memory.growthMbPerHour !== null
                ? `heap trend over ${memory.minutes} min`
                : `trend after 10 min of running (now ${memory.minutes} min)`,
              tensorsStable === null
                ? "stress test checks tensors"
                : `tensors ${stress?.tensorsBefore} → ${stress?.tensorsAfter} over ${stress?.signs} signs`,
            ].join(" · ")}
            state={memoryState}
          />
          <TargetRow
            icon={<Gauge aria-hidden="true" />}
            target="Lower the camera resolution instead of lagging"
            measured={perf.adaptive ? "Auto" : "Fixed"}
            detail={perf.adaptive ? `on: now ${perf.resolution} (${perf.qualityLabel})` : "Settings → Camera quality → Auto turns it on"}
            state={perf.adaptive ? "ok" : "bad"}
          />
        </tbody>
      </table>
    </div>
  );
}

/**
 * Accuracy Test: runs every recording through the recognizer as if it were signed live (held out),
 * shows accuracy per word and the most confused pairs, and checks the performance targets.
 */
export function AccuracyPage() {
  const snapshot = useLibrary();
  const settings = useSettings();
  const test = useSyncExternalStore(recognizer.subscribe, recognizer.getTest);
  const status = useSyncExternalStore(recognizer.subscribe, recognizer.getStatus);
  const [leftHanded, setLeftHanded] = useState(true);

  useEffect(() => recognizer.start(), []);

  const testable = useMemo(() => {
    const words = testableWords(snapshot.words);
    return {
      words: words.length,
      samples: words.reduce((sum, word) => sum + word.samplesCount, 0),
      personal: words.reduce((sum, word) => sum + (snapshot.personal.get(word.id) ?? 0), 0),
    };
  }, [snapshot.words, snapshot.personal]);

  const running = test.running;
  const busy = running !== null;
  const canMirror = settings.mirroredSigning;
  const run = () =>
    recognizer.runAccuracyTest({
      threshold: settings.recognitionThreshold,
      minAgreement: live.options.minAgreement,
      leftHanded: leftHanded && canMirror,
    });

  return (
    <div className="accuracy">
      <header className="accuracy__head">
        <div>
          <h1>Accuracy Test</h1>
          <p className="muted">
            Every recording is recognized as if it were signed live, against all the <em>other</em> recordings, to find the words to
            re-record. Then the speed targets, measured on this laptop.
          </p>
        </div>
        <a className="btn btn--ghost" href={routeHref("train")}>
          Back to the Training Studio
        </a>
      </header>

      <section className="card acc-run" aria-label="Run the accuracy test">
        <div className="acc-run__main">
          <div>
            <p className="acc-run__count">
              {testable.words} words · {testable.samples} recordings to test ({testable.personal} yours)
              {leftHanded && canMirror ? " · ×2 with left-handed versions" : ""}
            </p>
            <p className="muted acc-run__how">
              Each recording is left out of the few-shot matcher; the network only votes on recordings it never trained on. The live rule is
              used: confidence ≥ {percent(settings.recognitionThreshold)} (Settings), or ≥ {percent(fewShotThreshold(settings.recognitionThreshold))}{" "}
              for a word only the few-shot matcher scored, and the stability check. The network trained on the starter recordings, so they
              are tested by the few-shot matcher alone and come out lower here than the same signs made live.
            </p>
          </div>
          <div className="acc-run__controls">
            <label className="acc-filter" title={canMirror ? undefined : "Turn on Settings → Recognize left-handed signing"}>
              <Switch label="Also test left-handed versions" checked={leftHanded && canMirror} onChange={setLeftHanded} />
              <span>Left-handed versions{canMirror ? "" : " (off in Settings)"}</span>
            </label>
            {running?.kind === "accuracy" ? (
              <button type="button" className="btn" onClick={() => recognizer.cancelTest()}>
                <Square aria-hidden="true" /> Stop
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={run} disabled={busy || testable.words === 0 || status.state !== "ready"}>
                <Play aria-hidden="true" /> {test.accuracy ? "Run again" : "Run accuracy test"}
              </button>
            )}
          </div>
        </div>
        {running?.kind === "accuracy" && (
          <div className="acc-progress" role="status">
            <span className="progress">
              <span className="progress__fill" style={{ width: `${running.total ? (running.done / running.total) * 100 : 0}%` }} />
            </span>
            <span className="muted">
              <LoaderCircle className="spin" aria-hidden="true" /> Testing {running.done} of {running.total || "…"} …
            </span>
          </div>
        )}
        {testable.words === 0 && snapshot.status.state === "ready" && (
          <p className="notice notice--error">
            Nothing to test yet: record at least 2 samples of a few words in the <a href={routeHref("train")}>Training Studio</a>.
          </p>
        )}
        {test.error && (
          <p className="notice notice--error" role="alert">
            {test.error.message}
          </p>
        )}
      </section>

      {test.accuracy && <AccuracyResults report={test.accuracy} personal={snapshot.personal} />}

      <section className="card" aria-labelledby="targets-title">
        <header className="card__header">
          <h2 id="targets-title">
            <Gauge aria-hidden="true" /> Performance targets
          </h2>
          {running?.kind === "stress" ? (
            <button type="button" className="btn btn--small" onClick={() => recognizer.cancelTest()}>
              <Square aria-hidden="true" /> Stop ({running.done}/{running.total})
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => recognizer.runStressTest(STRESS_SIGNS)}
              disabled={busy || snapshot.words.every((word) => word.samplesCount === 0)}
              title="Recognizes recordings 300 times in a row: speed per window, and whether any memory is left behind"
            >
              <Zap aria-hidden="true" /> Stress test ({STRESS_SIGNS} signs)
            </button>
          )}
        </header>
        <PerformanceTargets stress={test.stress} />
        <p className="card__footnote">
          Measured continuously while SignBridge runs (no extra load). For the exhibition laptop: open the app, use Translate for a few minutes,
          run the stress test, then check this table. Leave it running for the memory trend.
        </p>
      </section>
    </div>
  );
}
