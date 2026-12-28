import type { DatabaseSync } from "node:sqlite";

export function saveReview(db: DatabaseSync, userId: number, transactionId: number, { categoryId, memo }: {
  categoryId?: number | null;
  memo?: string | null;
}) {
  // Omitted fields keep their current value. Explicit null clears the field.
  // Choosing or clearing a category makes it the user's, which sync never changes.
  const result = db.prepare(`
    UPDATE transactions
    SET reviewed = 1,
        category_source = CASE WHEN $setCategory AND ($category IS NOT NULL OR category_id IS NOT NULL) THEN 'user' ELSE category_source END,
        category_id = CASE WHEN $setCategory THEN $category ELSE category_id END,
        memo = CASE WHEN $setMemo THEN $memo ELSE memo END
    WHERE id = $id
      AND account_id IN (SELECT id FROM accounts WHERE user_id = $user)
      AND (NOT $setCategory OR $category IS NULL OR EXISTS (
        SELECT 1 FROM categories WHERE id = $category AND user_id = $user AND (disabled = 0 OR id IS transactions.category_id)
      ))
  `).run({
    $id: transactionId,
    $user: userId,
    $setCategory: Number(categoryId !== undefined),
    $category: categoryId ?? null,
    $setMemo: Number(memo !== undefined),
    $memo: memo ?? null,
  });
  return result.changes > 0;
}
