"use client";

import { useCallback, useRef, useState, type ComponentProps } from "react";

export function InlineEdit({ label, value, children, onSave, className = "", inputClassName = "", ...inputProps }: {
  label: string;
  value: string;
  children: React.ReactNode;
  onSave: (value: string) => Promise<string | null>;
  className?: string;
  inputClassName?: string;
} & Pick<ComponentProps<"input">, "type" | "min" | "max" | "step" | "maxLength" | "required" | "placeholder">) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const cancelled = useRef(false);
  const focusInput = useCallback((node: HTMLInputElement | null) => {
    input.current = node;
    if (node) { node.focus(); node.select(); }
  }, []);

  function close(focus: boolean) {
    setEditing(false);
    if (focus) requestAnimationFrame(() => trigger.current?.focus());
  }

  async function save(focus: boolean) {
    if (busy.current || cancelled.current || !input.current) return;
    if (!input.current.validity.valid) {
      setError(input.current.validationMessage);
      return;
    }
    const next = input.current.value;
    if (next === value) {
      close(focus);
      return;
    }
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const message = await onSave(next);
      if (message) setError(message);
      else close(focus);
    } catch {
      setError("Could not save. Try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <span className="inline-block max-w-full">
    {editing ? <input {...inputProps} ref={focusInput} defaultValue={value} aria-label={label} aria-invalid={Boolean(error)} disabled={saving}
      className={`field-sizing-content min-w-[2ch] rounded-sm! px-0! py-0! [font:inherit] ${className} ${inputClassName}`} onBlur={() => { void save(false); }}
      onChange={() => setError(null)} onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); void save(true); }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancelled.current = true;
          setError(null);
          close(true);
        }
      }} /> : <button type="button" ref={trigger} aria-label={label}
      className={`max-w-full cursor-pointer rounded-sm text-left hover:bg-accent focus-visible:bg-accent ${className}`}
      onClick={() => { cancelled.current = false; setError(null); setEditing(true); }}>
      {children}
    </button>}
    {saving && <small className="block text-sm font-normal text-muted" role="status">Saving…</small>}
    {error && <small className="block text-sm font-normal text-danger" role="alert">{error}</small>}
  </span>;
}
