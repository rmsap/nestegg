import { csv } from "../../../lib/csv";
import { today } from "../../../lib/dates";
import { parseReport } from "../../../lib/reports";
import { database } from "../../../server/db/connection";
import { buildReport, tableCells } from "../../../server/reports/build";
import { currentUser } from "../../../server/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await currentUser();
  const state = parseReport(new URL(request.url).searchParams);
  const now = today();
  const { table } = buildReport(database(), user.id, state, now);
  return new Response(csv(tableCells(table)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${state.tab}-${now}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
