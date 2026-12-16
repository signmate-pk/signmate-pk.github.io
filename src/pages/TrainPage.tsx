import { BrainCircuit, Download, FileJson, Gauge, Layers, LoaderCircle, Plus, Upload } from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { routeHref, routeParams } from "../app/router";
import { BulkSession } from "../components/train/BulkSession";
import { RetrainDialog } from "../components/train/RetrainDialog";
import { recognizer } from "../recognition/client";
import { BulkSetupDialog, DeleteWordDialog, ImportDialog } from "../components/train/StudioDialogs";
import { WordEditorDialog } from "../components/train/WordEditorDialog";
import { WordList } from "../components/train/WordList";
import { WordWorkspace } from "../components/train/WordWorkspace";
import { Segmented } from "../components/ui";
import { downloadBlob, formatBytes } from "../lib/download";
import { backupFileName, BackupError, BACKUP_EXTENSION, type BackupContent } from "../storage/backup";
import type { ImportSummary } from "../storage/library";
import { library, useLibrary, useStorageInfo } from "../storage/useLibrary";
import {
  COUNTDOWN_STEP_CHOICES,
  RECORD_DURATION_CHOICES,
  SAMPLE_TARGET_CHOICES,
  updateSettings,
  useSettings,
} from "../state/settings";
import { DEFAULT_FILTER, filterWords, studioStats, type WordFilter } from "../vocabulary/filter";

type DialogState =
  | null
  | { kind: "add" }
  | { kind: "edit"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "bulk" }
  | { kind: "retrain" }
  | { kind: "import"; content: BackupContent; fileName: string };

interface Notice {
  tone: "ok" | "error";
  text: string;
}

