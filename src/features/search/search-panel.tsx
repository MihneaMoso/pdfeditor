/**
 * Text search across the document, with result navigation.
 */

import { useEffect, useRef, useState } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { Button, IconButton } from "../../components/ui/controls.tsx";

export interface SearchPanelProps {
  session: DocumentSession;
  onGoToPage(index: number): void;
}

export function SearchPanel({ session, onGoToPage }: SearchPanelProps) {
  const state = useStore(session.store, (value) => value);
  const [query, setQuery] = useState(state.search.query);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Follow the session's search state: a click outside the panel, Escape or a
  // programmatic clear also empties the input.
  useEffect(() => {
    setQuery(state.search.query);
  }, [state.search.query]);

  const { matches, activeIndex, running, error } = state.search;

  const clear = (): void => {
    session.clearSearch();
    setQuery("");
    inputRef.current?.focus();
  };

  const go = (direction: 1 | -1): void => {
    session.stepSearch(direction);
    const target = matches[(activeIndex + direction + matches.length) % matches.length];
    if (target !== undefined) onGoToPage(target.pageIndex);
  };

  return (
    <div className="search">
      <form
        className="search__form"
        onSubmit={(event) => {
          event.preventDefault();
          void session.runSearch(query);
        }}
      >
        <input
          ref={inputRef}
          className="input"
          type="search"
          value={query}
          placeholder="Find in document"
          aria-label="Find in document"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              clear();
            }
          }}
        />
        <Button type="submit" size="small" loading={running}>
          Find
        </Button>
        {query !== "" || matches.length > 0 ? (
          <Button type="button" size="small" variant="ghost" onClick={clear}>
            Clear
          </Button>
        ) : null}
      </form>

      {error !== null ? <p className="search__error">{error}</p> : null}

      {matches.length > 0 ? (
        <>
          <div className="search__status">
            <span>
              {matches.length} match{matches.length === 1 ? "" : "es"}
            </span>
            <div className="search__nav">
              <IconButton icon="left" label="Previous match" size={14} onClick={() => go(-1)} />
              <span className="search__position">
                {activeIndex + 1} / {matches.length}
              </span>
              <IconButton icon="right" label="Next match" size={14} onClick={() => go(1)} />
            </div>
          </div>
          <ul className="search__results">
            {matches.map((match, index) => (
              <li key={`${match.pageIndex}-${index}`}>
                <button
                  type="button"
                  className={`search__result${index === activeIndex ? " is-active" : ""}`}
                  onClick={() => {
                    session.setSearchIndex(index);
                    onGoToPage(match.pageIndex);
                  }}
                >
                  <span className="search__page">Page {match.pageIndex + 1}</span>
                  <span className="search__text">{match.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : query !== "" && !running ? (
        <p className="panel__empty">No match for “{query}”.</p>
      ) : null}
    </div>
  );
}
