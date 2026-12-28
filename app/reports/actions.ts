"use server";

import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { readId } from "../../lib/forms";
import { parseReport, serializeReport } from "../../lib/reports";
import { database } from "../../server/db/connection";
import { createReport, deleteReport, ReportError, reportParams, updateReport } from "../../server/reports/saved";
import { currentUser } from "../../server/session";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

function back(view: string, extra: Record<string, string>) {
  const search = serializeReport(parseReport(view));
  for (const [name, value] of Object.entries(extra)) if (value) search.set(name, value);
  redirect(`/reports?${search}`);
}

export async function saveReport(form: FormData) {
  const user = await currentUser();
  const db = database();
  const view = text(form, "view"), name = text(form, "name");
  let id = readId(form.get("id"));
  const intent = text(form, "intent");
  let notice = "Report saved";
  try {
    // Renaming leaves the stored view as it was.
    const params = intent === "rename" ? null : reportParams(view, today(), form.get("fixed") === "on");
    if (id && intent !== "create") updateReport(db, user.id, id, name, params);
    else id = createReport(db, user.id, name, params ?? reportParams(view, today(), false));
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    back(view, { save: "1", saved: id ? String(id) : "", error: error.message });
  }
  if (intent === "rename") notice = "Report renamed";
  back(view, { saved: String(id), notice });
}

export async function deleteSavedReport(form: FormData) {
  const user = await currentUser();
  let notice = "Report deleted";
  try {
    deleteReport(database(), user.id, readId(form.get("id")));
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    notice = error.message;
  }
  back(text(form, "view"), { notice });
}
