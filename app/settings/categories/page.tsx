import { ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import { Button, ButtonLink } from "../../../components/ui/button";
import { CategoryIcon } from "../../../components/ui/category-icon";
import { Chip } from "../../../components/ui/chip";
import { Field } from "../../../components/ui/field";
import { Modal } from "../../../components/ui/modal";
import { Panel } from "../../../components/ui/panel";
import { Select } from "../../../components/ui/select";
import { categoryHierarchy } from "../../../lib/categories";
import { readId } from "../../../lib/forms";
import { categoryList, type CategoryRecord } from "../../../server/categories/categories";
import { missingDefaults, type CategoryType } from "../../../server/categories/defaults";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { SettingsHeading } from "../settings-heading";
import { addDefaults, deleteCategorySettings, reorderCategory } from "./actions";
import { CategoryForm } from "./category-form";

const sections: { type: CategoryType; title: string }[] = [
  { type: "income", title: "Income" }, { type: "expense", title: "Expenses" }, { type: "transfer", title: "Transfers" },
];

const iconButton = "grid size-8 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent pointer-coarse:size-11";

function Move({ category, direction, disabled }: { category: CategoryRecord; direction: "up" | "down"; disabled: boolean }) {
  const Icon = direction === "up" ? ArrowUp : ArrowDown;
  return <form action={reorderCategory}>
    <input type="hidden" name="category" value={category.id} />
    <input type="hidden" name="direction" value={direction} />
    <button type="submit" className={iconButton} disabled={disabled} aria-label={`Move ${category.name} ${direction}`}>
      <Icon size={15} aria-hidden="true" />
    </button>
  </form>;
}

export default async function CategoriesPage({ searchParams }: {
  searchParams: Promise<{ add?: string | string[]; edit?: string | string[]; delete?: string | string[]; notice?: string | string[] }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  const db = database();
  const list = categoryList(db, user.id);
  const find = (value: string | string[] | undefined) => list.find((category) => category.id === readId(typeof value === "string" ? value : null));
  const editing = find(params.edit), deleting = find(params.delete);
  const adding = sections.find((section) => section.type === params.add)?.type;
  const replacements = list.filter((category) => category.id !== deleting?.id && category.type === deleting?.type && !category.disabled);
  const dialogOpen = Boolean(editing || deleting || adding);
  const notice = typeof params.notice === "string" ? <p className="text-sm" role="status">{params.notice}</p> : null;

  return <>
    <SettingsHeading current="/settings/categories" notice={dialogOpen ? undefined : params.notice} />
    {missingDefaults(db, user.id).length > 0 && <Panel className="mb-4">
      <form action={addDefaults} className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted">Some default categories are not in your list</span>
        <Button type="submit" size="sm">Add default categories</Button>
      </form>
    </Panel>}
    <div className="grid gap-4">
      {sections.map(({ type, title }) => {
        const hierarchy = categoryHierarchy(list.filter((category) => category.type === type));
        return <Panel key={type} heading={title} aria-label={title} headingAside={
          <ButtonLink href={`/settings/categories?add=${type}`} size="sm" scroll={false} aria-label={`Add ${type} category`}>
            <Plus size={15} aria-hidden="true" />Add category
          </ButtonLink>
        }>
          {hierarchy.length === 0 && <p className="text-sm text-muted">No {type} categories yet</p>}
          <ul>
            {hierarchy.map(({ category, depth }) => {
              const siblings = list.filter((item) => item.type === type && item.parent_id === category.parent_id);
              const group = depth === 0;
              return <li key={category.id} className={`flex items-center gap-2 border-line py-1 ${group ? "border-t" : ""}`} style={{ paddingInlineStart: depth * 24 }}>
                <CategoryIcon icon={category.icon} color={category.color} size={group ? "md" : "sm"} />
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
                  <span className={`wrap-anywhere ${group ? "font-semibold" : ""} ${category.disabled ? "text-muted" : ""}`}>{category.name}</span>
                  {Boolean(category.disabled) && <Chip>Disabled</Chip>}
                  {Boolean(category.exclude_from_budget) && <Chip>Not budgeted</Chip>}
                </div>
                <Move category={category} direction="up" disabled={siblings[0]?.id === category.id} />
                <Move category={category} direction="down" disabled={siblings.at(-1)?.id === category.id} />
                <ButtonLink href={`/settings/categories?edit=${category.id}`} scroll={false} size="sm" aria-label={`Edit ${category.name}`}
                  className="size-8 justify-center px-0! pointer-coarse:size-11">
                  <Pencil size={14} aria-hidden="true" />
                </ButtonLink>
              </li>;
            })}
          </ul>
        </Panel>;
      })}
    </div>
    {adding && <Modal title="Add category" closeHref="/settings/categories">
      <div className="grid gap-3">{notice}<CategoryForm key={adding} list={list} type={adding} /></div>
    </Modal>}
    {editing && <Modal title="Edit category" closeHref="/settings/categories">
      <div className="grid gap-3">{notice}<CategoryForm key={editing.id} list={list} type={editing.type} category={editing} /></div>
    </Modal>}
    {deleting && <Modal title={`Delete ${deleting.name}`} closeHref="/settings/categories">
      {deleting.system_key ? <p>Default categories can be disabled, not deleted</p>
        : <form action={deleteCategorySettings} className="grid gap-3">
          {notice}
          <input type="hidden" name="category" value={deleting.id} />
          <p className="text-sm">Its budgets for all months are removed. Categories inside it move to the top level.</p>
          {deleting.activity > 0 && <Field label="Move its transactions and merchants to">
            <Select key={deleting.id} name="replacement" placeholder="Choose a category" required
              options={replacements.map(({ id, name }) => ({ value: String(id), label: name }))} />
          </Field>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" size="sm">Delete category</Button>
            <ButtonLink href="/settings/categories" size="sm">Cancel</ButtonLink>
          </div>
        </form>}
    </Modal>}
  </>;
}
