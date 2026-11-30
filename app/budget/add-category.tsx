import { Button, ButtonLink } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { categoryHierarchy } from "../../lib/categories";
import { defaultPrimaryColor } from "../../lib/theme";
import type { Category } from "../../server/budget/queries";
import { addCategory } from "./actions";

export function AddCategory({ list, month, notice }: { list: Category[]; month: string; notice?: string }) {
  const url = "/budget?month=" + month;
  const hierarchy = categoryHierarchy(list);
  return (
    <Modal title="Add category" closeHref={url}>
      <form className="grid gap-3" action={addCategory}>
        {notice && <p className="text-sm text-danger" role="status">{notice}</p>}
        <input type="hidden" name="month" value={month} />
        <Field label="Category name"><input name="name" maxLength={60} required /></Field>
        <Field label="Parent category (optional)">
          <select name="parent" defaultValue="">
            <option value="">No parent</option>
            {hierarchy.map(({ category, label }) => <option key={category.id} value={category.id}>{label}</option>)}
          </select>
        </Field>
        <Field label="Monthly limit (optional)">
          <input name="limit" type="number" min="0" max="1000000" step="0.01" placeholder="From children" />
        </Field>
        <Field label="Color">
          <input type="color" name="color" className="h-10 w-16 cursor-pointer" defaultValue={defaultPrimaryColor} />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" variant="primary">Add category</Button>
          <ButtonLink href={url}>Cancel</ButtonLink>
        </div>
      </form>
    </Modal>
  );
}
