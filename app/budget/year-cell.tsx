"use client";

import { InlineEdit } from "../../components/ui/inline-edit";
import { saveCategory } from "./actions";
import { whole } from "./whole";

export function YearCell({ category, month, limit, planned, label }: {
  category: number;
  month: string;
  limit: number | null;
  planned: number | null;
  label: string;
}) {
  return <InlineEdit label={label} value={limit === null ? "" : (limit / 100).toFixed(2)}
    type="number" min="0" max="1000000" step="0.01" placeholder="Auto"
    className={`text-right pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${limit === null ? "text-muted" : ""}`}
    inputClassName="w-[7ch]! [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    onSave={(value) => {
      const form = new FormData();
      form.set("month", month);
      form.set("category", String(category));
      form.set("field", "limit");
      form.set("value", value);
      return saveCategory(form);
    }}>
    {planned === null ? "—" : whole(planned)}
  </InlineEdit>;
}
