import { Pencil, Tags } from "lucide-react";
import Link from "next/link";
import { Button, ButtonLink } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { Field } from "../../../components/ui/field";
import { Modal } from "../../../components/ui/modal";
import { Panel } from "../../../components/ui/panel";
import { readId } from "../../../lib/forms";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { tagList } from "../../../server/tags/tags";
import { SettingsHeading } from "../settings-heading";
import { removeTag, saveTag } from "./actions";

export default async function TagsPage({ searchParams }: {
  searchParams: Promise<{ tag?: string | string[]; add?: string | string[]; notice?: string | string[] }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  const list = tagList(database(), user.id);
  const tag = list.find((item) => item.id === readId(typeof params.tag === "string" ? params.tag : null));
  const open = tag || params.add === "1";
  const notice = typeof params.notice === "string" ? params.notice : undefined;

  return <>
    <SettingsHeading current="/settings/tags" notice={open ? undefined : notice} />
    <Panel heading="Tags" headingAside={<ButtonLink href="/settings/tags?add=1" size="sm" scroll={false}>Add tag</ButtonLink>}>
      {list.length === 0 && <EmptyState icon={Tags} title="No tags yet" />}
      <ul>
        {list.map((item) => <li key={item.id} className="flex items-center gap-3 border-t border-line py-1.5">
          <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: item.color }} />
          <span id={`tag-${item.id}`} className="min-w-0 flex-1 font-medium wrap-anywhere">{item.name}</span>
          <Link href={`/transactions?tag=${item.id}`} aria-describedby={`tag-${item.id}`} className="text-sm tabular-nums">
            {item.count} transaction{item.count === 1 ? "" : "s"}
          </Link>
          <ButtonLink href={`/settings/tags?tag=${item.id}`} size="sm" scroll={false} aria-label={`Edit ${item.name}`}>
            <Pencil size={14} aria-hidden="true" />
          </ButtonLink>
        </li>)}
      </ul>
    </Panel>
    {open && <Modal title={tag ? "Edit tag" : "Add tag"} closeHref="/settings/tags">
      <div className="grid gap-3">
        {notice && <p className="text-sm text-danger" role="alert">{notice}</p>}
        <form key={tag?.id ?? "new"} action={saveTag} className="grid gap-3">
          {tag && <input type="hidden" name="tag" value={tag.id} />}
          <Field label="Name"><input name="name" defaultValue={tag?.name} maxLength={40} required /></Field>
          <Field label="Color"><input name="color" type="color" defaultValue={tag?.color ?? "#3b6fb6"} className="h-10 w-20 p-1!" /></Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm">{tag ? "Save tag" : "Add tag"}</Button>
            <ButtonLink href="/settings/tags" size="sm">Cancel</ButtonLink>
          </div>
        </form>
        {tag && <form action={removeTag} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <input type="hidden" name="tag" value={tag.id} />
          <span className="text-sm text-muted">Deleting removes it from {tag.count} transaction{tag.count === 1 ? "" : "s"}</span>
          <Button type="submit" size="sm">Delete tag</Button>
        </form>}
      </div>
    </Modal>}
  </>;
}
