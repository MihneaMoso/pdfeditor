/**
 * The home screen.
 *
 * Everything starts here: open a file, try the sample, or resume a document
 * from this browser. The same screen serves desktop and phone; CSS handles the
 * layout and the `.mobile` class marks the phone variant.
 */

import { Button, IconButton } from "../components/ui/controls.tsx";
import { ICONS } from "../components/ui/icon-set.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import { useStore } from "../lib/store.ts";
import type { DocumentOpening } from "./document-opening.tsx";

export interface HomeScreenProps {
  workspace: Workspace;
  opening: DocumentOpening;
  libraryDocs: readonly { id: string; fileName: string; savedAt: number }[];
  openFromLibrary: (id: string) => Promise<void>;
  removeFromLibrary: (id: string) => Promise<void>;
  openSample: () => Promise<void>;
  savedAgo: (savedAt: number) => string;
  mobile: boolean;
}

export function HomeScreen({
  workspace,
  opening,
  libraryDocs,
  openFromLibrary,
  removeFromLibrary,
  openSample,
  savedAgo,
  mobile,
}: HomeScreenProps) {
  const state = useStore(workspace.store, (value) => value);
  const openSessions = state.sessions.filter((session) => {
    const value = session.store.get();
    return value.status !== "closed";
  });

  return (
    <div className={`home${mobile ? " mobile mobile--home" : ""}`}>
      <header className="home__top">
        <span className="brand">
          PDF<span className="brand__accent">Editor</span>
        </span>
        <span className="home__privacy">
          <ICONS.info size={15} />
          Your files stay on this device
        </span>
      </header>

      <main className="home__main">
        <section className="home__hero">
          <div className="home__intro">
            <span className="eyebrow">Edit PDF · free · in your browser</span>
            <h1>Open a PDF to start editing</h1>
            <p className="home__lead">
              Add text and images, rewrite lines where they sit, and move anything around. Every
              save is reopened and verified. Nothing is uploaded.
            </p>
            <div className="home__actions">
              <Button variant="primary" icon="open" onClick={() => opening.pick()}>
                Open PDF
              </Button>
              <Button icon="file" onClick={() => void openSample()}>
                Try a sample document
              </Button>
            </div>
            <p className="home__hint">
              Drop a PDF anywhere on this page. It opens straight on the canvas.
            </p>
          </div>

          <button
            type="button"
            className="dropzone"
            onClick={() => opening.pick()}
            aria-label="Drop a PDF here or click to browse"
          >
            <span className="dropzone__icon" aria-hidden="true">
              <ICONS.open size={30} />
            </span>
            <span className="dropzone__title">Drag &amp; drop a PDF here</span>
            <span className="dropzone__sub">or click to browse this device</span>
          </button>
        </section>

        <section className="home__features" aria-label="What you can do">
          <article className="feature-card">
            <span className="feature-card__icon" aria-hidden="true">
              <ICONS.textedit size={20} />
            </span>
            <h2>Edit text in place</h2>
            <p>Click a line and type over it. It keeps its own font, size and colour.</p>
          </article>
          <article className="feature-card">
            <span className="feature-card__icon" aria-hidden="true">
              <ICONS.freetext size={20} />
            </span>
            <h2>Add text and images</h2>
            <p>Place a text box or a picture, then drag it and resize it on the page.</p>
          </article>
          <article className="feature-card">
            <span className="feature-card__icon" aria-hidden="true">
              <ICONS.save size={20} />
            </span>
            <h2>Save where you choose</h2>
            <p>Keep a copy in this browser, write over the original, or download a new file.</p>
          </article>
        </section>

        {openSessions.length > 0 ? (
          <section className="home__section" aria-label="Open documents">
            <div className="home__section-head">
              <h2>Open documents</h2>
            </div>
            <ul className="resume__list">
              {openSessions.map((session) => {
                const value = session.store.get();
                return (
                  <li key={value.id} className="resume__item">
                    <button
                      type="button"
                      className="resume__open"
                      onClick={() => workspace.activate(value.id)}
                    >
                      <span className="resume__name">{value.fileName}</span>
                      <span className="resume__state">
                        {value.dirty ? "Unsaved changes" : "All changes saved"}
                      </span>
                    </button>
                    <span className="resume__go" aria-hidden="true">
                      <ICONS.right size={16} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {libraryDocs.length > 0 ? (
          <section className="home__section" aria-label="Saved in this browser">
            <div className="home__section-head">
              <h2>Saved in this browser</h2>
              <p>These live on this device. Deleting one never touches a file you downloaded.</p>
            </div>
            <ul className="recent__list mobile__recent">
              {libraryDocs.map((entry) => (
                <li key={entry.id} className="recent__item">
                  <button
                    type="button"
                    className="recent__open"
                    onClick={() => void openFromLibrary(entry.id)}
                  >
                    <span className="recent__doc" aria-hidden="true">
                      <ICONS.file size={18} />
                    </span>
                    <span className="recent__meta">
                      <span className="recent__name">{entry.fileName}</span>
                      <span className="recent__time">Saved {savedAgo(entry.savedAt)}</span>
                    </span>
                  </button>
                  <IconButton
                    icon="trash"
                    label={`Delete ${entry.fileName} from this browser`}
                    size={16}
                    onClick={() => void removeFromLibrary(entry.id)}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>

      {opening.fileInput}
      {opening.dropActive ? (
        <div className="drop-veil" aria-hidden="true">
          <p>Drop to open</p>
        </div>
      ) : null}
    </div>
  );
}
