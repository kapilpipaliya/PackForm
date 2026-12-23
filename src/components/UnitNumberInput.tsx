import React, { useEffect, useState } from 'react';

interface UnitNumberInputProps {
  label: string;
  /** Canonical stored value (always cm or g) */
  value: number;
  /** Convert canonical value -> display value */
  toDisplay: (canonical: number) => number;
  /** Convert display value -> canonical value */
  fromDisplay: (display: number) => number;
  /** Canonical min/max bounds */
  min: number;
  max: number;
  step?: number;
  placeholder?: string;
  allowEmpty?: boolean;
  onChange: (nextCanonical: number | undefined) => void;
  compact?: boolean;
}

/**
 * Controlled numeric input that displays/accepts values in the active unit system
 * while preserving exact canonical stored values (cm / g) and avoiding cursor jumps
 * while typing decimals in imperial mode.
 */
export const UnitNumberInput: React.FC<UnitNumberInputProps> = ({
  label,
  value,
  toDisplay,
  fromDisplay,
  min,
  max,
  step = 0.5,
  placeholder,
  allowEmpty = false,
  onChange,
  compact = false,
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() =>
    allowEmpty && !Number.isFinite(value) ? '' : String(toDisplay(value))
  );

  useEffect(() => {
    if (!focused) {
      setDraft(allowEmpty && !Number.isFinite(value) ? '' : String(toDisplay(value)));
    }
  }, [value, toDisplay, focused, allowEmpty]);

  return (
    <label className="block">
      <span className="text-[10px] text-slate-500 block leading-tight mb-0.5">{label}</span>
      <input
        type="number"
        value={focused ? draft : allowEmpty && !Number.isFinite(value) ? '' : toDisplay(value)}
        placeholder={placeholder}
        min={toDisplay(min)}
        max={toDisplay(max)}
        step={step}
        onFocus={() => {
          setFocused(true);
          setDraft(allowEmpty && !Number.isFinite(value) ? '' : String(toDisplay(value)));
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          if (allowEmpty && raw.trim() === '') {
            onChange(undefined);
            return;
          }
          const parsed = parseFloat(raw);
          if (Number.isFinite(parsed)) {
            const canonical = fromDisplay(parsed);
            onChange(Math.max(min, Math.min(max, canonical)));
          }
        }}
        className={`w-full rounded-md border border-slate-200 bg-white ${
          compact ? 'px-1.5' : 'px-2'
        } py-1 font-mono tabular-nums text-xs text-slate-900 placeholder:text-slate-300 focus:outline-none focus:border-[#EA580C]`}
      />
    </label>
  );
};
