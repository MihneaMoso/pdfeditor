/**
 * The published keyboard-shortcut reference.
 */

import { Dialog } from "../../components/ui/dialog.tsx";
import { Button } from "../../components/ui/controls.tsx";

const GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: "Documents",
    items: [
      ["Ctrl / ⌘ + O", "Open a PDF"],
      ["Ctrl / ⌘ + S", "Save in this browser (the file on disk is untouched)"],
      ["Ctrl / ⌘ + Z", "Undo"],
      ["Ctrl / ⌘ + Shift + Z", "Redo"],
      ["Ctrl / ⌘ + Y", "Redo"],
      ["Ctrl / ⌘ + F", "Search the document"],
    ],
  },
  {
    title: "Viewing",
    items: [
      ["Page Down / ↓", "Next page"],
      ["Page Up / ↑", "Previous page"],
      ["Home", "First page"],
      ["End", "Last page"],
      ["+ / =", "Zoom in"],
      ["-", "Zoom out"],
      ["0", "Actual size"],
      ["?", "This dialog"],
      ["Esc", "Clear the current selection"],
      ["Esc (with search results)", "Dismiss the search highlights"],
    ],
  },
  {
    title: "Tools",
    items: [
      ["V", "Select"],
      ["H", "Pan"],
      ["E", "Edit text (click a line, then rewrite it)"],
      ["T", "Text box"],
      ["R", "Rectangle"],
      ["O", "Ellipse"],
      ["L", "Line"],
      ["P", "Draw"],
      ["I", "Place an image"],
      ["G", "Place a signature"],
      ["X", "Redact"],
      ["1", "Highlight"],
      ["2", "Underline"],
      ["3", "Strikethrough"],
      ["Delete", "Delete the selected annotation"],
    ],
  },
];

export interface ShortcutsDialogProps {
  onClose: () => void;
}

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  return (
    <Dialog
      title="Keyboard shortcuts"
      onClose={onClose}
      width={560}
      footer={
        <Button variant="primary" data-autofocus onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="shortcuts">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.items.map(([keys, description]) => (
                <div key={keys + description} className="shortcuts__row">
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
