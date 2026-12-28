"use client";

import { useRouter } from "next/navigation";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Switch } from "../../components/ui/switch";
import { deleteSavedReport, saveReport } from "./actions";

export function SaveDialog({ view, closeHref, saved, relative, error }: {
  /** The report on screen, as a query string. */
  view: string;
  closeHref: string;
  saved: { id: number; name: string } | null;
  /** The dates move with the calendar. */
  relative: boolean;
  error: string;
}) {
  const router = useRouter();
  return <Modal title={saved ? "Saved report" : "Save report"} closeHref={closeHref}>
    <form action={saveReport} className="grid gap-3">
      <input type="hidden" name="view" value={view} />
      {saved && <input type="hidden" name="id" value={saved.id} />}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <Field label="Name"><input name="name" required maxLength={60} defaultValue={saved?.name ?? ""} /></Field>
      {relative && <Switch name="fixed" label="Keep these exact dates" />}
      <div className="mt-1 flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" onClick={() => router.push(closeHref, { scroll: false })}>Cancel</Button>
        {saved && <>
          <Button type="submit" size="sm" name="intent" value="create">Save as new</Button>
          <Button type="submit" size="sm" name="intent" value="rename">Rename</Button>
        </>}
        <Button type="submit" size="sm" variant="primary" name="intent" value={saved ? "update" : "create"}>{saved ? "Update" : "Save"}</Button>
      </div>
    </form>
    {saved && <form action={deleteSavedReport} className="mt-3 border-t border-line pt-3">
      <input type="hidden" name="view" value={view} />
      <input type="hidden" name="id" value={saved.id} />
      <Button type="submit" size="sm" variant="danger">Delete report</Button>
    </form>}
  </Modal>;
}
