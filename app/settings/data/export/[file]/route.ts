import { today } from "../../../../../lib/dates";
import { parseFilter } from "../../../../../lib/transaction-filters";
import { archive, balancesCsv, stream, transactionsCsv } from "../../../../../server/data/export";
import { database } from "../../../../../server/db/connection";
import { currentUser } from "../../../../../server/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const user = await currentUser();
  const { file } = await params;
  const db = database(), now = today();
  const chunks = file === "transactions" ? transactionsCsv(db, user.id, parseFilter(new URL(request.url).searchParams), now)
    : file === "balances" ? balancesCsv(db, user.id)
    : file === "archive" ? archive(db, user.id)
    : null;
  if (!chunks) return new Response("Not found", { status: 404 });
  const json = file === "archive";
  return new Response(stream(chunks), {
    headers: {
      "Content-Type": json ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="nestegg-${file}-${now}.${json ? "json" : "csv"}"`,
      "Cache-Control": "no-store",
    },
  });
}
