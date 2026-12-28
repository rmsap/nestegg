"use server";

import { database } from "../../server/db/connection";
import { search } from "../../server/search/search";
import { currentUser } from "../../server/session";

export async function searchRecords(query: string) {
  const user = await currentUser();
  return typeof query === "string" ? search(database(), user.id, query) : [];
}
