/** Dialogs of the Training Studio: delete word, bulk-record setup, import backup. */
import { useState } from "react";
import type { BackupContent } from "../../storage/backup";
import { LibraryError, type ImportSummary } from "../../storage/library";
import { library } from "../../storage/useLibrary";
import type { WordRecord } from "../../vocabulary/types";
import { Dialog } from "../Dialog";

export function DeleteWordDialog({ word, onClose, onDeleted }: { word: WordRecord; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    await library.deleteWord(word.id);
    onDeleted();
  };
  return (
    <Dialog
      title={`Delete “${word.word}”?`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep it
          </button>
          <button type="button" className="btn btn--danger" onClick={() => void confirm()} disabled={busy}>
            Delete word
          </button>
        </>
      }
    >
      <p>
        This deletes the word{word.samplesCount > 0 ? ` and its ${word.samplesCount} recorded samples` : ""}. It cannot be
        undone, unless you have a backup.
      </p>
    </Dialog>
  );
}

export function BulkSetupDialog({
  count,
  listSize,
  target,
  onClose,
  onStart,
}: {
  count: number;
  listSize: number;
  target: number;
  onClose: () => void;
  onStart: () => void;
}) {
  return (
    <Dialog
      title="Bulk record"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={onStart} disabled={count === 0}>
            Start recording
          </button>
        </>
      }
    >
      {count === 0 ? (
        <p>All {listSize} words in the current list already have {target} samples. Choose another category or status filter.</p>
      ) : (
        <>
          <p>
            <strong>{count}</strong> of the {listSize} words in the current list have fewer than {target} samples. SignBridge
            will go through them one by one: countdown, sign, next. No clicking needed.
          </p>
          <ul className="keys">
            <li>
              <kbd>Space</kbd> pause or resume
            </li>
            <li>
              <kbd>S</kbd> skip the word
            </li>
            <li>
              <kbd>⌫</kbd> redo the last sample
            </li>
            <li>
              <kbd>Esc</kbd> stop
            </li>
          </ul>
          <p className="muted">Tip: filter the list first (for example one category) to record a set in one go.</p>
        </>
      )}
    </Dialog>
  );
}

export function ImportDialog({
  content,
  fileName,
  samplesHere,
  onClose,
  onImported,
}: {
  content: BackupContent;
  fileName: string;
  samplesHere: number;
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}) {
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (mode: "merge" | "replace") => {
    setBusy(true);
    setError(null);
    try {
      onImported(await library.importBackup(content, mode));
    } catch (problem) {
      setError(problem instanceof LibraryError || problem instanceof Error ? problem.message : String(problem));
      setBusy(false);
    }
  };

  const created = content.createdAt ? new Date(content.createdAt).toLocaleString() : "unknown date";
  return (
    <Dialog
      title="Import backup"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--danger"
            onClick={() => void run("replace")}
            disabled={busy || !replaceConfirmed}
          >
            Replace everything
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void run("merge")} disabled={busy}>
            Merge into my library
          </button>
        </>
      }
    >
      <dl className="info-grid">
        <div>
          <dt>File</dt>
          <dd>{fileName}</dd>
        </div>
        <div>
          <dt>Made on</dt>
          <dd>{created}</dd>
        </div>
        <div>
          <dt>Language</dt>
          <dd>{content.languageName || content.language || "?"}</dd>
        </div>
        <div>
          <dt>Words</dt>
          <dd>{content.words.length}</dd>
        </div>
        <div>
          <dt>Samples</dt>
          <dd>{content.samples.length}</dd>
        </div>
        <div>
          <dt>Models</dt>
          <dd>{content.models.length}</dd>
        </div>
      </dl>
      {content.skipped > 0 && (
        <p className="rec-message rec-message--warn">{content.skipped} damaged entries in the file will be skipped.</p>
      )}
      <p>
        <strong>Merge</strong> keeps everything on this computer and adds what is new.{" "}
        <strong>Replace</strong> deletes this computer’s library first.
      </p>
      <label className="check">
        <input type="checkbox" checked={replaceConfirmed} onChange={(event) => setReplaceConfirmed(event.target.checked)} />
        I understand that Replace deletes the {samplesHere} samples on this computer.
      </label>
      {busy && <p className="muted">Importing…</p>}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
