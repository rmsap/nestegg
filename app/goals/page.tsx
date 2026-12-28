import { Plus } from "lucide-react";
import { PageHeading } from "../../components/page-heading";
import { ButtonLink } from "../../components/ui/button";
import { today } from "../../lib/dates";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { PayDown } from "./pay-down";
import { RecurringTab } from "./recurring-tab";
import { SaveUp } from "./save-up";

export const dynamic = "force-dynamic";

type Value = string | string[] | undefined;

export default async function GoalsPage({ searchParams }: {
  searchParams: Promise<Record<"tab" | "add" | "edit" | "goal" | "buffer" | "notice" | "strategy" | "extra" | "once", Value>>;
}) {
  const params = await searchParams;
  const one = (value: Value) => typeof value === "string" ? value : undefined;
  const tab = params.tab === "recurring" || params.tab === "paydown" ? params.tab : "save";
  const user = await currentUser();
  const shared = { db: database(), userId: user.id, today: today(), notice: one(params.notice) };
  const label = tab === "recurring" ? "New recurring goal" : "New goal";

  return <>
    <PageHeading title="Goals" tabs={[
      { href: "/goals", label: "Save up", current: tab === "save" },
      { href: "/goals?tab=recurring", label: "Recurring", current: tab === "recurring" },
      { href: "/goals?tab=paydown", label: "Pay down", current: tab === "paydown" },
    ]} action={tab !== "paydown" &&
      <ButtonLink href={tab === "recurring" ? "/goals?tab=recurring&add=1" : "/goals?add=1"} variant="primary" size="sm"
        className="size-9 justify-center pointer-coarse:size-11" aria-label={label} title={label}>
        <Plus size={20} aria-hidden="true" />
      </ButtonLink>
    } />
    {tab === "save" && <SaveUp {...shared} add={one(params.add)} edit={one(params.edit)} goal={one(params.goal)} buffer={one(params.buffer)} />}
    {tab === "recurring" && <RecurringTab {...shared} add={one(params.add)} />}
    {tab === "paydown" && <PayDown {...shared} strategy={one(params.strategy)} extra={one(params.extra)} once={one(params.once)} />}
  </>;
}
