"use client";

import { useEffect, useId, useRef, useState } from "react";

export const BAR_MIN = 0.8;
export const BAR_MAX = 0.99;
export const BAR_STEP = 0.01;
export const COMMIT_DELAY_MS = 300;

const label = (v: number) => `${Math.round(v * 100)}%`;

/**
 * The quality bar as a native range input (keyboard and screen-reader friendly).
 * `onChange` fires on every move; `onCommit` fires once the value has rested for
 * 300 ms, so dragging does not recompute the report on every pixel.
 */
export function QualityBarSlider({
  value,
  onChange,
  onCommit,
  marks = [],
  disabled = false,
}: {
  value: number;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
  /** Bars to mark on the track, e.g. the sensitivity table's. */
  marks?: readonly number[];
  disabled?: boolean;
}) {
  const id = useId();
  const [local, setLocal] = useState(value);
  const [fromParent, setFromParent] = useState(value);
  const committed = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // A new value from the parent (e.g. after the URL changed) replaces the local one.
  if (value !== fromParent) {
    setFromParent(value);
    setLocal(value);
  }
  useEffect(() => {
    committed.current = value;
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          Quality bar
        </label>
        <output htmlFor={id} className="text-sm font-semibold tabular-nums">
          {label(local)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={BAR_MIN}
        max={BAR_MAX}
        step={BAR_STEP}
        value={local}
        disabled={disabled}
        list={marks.length > 0 ? `${id}-marks` : undefined}
        aria-valuetext={`${label(local)} of cases must be as good as the current model`}
        className="w-full accent-primary"
        onChange={(e) => {
          const v = Math.round(Number(e.target.value) * 100) / 100;
          setLocal(v);
          onChange?.(v);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            if (v !== committed.current) {
              committed.current = v;
              onCommit?.(v);
            }
          }, COMMIT_DELAY_MS);
        }}
      />
      {marks.length > 0 ? (
        <datalist id={`${id}-marks`}>
          {marks.map((m) => (
            <option key={m} value={m} label={label(m)} />
          ))}
        </datalist>
      ) : null}
      <p className="text-xs text-muted-foreground">
        A cheaper model must be at least as good as the current one on this share of cases.
      </p>
    </div>
  );
}
