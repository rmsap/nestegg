import { Plus, Search, Workflow } from "lucide-react";
import { Button, ButtonLink } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { Panel } from "../../../components/ui/panel";
import { categoryChoices } from "../../../lib/category-choices";
import { readId } from "../../../lib/forms";
import { emptyDraft, prefilledDraft, toDraft } from "../../../lib/rule-draft";
import { describeRule, normalizeText } from "../../../lib/rules";
import { categoryList } from "../../../server/categories/categories";
import { database } from "../../../server/db/connection";
import { ruleContext, ruleList } from "../../../server/rules/rules";
import { currentUser } from "../../../server/session";
import { tagList } from "../../../server/tags/tags";
import { accountChoices } from "../../../server/transactions/choices";
import { SettingsHeading } from "../settings-heading";
import { RuleEditor } from "./rule-editor";
import { RuleList, type RuleItem } from "./rule-list";

export const dynamic = "force-dynamic";

export default async function RulesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const query = one("q").slice(0, 100);
  const user = await currentUser();
  const db = database();
  const context = ruleContext(db, user.id);
  const stored = ruleList(db, user.id, context);
  const href = (extra: Record<string, string> = {}) => {
    const search = new URLSearchParams({ ...(query ? { q: query } : {}), ...extra });
    return search.size ? `/settings/rules?${search}` : "/settings/rules";
  };

  const items: RuleItem[] = stored.map((item) => ({
    id: item.id, enabled: Boolean(item.enabled), problem: item.problem,
    ...item.rule ? describeRule(item.rule, context.names) : { when: [], then: [] },
    editHref: href({ rule: String(item.id) }),
  }));
  const wanted = normalizeText(query);
  const shown = wanted ? items.filter((item) => normalizeText([...item.when, ...item.then].flat().join(" ")).includes(wanted)) : items;

  const editing = stored.find((item) => item.id === readId(one("rule")));
  const adding = !editing && one("add") === "1";
  const choices = {
    categories: categoryChoices(categoryList(db, user.id)).filter((choice) => !choice.disabled)
      .map((choice) => ({ value: String(choice.id), label: choice.label })),
    accounts: accountChoices(db, user.id).map((account) => ({ value: String(account.id), label: account.name })),
    tags: tagList(db, user.id).map(({ id, name }) => ({ id, name })),
  };
  const category = choices.categories.find((choice) => choice.value === one("category"))?.value;
  const initial = editing ? editing.rule ? toDraft(editing.rule) : emptyDraft()
    : prefilledDraft({ when: one("when") || undefined, category, rename: one("rename") || undefined });
  const add = <ButtonLink href={href({ add: "1" })} size="sm" variant="primary" scroll={false}><Plus size={14} aria-hidden="true" />New rule</ButtonLink>;

  return <>
    <SettingsHeading current="/settings/rules" notice={editing || adding ? undefined : params.notice} />
    <Panel heading={`${items.length} rule${items.length === 1 ? "" : "s"}`} headingAside={items.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <form action="/settings/rules" role="search" className="flex items-center gap-2">
        <input type="search" name="q" aria-label="Search rules" placeholder="Search" defaultValue={query} className="w-44 compact:w-32" />
        <Button type="submit" size="sm" aria-label="Run search"><Search size={15} aria-hidden="true" /></Button>
      </form>
      {add}
    </div>}>
      {items.length === 0 ? <EmptyState icon={Workflow} title="No rules yet" action={add}>Tidy new transactions as they arrive</EmptyState>
        : shown.length === 0 ? <EmptyState icon={Search} title="No rules match" action={<ButtonLink href="/settings/rules" size="sm">Clear search</ButtonLink>} />
          : <>
            {!wanted && items.length > 1 && <p className="mb-2 text-sm text-muted">Applied top to bottom. A later rule wins</p>}
            <RuleList items={shown} sortable={!wanted && items.length > 1} />
          </>}
    </Panel>
    {(editing || adding) && <RuleEditor key={editing?.id ?? "new"} id={editing?.id ?? null} initial={initial} choices={choices} closeHref={href()} />}
  </>;
}
