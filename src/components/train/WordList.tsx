import { Search } from "lucide-react";
import { useMemo } from "react";
import { ACTIVE_WORD_IDS, isActiveWord } from "../../vocabulary/active";
import { PersonalBadge } from "../PersonalBadge";
import { isBasic } from "../../vocabulary/basic";
import { DEFAULT_FILTER, mustRecordYourself, type SetFilter, type StatusFilter, type WordFilter } from "../../vocabulary/filter";
import { isWeak, wordStatus, type WordRecord } from "../../vocabulary/types";

const SET_OPTIONS: readonly { value: SetFilter; label: string; title: string }[] = [
  { value: "all", label: "All words", title: "Every word in the vocabulary" },
  { value: "active", label: "Recognized", title: `The ${ACTIVE_WORD_IDS.size} everyday words live translation recognizes (plus words you add yourself)` },
  { value: "basic", label: "Basic ASL", title: "Everyday words with training data, numbers 1–10 and letters A–Z" },
  { value: "record", label: "Record yourself", title: "Signs no shipped dataset covers well enough: record them, then use Bulk record" },
];

const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "new", label: "Not started" },
  { value: "recording", label: "In progress" },
  { value: "ready", label: "Ready" },
  { value: "weak", label: "Weak" },
];

function SampleDots({ count, target }: { count: number; target: number }) {
  const shown = Math.min(target, 10);
  return (
    <span className="dots" aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className={`dots__dot${i < count ? " dots__dot--on" : ""}`} />
      ))}
    </span>
  );
}

/** Searchable, filterable list of every word, grouped by category. */
export function WordList({
  words,
  categories,
  filter,
  onFilterChange,
  selectedId,
  onSelect,
  target,
  personal,
}: {
  words: readonly WordRecord[];
  /** The user's own recordings per word (LibrarySnapshot.personal). */
  personal: ReadonlyMap<string, number>;
  categories: readonly string[];
  filter: WordFilter;
  onFilterChange: (filter: WordFilter) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  target: number;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, WordRecord[]>();
    for (const word of words) {
      const list = map.get(word.category);
      if (list) list.push(word);
      else map.set(word.category, [word]);
    }
    return [...map.entries()];
  }, [words]);

  return (
    <section className="wordlist card" aria-label="Words">
      <div className="wordlist__filters">
        <label className="search">
          <Search aria-hidden="true" />
          <input
            type="search"
            placeholder="Search words or synonyms"
            value={filter.query}
            onChange={(event) => onFilterChange({ ...filter, query: event.target.value })}
            aria-label="Search words"
          />
        </label>
        <div className="chips" role="radiogroup" aria-label="Word set">
          {SET_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              title={option.title}
              aria-checked={filter.set === option.value}
              className="chip"
              onClick={() => onFilterChange({ ...filter, set: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
        <select
          className="select select--full"
          value={filter.category}
          onChange={(event) => onFilterChange({ ...filter, category: event.target.value })}
          aria-label="Category"
        >
          <option value="all">All categories</option>
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
        <div className="chips" role="radiogroup" aria-label="Show">
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={filter.status === option.value}
              className={`chip${option.value === "weak" ? " chip--danger" : ""}`}
              onClick={() => onFilterChange({ ...filter, status: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <div className="wordlist__scroll">
        {words.length === 0 ? (
          <div className="wordlist__empty">
            <p className="muted">No words match.</p>
            <button type="button" className="btn btn--small" onClick={() => onFilterChange(DEFAULT_FILTER)}>
              Clear filters
            </button>
          </div>
        ) : (
          groups.map(([category, list]) => (
            <div key={category} className="wordlist__group">
              <h3 className="wordlist__heading">
                {category} <span>{list.length}</span>
              </h3>
              <ul className="wordlist__items">
                {list.map((word) => {
                  const status = wordStatus(word, target);
                  const weak = isWeak(word);
                  return (
                    <li key={word.id}>
                      <button
                        type="button"
                        className={`word-row word-row--${status}${weak ? " word-row--weak" : ""}`}
                        aria-current={word.id === selectedId ? "true" : undefined}
                        onClick={() => onSelect(word.id)}
                      >
                        <span className="word-row__name">
                          {word.emoji && <span className="word-row__emoji">{word.emoji}</span>}
                          {word.word}
                        </span>
                        <span className="word-row__meta">
                          {mustRecordYourself(word.id) && word.samplesCount === 0 && (
                            <span className="word-row__flag" title="No shipped dataset covers this sign well enough: record it yourself">
                              record
                            </span>
                          )}
                          <PersonalBadge count={personal.get(word.id) ?? 0} total={word.samplesCount} />
                          {isActiveWord(word.id) && (
                            <span className="word-row__basic" title="Recognized in live translation">
                              live
                            </span>
                          )}
                          {isBasic(word.id) && !isActiveWord(word.id) && (
                            <span className="word-row__basic" title="Basic ASL">
                              basic
                            </span>
                          )}
                          {weak && <span className="word-row__flag">weak</span>}
                          <SampleDots count={word.samplesCount} target={target} />
                          <span className="word-row__count">
                            {word.samplesCount}/{target}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