function Stat({ label, value, sub, tone, progress }: { label: string; value: string; sub: string; tone?: "danger"; progress?: number }) {
  return (
    <div className={`stat${tone ? ` stat--${tone}` : ""}`}>
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {progress !== undefined && (
        <span className="progress" aria-hidden="true">
          <span className="progress__fill" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
      <span className="stat__sub">{sub}</span>
    </div>
  );
}

function importSummaryText(summary: ImportSummary): string {
  const parts = [`${summary.samplesAdded} samples`, `${summary.wordsAdded} new words`];
  if (summary.modelsAdded) parts.push(`${summary.modelsAdded} models`);
  let text = `Imported ${parts.join(", ")} (${summary.mode === "replace" ? "replaced" : "merged"}).`;
  if (summary.samplesSkipped) text += ` ${summary.samplesSkipped} samples were already here.`;
  if (summary.invalid) text += ` ${summary.invalid} damaged entries skipped.`;
  return text;
}

/** Training Studio: teach SignBridge each word by recording a few samples. */
export function TrainPage() {
  const snapshot = useLibrary();
  const settings = useSettings();
  const target = settings.samplesTarget;
  const [rawFilter, setFilter] = useState<WordFilter>(DEFAULT_FILTER);
  // A category can disappear (its last word deleted, or replaced by an import): fall back to all.
  const filter =
    rawFilter.category === "all" || snapshot.categories.includes(rawFilter.category) ? rawFilter : { ...rawFilter, category: "all" };
  // #/train?word=<id> opens that word (the Accuracy Test's "Re-record" links).
  const [selectedId, setSelectedId] = useState<string | null>(() => routeParams().get("word"));
  const [dialog, setDialog] = useState<DialogState>(null);
  const [bulkIds, setBulkIds] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const training = useSyncExternalStore(recognizer.subscribe, recognizer.getTraining);

  const stats = useMemo(() => studioStats(snapshot.words, target), [snapshot.words, target]);
  const storage = useStorageInfo(stats.samples);
  const visible = useMemo(() => filterWords(snapshot.words, filter, target), [snapshot.words, filter, target]);
  const selected =
    snapshot.words.find((word) => word.id === selectedId) ?? visible[0] ?? snapshot.words[0] ?? null;
  const bulkCandidates = useMemo(() => visible.filter((word) => word.samplesCount < target).map((word) => word.id), [visible, target]);

  const show = (next: Notice) => {
    setNotice(next);
    window.setTimeout(() => setNotice((current) => (current === next ? null : current)), 8000);
  };

  const exportBackup = async () => {
    setBusy("Preparing backup…");
    try {
      const blob = await library.exportBackup();
      const name = backupFileName();
      downloadBlob(blob, name);
      show({ tone: "ok", text: `Backup saved as ${name} (${formatBytes(blob.size)}). Keep a copy on a USB stick.` });
    } catch (error) {
      show({ tone: "error", text: `Backup failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const exportVocabulary = () => {
    downloadBlob(new Blob([library.exportVocabularyJson()], { type: "application/json" }), "vocabulary.json");
  };

  const chooseImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy("Reading backup…");
    try {
      const content = await library.readBackup(file);
      setDialog({ kind: "import", content, fileName: file.name });
    } catch (error) {
      show({ tone: "error", text: error instanceof BackupError ? error.message : `Could not read the file: ${String(error)}` });
    } finally {
      setBusy(null);
    }
  };

  if (snapshot.status.state === "loading") {
    return (
      <div className="page-state">
        <LoaderCircle className="spin" aria-hidden="true" /> Opening the word library…
      </div>
    );
  }
  if (snapshot.status.state === "error") {
    return (
      <div className="page-state card" role="alert">
        <h2>The word library could not open</h2>
        <p className="muted">{snapshot.status.message}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }

  if (bulkIds) {
    return <BulkSession wordIds={bulkIds} settings={settings} onExit={() => setBulkIds(null)} />;
  }

  const editing = dialog?.kind === "edit" || dialog?.kind === "delete" ? snapshot.words.find((word) => word.id === dialog.id) : undefined;

  return (
    <div className="studio">
      <header className="studio__head">
        <div>
          <h1>Training Studio</h1>
          <p className="muted">
            {snapshot.languageName} ({snapshot.language}). Teach SignBridge each sign with a few recordings. Everything stays
            on this computer.
          </p>
        </div>
        <div className="studio__actions">
          <button type="button" className="btn btn--primary" onClick={() => setDialog({ kind: "add" })}>
            <Plus aria-hidden="true" /> Add word
          </button>
          <button type="button" className="btn" onClick={() => setDialog({ kind: "bulk" })}>
            <Layers aria-hidden="true" /> Bulk record
          </button>
          <button type="button" className="btn" onClick={() => setDialog({ kind: "retrain" })}>
            <BrainCircuit aria-hidden="true" />
            {training.state === "running"
              ? `Training ${training.progress ? Math.round((training.progress.epoch / training.progress.epochs) * 100) : 0}%`
              : "Retrain"}
          </button>
          <a className="btn" href={routeHref("accuracy")}>
            <Gauge aria-hidden="true" /> Accuracy test
          </a>
          <button type="button" className="btn" onClick={() => void exportBackup()} disabled={busy !== null}>
            <Download aria-hidden="true" /> Export backup
          </button>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={busy !== null}>
            <Upload aria-hidden="true" /> Import
          </button>
          <button type="button" className="btn btn--ghost" onClick={exportVocabulary} title="Download the word list as vocabulary.json">
            <FileJson aria-hidden="true" /> vocabulary.json
          </button>
          <input ref={fileInput} type="file" accept={BACKUP_EXTENSION} hidden onChange={(event) => void chooseImport(event)} />
        </div>
      </header>

      {(notice || busy) && (
        <div className={`notice notice--${busy ? "busy" : notice?.tone}`} role="status">
          {busy ? (
            <>
              <LoaderCircle className="spin" aria-hidden="true" /> {busy}
            </>
          ) : (
            notice?.text
          )}
        </div>
      )}

      <div className="stats">
        <Stat
          label="Words ready"
          value={`${stats.ready} / ${stats.total}`}
          sub={`${target}+ samples each`}
          progress={stats.total ? stats.ready / stats.total : 0}
        />
        <Stat label="Words trained" value={`${stats.trained} / ${stats.total}`} sub={stats.trained ? "In the current model" : "No model trained yet"} />
        <Stat label="Samples recorded" value={String(stats.samples)} sub={`${stats.started} words started`} />
        <Stat label="Weak words" value={String(stats.weak)} sub="Too few or poor samples" tone={stats.weak ? "danger" : undefined} />
        <div className="stat stat--settings">
          <span className="stat__label">Recording</span>
          <div className="stat__controls">
            <div className="stat__control">
              <span>Samples per word</span>
              <Segmented
                label="Samples per word"
                value={String(target)}
                options={SAMPLE_TARGET_CHOICES.map((n) => ({ value: String(n), label: String(n) }))}
                onChange={(value) => updateSettings({ samplesTarget: Number(value) })}
              />
            </div>
            <div className="stat__control">
              <span>Sign length</span>
              <Segmented
                label="Sign length"
                value={String(settings.recordDurationMs)}
                options={RECORD_DURATION_CHOICES.map((ms) => ({ value: String(ms), label: `${ms / 1000} s` }))}
                onChange={(value) => updateSettings({ recordDurationMs: Number(value) })}
              />
            </div>
            <div className="stat__control">
              <span>Countdown</span>
              <Segmented
                label="Countdown speed"
                value={String(settings.countdownStepMs)}
                options={COUNTDOWN_STEP_CHOICES.map((ms) => ({ value: String(ms), label: ms >= 800 ? "Normal" : "Fast" }))}
                onChange={(value) => updateSettings({ countdownStepMs: Number(value) })}
              />
            </div>
          </div>
          <span className="stat__sub">
            {storage?.usageMb != null ? `${storage.usageMb.toFixed(1)} MB stored` : "Storage size unknown"}
            {storage?.persisted ? " · protected from clearing" : ""}
          </span>
        </div>
      </div>

      <div className="studio__body">
        <WordList
          words={visible}
          personal={snapshot.personal}
          categories={snapshot.categories}
          filter={filter}
          onFilterChange={setFilter}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
          target={target}
        />
        {selected ? (
          <WordWorkspace
            key={selected.id}
            word={selected}
            personal={snapshot.personal.get(selected.id) ?? 0}
            settings={settings}
            onEdit={() => setDialog({ kind: "edit", id: selected.id })}
            onDelete={() => setDialog({ kind: "delete", id: selected.id })}
          />
        ) : (
          <div className="page-state card">No words yet. Add one to start.</div>
        )}
      </div>

      {dialog?.kind === "add" && (
        <WordEditorDialog
          word={null}
          categories={snapshot.categories}
          defaultCategory={filter.category !== "all" ? filter.category : "Common Phrases"}
          onClose={() => setDialog(null)}
          onSaved={(word) => {
            setDialog(null);
            setFilter({ ...DEFAULT_FILTER, category: word.category });
            setSelectedId(word.id);
            show({ tone: "ok", text: `Added “${word.word}”. Record a few samples now.` });
          }}
        />
      )}
      {dialog?.kind === "edit" && editing && (
        <WordEditorDialog
          word={editing}
          categories={snapshot.categories}
          defaultCategory={editing.category}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "delete" && editing && (
        <DeleteWordDialog
          word={editing}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            setSelectedId(null);
            show({ tone: "ok", text: `Deleted “${editing.word}”.` });
          }}
        />
      )}
      {dialog?.kind === "bulk" && (
        <BulkSetupDialog
          count={bulkCandidates.length}
          listSize={visible.length}
          target={target}
          onClose={() => setDialog(null)}
          onStart={() => {
            setDialog(null);
            setBulkIds(bulkCandidates);
          }}
        />
      )}
      {dialog?.kind === "retrain" && <RetrainDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "import" && (
        <ImportDialog
          content={dialog.content}
          fileName={dialog.fileName}
          samplesHere={stats.samples}
          onClose={() => setDialog(null)}
          onImported={(summary) => {
            setDialog(null);
            show({ tone: "ok", text: importSummaryText(summary) });
          }}
        />
      )}
    </div>
  );
}
