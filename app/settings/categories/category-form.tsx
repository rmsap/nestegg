import { Button, ButtonLink } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";
import { Switch } from "../../../components/ui/switch";
import { categoryHierarchy } from "../../../lib/categories";
import { categoryIconName, categoryIconNames } from "../../../lib/category-icons";
import { defaultPrimaryColor } from "../../../lib/theme";
import type { CategoryRecord } from "../../../server/categories/categories";
import type { CategoryType } from "../../../server/categories/defaults";
import { newCategory, saveCategorySettings } from "./actions";

const label = (icon: string) => icon[0].toUpperCase() + icon.slice(1);

export function CategoryForm({ list, type, category }: { list: CategoryRecord[]; type: CategoryType; category?: CategoryRecord }) {
  const groups = categoryHierarchy(list.filter((item) => item.type === type))
    .filter((item) => item.category.id !== category?.id && !item.ancestors.includes(category?.id ?? 0));
  return <form className="grid gap-3" action={category ? saveCategorySettings : newCategory}>
    {category ? <input type="hidden" name="category" value={category.id} /> : <input type="hidden" name="type" value={type} />}
    <Field label="Name"><input name="name" maxLength={60} required defaultValue={category?.name} /></Field>
    <Field label="Group">
      <Select name="parent" defaultValue={String(category?.parent_id ?? "none")}
        options={[{ value: "none", label: "No group" }, ...groups.map((item) => ({ value: String(item.category.id), label: item.label }))]} />
    </Field>
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
      <Field label="Icon">
        <Select name="icon" defaultValue={categoryIconName(category?.icon)}
          options={categoryIconNames.map((icon) => ({ value: icon, label: label(icon) }))} />
      </Field>
      <Field label="Color">
        <input type="color" name="color" className="h-[38px] w-14 cursor-pointer p-1 pointer-coarse:h-11" defaultValue={category?.color ?? defaultPrimaryColor} />
      </Field>
    </div>
    {category && <>
      <Switch name="disabled" label="Disabled" defaultChecked={Boolean(category.disabled)} />
      {type === "expense" && <Switch name="exclude" label="Leave out of the budget" defaultChecked={Boolean(category.exclude_from_budget)} />}
    </>}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="primary" size="sm">{category ? "Save category" : "Add category"}</Button>
      <ButtonLink href="/settings/categories" size="sm">Cancel</ButtonLink>
      {category && !category.system_key && <ButtonLink href={`/settings/categories?delete=${category.id}`} size="sm" className="ms-auto text-danger">Delete</ButtonLink>}
    </div>
  </form>;
}
