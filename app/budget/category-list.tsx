import { Plus } from "lucide-react";
import { ButtonLink } from "../../components/ui/button";
import { Panel } from "../../components/ui/panel";
import { categoryBudgets, categoryHierarchy } from "../../lib/categories";
import type { Category } from "../../server/budget/queries";
import { CategoryRow } from "./category-row";

export function CategoryList({ list, month }: { list: Category[]; month: string }) {
  const hierarchy = categoryHierarchy(list);
  const budgets = categoryBudgets(list);
  return <Panel heading="Your categories" headingAside={
    <ButtonLink href={"/budget?month=" + month + "&add=1"} scroll={false}
      aria-label="Add category" title="Add category" className="justify-center">
      <Plus size={20} aria-hidden="true" />
    </ButtonLink>
  }>
    {list.length === 0 && <p className="text-sm text-muted">Add a category to start your budget.</p>}
    {hierarchy.map(({ category, depth }) => <CategoryRow key={category.id} category={category} month={month}
      depth={depth} budget={budgets.get(category.id)!}
      parentChoices={hierarchy.filter((item) => item.category.id !== category.id && !item.ancestors.includes(category.id))
        .map((item) => ({ id: item.category.id, name: item.label }))}
      replacements={list.filter((item) => item.id !== category.id && !item.disabled).map(({ id, name }) => ({ id, name }))}
      hasChildren={hierarchy.some((item) => item.ancestors.includes(category.id))} />)}
  </Panel>;
}
