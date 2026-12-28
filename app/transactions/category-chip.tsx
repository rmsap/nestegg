"use client";

import { useOptimistic, useState, useTransition } from "react";
import { CategoryIcon } from "../../components/ui/category-icon";
import { ChipPicker } from "../../components/ui/chip-picker";
import { uncategorized } from "../../lib/finance";
import { saveTransactionReview } from "./actions";
import type { CategoryChoice } from "../../lib/category-choices";

export function CategoryChip({ transactionId, merchant, categoryId, emptyLabel, emptyIcon = "tag", choices, onSaved }: {
  transactionId: number;
  merchant: string;
  categoryId: number | null;
  /** What an uncategorized row reads as. */
  emptyLabel: string;
  emptyIcon?: string;
  choices: CategoryChoice[];
  onSaved?: (selection: string) => void;
}) {
  const [value, setOptimisticValue] = useOptimistic(String(categoryId ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const options = [{ value: "", name: uncategorized },
    ...choices.filter((choice) => !choice.disabled || choice.id === categoryId)
      .map(({ id, name, group }) => ({ value: String(id), name, group }))];
  const selected = choices.find((choice) => String(choice.id) === value);
  const label = selected?.name ?? (categoryId === null ? emptyLabel : uncategorized);

  function save(selection: string) {
    const data = new FormData();
    data.set("transaction", String(transactionId));
    data.set("category", selection);
    startTransition(async () => {
      setError(null);
      setOptimisticValue(selection);
      try {
        const message = await saveTransactionReview(data);
        setError(message);
        if (!message) onSaved?.(selection);
      } catch {
        setError("Could not save the category. Try again.");
      }
    });
  }

  return <div>
    <ChipPicker label={label} icon={<CategoryIcon icon={selected?.icon ?? emptyIcon} color={selected?.color} size="sm" />} accessibleLabel={`Category for ${merchant}, currently ${label}`}
      optionsLabel="Categories" searchLabel="Find a category" value={value} options={options} disabled={pending} onSelect={save} />
    {pending && <small className="block" role="status">Saving…</small>}
    {error && <small className="block text-danger" role="alert">{error}</small>}
  </div>;
}
