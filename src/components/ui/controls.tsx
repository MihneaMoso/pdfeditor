/**
 * Shared controls.
 *
 * Semantic HTML throughout: real `<button>`s, `<input>`s and `<select>`s, so
 * keyboard access, focus order and assistive-technology announcements come for
 * free rather than being re-implemented.
 */

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { ICONS } from "./icon-set.ts";
import type { IconProps } from "./icons.tsx";

type ButtonVariant = "default" | "primary" | "danger" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "small" | "medium";
  loading?: boolean;
  icon?: keyof typeof ICONS;
  children?: ReactNode;
}

export function Button({
  variant = "default",
  size = "medium",
  loading = false,
  icon,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  const Icon = icon === undefined ? undefined : ICONS[icon];
  return (
    <button
      type="button"
      className={["btn", `btn--${variant}`, size === "small" ? "btn--small" : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {Icon !== undefined ? <Icon size={size === "small" ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: keyof typeof ICONS;
  /** The accessible name; icon-only buttons are useless without one. */
  label: string;
  size?: number;
  active?: boolean;
  badge?: number;
}

export function IconButton({
  icon,
  label,
  size = 18,
  active = false,
  badge,
  className,
  ...rest
}: IconButtonProps) {
  const Icon = ICONS[icon];
  return (
    <button
      type="button"
      className={["icon-btn", active ? "is-active" : "", className ?? ""].filter(Boolean).join(" ")}
      aria-label={label}
      aria-pressed={active || undefined}
      title={label}
      {...rest}
    >
      <Icon size={size} />
      {badge !== undefined && badge > 0 ? <span className="icon-btn__badge">{badge}</span> : null}
    </button>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: SegmentedProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`segmented__item${option.value === value ? " is-active" : ""}`}
          aria-pressed={option.value === value}
          title={option.title ?? option.label}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export interface ColorSwatchesProps {
  value: string | null;
  colors: readonly string[];
  onChange: (color: string | null) => void;
  allowNone?: boolean;
  label: string;
}

export function ColorSwatches({ value, colors, onChange, allowNone, label }: ColorSwatchesProps) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {allowNone === true ? (
        <button
          type="button"
          className={`swatch swatch--none${value === null ? " is-active" : ""}`}
          aria-label={`${label}: none`}
          aria-pressed={value === null}
          title="No fill"
          onClick={() => onChange(null)}
        />
      ) : null}
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          className={`swatch${value === color ? " is-active" : ""}`}
          style={{ background: color }}
          aria-label={`${label}: ${color}`}
          aria-pressed={value === color}
          title={color}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}

export interface FieldProps {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}

export function Field({ label, hint, children, htmlFor }: FieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint !== undefined ? <p className="field__hint">{hint}</p> : null}
    </div>
  );
}

export interface BadgeProps {
  tone?: "neutral" | "accent" | "warning" | "danger" | "success";
  children: ReactNode;
}

export function Badge({ tone = "neutral", children }: BadgeProps) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

export interface SpinnerProps {
  label?: string;
}

export function Spinner({ label = "Working" }: SpinnerProps) {
  return (
    <span className="spinner" role="status" aria-live="polite">
      <span className="spinner__dot" />
      <span className="spinner__dot" />
      <span className="spinner__dot" />
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

export interface IconProps2 extends IconProps {}
export type { IconProps };
