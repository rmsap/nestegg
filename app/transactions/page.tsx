import { Activity } from "../../components/activity";
import { PageHeading } from "../../components/page-heading";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Panel } from "../../components/ui/panel";
import { income, transfer, uncategorized } from "../../lib/finance";
import { categoryHierarchy } from "../../lib/categories";
import { categoryChoices } from "../../lib/category-choices";
import { categoryList } from "../../server/categories/categories";
import { reportingMonth } from "../../lib/reporting";
import { transactions, type Transaction } from "../../server/transactions/queries";
import { CategoryOptions } from "./category-options";
import { database } from "../../server/db/connection";
import { goalChoices } from "../../server/goals/goals";
import { currentUser } from "../../server/session";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; category?: string | string[]; month?: string | string[] }>;
}) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q : "";
  const selected = typeof params.category === "string" ? params.category : "";
  const search = query.trim().toLowerCase();
  const month = reportingMonth(params.month);
  const user = await currentUser();
  const db = database();
  const list = categoryList(db, user.id);
  const choices = categoryChoices(list);
  const hierarchy = categoryHierarchy(list);
  const selectedCategory = list.find(({ name }) => name === selected);
  const selectedIds = new Set(hierarchy.filter(({ category, ancestors }) =>
    category.id === selectedCategory?.id || (selectedCategory && ancestors.includes(selectedCategory.id)))
    .map(({ category }) => category.id));
  const matches = (item: Transaction) => {
    if (!selected) return true;
    // Income takes in rows that are income without having a category.
    if (selected === income) return item.kind === "income";
    if (selectedCategory) return selectedIds.has(item.category_id ?? 0);
    return selected === transfer ? item.kind === "transfer" : item.category === selected;
  };
  const filtered = transactions(db, user.id, month).filter((item) =>
    matches(item) && `${item.merchant} ${item.account}`.toLowerCase().includes(search));
  const extra = [uncategorized, income, transfer].filter((name) => !list.some((category) => category.name === name));

  return <>
    <PageHeading title="Transactions" period={{ month, path: "/transactions", filters: { q: query, category: selected } }} />
    <Panel>
      <form className="mt-3 flex flex-wrap items-end gap-2.5 [&>label]:min-w-0 [&>label]:flex-[1_1_140px]" action="/transactions">
        <input type="hidden" name="month" value={month} />
        <Field label="Search"><input name="q" type="search" defaultValue={query} placeholder="Merchant or account" /></Field>
        <Field label="Category">
          <select name="category" defaultValue={selected}>
            <option value="">All categories</option>
            {extra.map((name) => <option key={name}>{name}</option>)}
            <CategoryOptions choices={choices} value={(choice) => choice.name} />
          </select>
        </Field>
        <Button type="submit" variant="primary">Filter</Button>
      </form>
      <div className="mt-4"><Activity list={filtered} categoryChoices={choices} goalChoices={goalChoices(db, user.id)} /></div>
    </Panel>
  </>;
}
