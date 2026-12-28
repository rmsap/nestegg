"use client";

import { InlineEdit } from "../../components/ui/inline-edit";
import { money } from "../../lib/finance";
import { saveFlex } from "./actions";
import { whole as wholeDollars } from "./whole";

export function FlexAmount({ month, amount, planned, label = "Flexible amount", compact }: {
  month: string;
  amount: number | null;
  planned: number;
  label?: string;
  /** Show whole dollars, as in the year grid. */
  compact?: boolean;
}) {
  return <InlineEdit label={label} value={amount === null ? "" : (amount / 100).toFixed(2)}
    type="number" min="0" max="1000000" step="0.01" placeholder="Auto" className="text-right compact:text-left pointer-coarse:min-h-11"
    inputClassName="min-w-[8ch]! [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    onSave={(value) => {
      const form = new FormData();
      form.set("month", month);
      form.set("value", value);
      return saveFlex(form);
    }}>
    {compact ? wholeDollars(planned) : money(planned)}
  </InlineEdit>;
}
