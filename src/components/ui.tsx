/** Small, accessible form controls shared by every screen. */
import { useId, type ReactNode } from "react";

export function Switch({
  checked,
  onChange,
  label,
  id,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      onClick={() => onChange(!checked)}
    >
      <span className="switch__thumb" />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className="segmented__option"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** One labelled settings row: title + description on the left, control on the right. */
export function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: (controlId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="setting-row">
      <div className="setting-row__text">
        <label className="setting-row__title" htmlFor={id}>
          {title}
        </label>
        {description && <p className="setting-row__description">{description}</p>}
      </div>
      <div className="setting-row__control">{children(id)}</div>
    </div>
  );
}

export function ConfidenceBar({ value, color, label }: { value: number; color: string; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div
      className="confidence"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div className="confidence__fill" style={{ width: `${percent}%`, background: color }} />
    </div>
  );
}
