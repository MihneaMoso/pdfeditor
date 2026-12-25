/**
 * Modal dialogs.
 *
 * Focus is trapped while the dialog is open and restored to the element that
 * opened it on close, and `Escape` dismisses unless the dialog is marked
 * `persistent`.
 */

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Button, IconButton } from "./controls.tsx";
import { ICONS } from "./icon-set.ts";

export interface DialogProps {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  /** Refuse to close on backdrop click or Escape (destructive confirmations). */
  persistent?: boolean;
  width?: number;
  labelledById?: string;
  /**
   * `sheet` presents the dialog as a bottom sheet that reaches the safe-area
   * edge, which is how a phone shows a modal task; `dialog` is the centred
   * desktop card. Same focus trapping and Escape handling either way.
   */
  variant?: "dialog" | "sheet";
}

export function Dialog({
  title,
  description,
  children,
  footer,
  onClose,
  persistent = false,
  width = 480,
  variant = "dialog",
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Focus moves into the dialog once on mount and returns to the opener only
  // when the dialog unmounts. Inline onClose callbacks must not retrigger this.
  useEffect(() => {
    const restore = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const target =
      panel?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel?.querySelector<HTMLElement>("button, [href], input, select, textarea");
    target?.focus();
    return () => {
      restore?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !persistent) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      const focusable = panel?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable === undefined || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [persistent]);

  return (
    <div className="dialog-backdrop" onPointerDown={() => !persistent && onClose()}>
      <div
        className={variant === "sheet" ? "dialog dialog--sheet" : "dialog"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width }}
        ref={panelRef}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="dialog__head">
          <h2>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} size={16} />
        </header>
        {description !== undefined ? <p className="dialog__description">{description}</p> : null}
        <div className="dialog__body">{children}</div>
        {footer !== undefined ? <footer className="dialog__footer">{footer}</footer> : null}
      </div>
    </div>
  );
}

export interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}

export function ConfirmDialog({
  title,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const confirm = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      onConfirm();
    },
    [onConfirm],
  );

  return (
    <Dialog
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>{cancelLabel}</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={confirm} data-autofocus>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

export const DIALOG_ICON = ICONS.warning;
