type CategoryNode = { id: number; name: string; parent_id: number | null };

export function categoryHierarchy<T extends CategoryNode>(categories: T[]) {
  const result: { category: T; depth: number; label: string; ancestors: number[] }[] = [];
  function visit(parentId: number | null, names: string[], ancestors: number[]) {
    for (const category of categories.filter((item) => item.parent_id === parentId)) {
      const path = [...names, category.name];
      result.push({ category, depth: ancestors.length, label: path.join(" / "), ancestors });
      visit(category.id, path, [...ancestors, category.id]);
    }
  }
  visit(null, [], []);
  return result;
}

export function categoryBudgets<T extends CategoryNode & { limit_cents: number | null; spent: number }>(categories: T[]) {
  const budgets = new Map<number, { limit: number | null; spent: number }>();
  for (const { category } of categoryHierarchy(categories).reverse()) {
    const children = categories.filter((item) => item.parent_id === category.id);
    const childBudgets = children.map((child) => budgets.get(child.id)!);
    const limits = childBudgets.map(({ limit }) => limit).filter((limit) => limit !== null);
    budgets.set(category.id, {
      limit: category.limit_cents ?? (limits.length ? limits.reduce((sum, limit) => sum + limit, 0) : null),
      spent: childBudgets.reduce((sum, child) => sum + child.spent, category.spent),
    });
  }
  return budgets;
}
