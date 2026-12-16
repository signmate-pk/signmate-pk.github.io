import { useId, useState, type FormEvent } from "react";
import { LibraryError, type WordInput } from "../../storage/library";
import { library } from "../../storage/useLibrary";
import type { Handedness, WordRecord } from "../../vocabulary/types";
import { Dialog } from "../Dialog";
import { Segmented } from "../ui";

/** Add a new word, or edit/rename an existing one. */
export function WordEditorDialog({
  word,
  categories,
  defaultCategory,
  onClose,
  onSaved,
}: {
  /** null = add a new word */
  word: WordRecord | null;
  categories: readonly string[];
  defaultCategory: string;
  onClose: () => void;
  onSaved: (word: WordRecord) => void;
}) {
  const [text, setText] = useState(word?.word ?? "");
  const [category, setCategory] = useState(word?.category ?? defaultCategory);
  const [synonyms, setSynonyms] = useState(word?.synonyms.join(", ") ?? "");
  const [hands, setHands] = useState<Handedness>(word?.oneOrTwoHanded ?? "one");
  const [emoji, setEmoji] = useState(word?.emoji ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = { word: useId(), category: useId(), synonyms: useId(), emoji: useId(), list: useId() };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const input: WordInput = {
      word: text,
      category,
      synonyms: synonyms.split(","),
      oneOrTwoHanded: hands,
      emoji: emoji || null,
    };
    setBusy(true);
    setError(null);
    try {
      const saved = word ? await library.updateWord(word.id, input) : await library.addWord(input);
      onSaved(saved);
    } catch (problem) {
      setError(problem instanceof LibraryError ? problem.message : `Could not save: ${String(problem)}`);
      setBusy(false);
    }
  };

  const formId = useId();
  return (
    <Dialog
      title={word ? `Edit “${word.word}”` : "Add new word"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn--primary" disabled={busy}>
            {word ? "Save changes" : "Add word"}
          </button>
        </>
      }
    >
      <form id={formId} className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor={ids.word}>Word or phrase</label>
          <input id={ids.word} className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={60} autoFocus required />
          <p className="field__hint">Written as it should appear in sentences, e.g. “thank you”.</p>
        </div>
        <div className="field">
          <label htmlFor={ids.category}>Category</label>
          <input
            id={ids.category}
            className="input"
            list={ids.list}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            maxLength={40}
            required
          />
          <datalist id={ids.list}>
            {categories.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <p className="field__hint">Pick one from the list or type a new category.</p>
        </div>
        <div className="field">
          <label htmlFor={ids.synonyms}>Synonyms (optional)</label>
          <input
            id={ids.synonyms}
            className="input"
            value={synonyms}
            onChange={(e) => setSynonyms(e.target.value)}
            placeholder="e.g. hi, hey"
          />
          <p className="field__hint">Separate with commas. Used when translating typed text into signs.</p>
        </div>
        <div className="field-row">
          <div className="field">
            <span className="field__label">Hands used</span>
            <Segmented
              label="Hands used"
              value={hands}
              options={[
                { value: "one", label: "One hand" },
                { value: "two", label: "Two hands" },
              ]}
              onChange={setHands}
            />
          </div>
          <div className="field field--small">
            <label htmlFor={ids.emoji}>Emoji (optional)</label>
            <input id={ids.emoji} className="input" value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={8} placeholder="👋" />
          </div>
        </div>
        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
