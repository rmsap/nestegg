"use server";

import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { monthLabel, parseMonth } from "../../lib/reporting";
import { database } from "../../server/db/connection";
import { finishReview } from "../../server/review/review";
import { currentUser } from "../../server/session";

export async function dismissReview(form: FormData) {
  const user = await currentUser();
  finishReview(database(), user.id, form.get("month"), today());
  redirect("/");
}

export async function completeReview(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  finishReview(database(), user.id, month, today());
  redirect(month ? "/?" + new URLSearchParams({ notice: `${monthLabel(month)} review finished` }) : "/");
}
