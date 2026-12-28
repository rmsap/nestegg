"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Button, ButtonLink } from "../../components/ui/button";

/** A form that stays filled in when the change is refused. */
export function ActionForm({ action, submit, submitLabel, variant = "primary", cancelHref, className = "grid gap-3", children }: {
  action: (form: FormData) => Promise<string | null | void>;
  submit: string;
  /** Tells apart buttons that read the same. */
  submitLabel?: string;
  variant?: "default" | "primary" | "danger";
  cancelHref?: string;
  className?: string;
  children?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();

  return <form className={className} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      setError(null);
      setError(await action(data) ?? null);
    });
  }}>
    {children}
    {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" variant={variant} disabled={saving} aria-label={submitLabel}>{submit}</Button>
      {cancelHref && <ButtonLink href={cancelHref} size="sm" scroll={false}>Cancel</ButtonLink>}
    </div>
  </form>;
}
