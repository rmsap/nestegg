"use client";

import { useState } from "react";
import type { CategoryChoice } from "../../lib/category-choices";
import { CategoryChip } from "./category-chip";
import { AlwaysDoThis } from "./always-do-this";

export function DrawerCategory({ transactionId, merchant, categoryId, choices }: {
  transactionId: number;
  merchant: string;
  categoryId: number | null;
  choices: CategoryChoice[];
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  return <div className="grid gap-1">
    <span className="text-sm text-muted">Category</span>
    <CategoryChip transactionId={transactionId} merchant={merchant} categoryId={categoryId} emptyLabel="Uncategorized" choices={choices}
      onSaved={(selection) => setChosen(selection || null)} />
    {chosen && <AlwaysDoThis query={{ when: merchant, category: chosen }} />}
  </div>;
}
