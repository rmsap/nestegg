import { Search, Store } from "lucide-react";
import Link from "next/link";
import { Amount } from "../../../components/ui/amount";
import { Button, ButtonLink } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { Field } from "../../../components/ui/field";
import { Modal } from "../../../components/ui/modal";
import { Panel } from "../../../components/ui/panel";
import { Select } from "../../../components/ui/select";
import { Switch } from "../../../components/ui/switch";
import { categoryHierarchy } from "../../../lib/categories";
import { signedMoney } from "../../../lib/finance";
import { readId } from "../../../lib/forms";
import { categoryList } from "../../../server/categories/categories";
import { database } from "../../../server/db/connection";
import { findMerchant, merchantList, merchantUsage } from "../../../server/merchants/merchants";
import { currentUser } from "../../../server/session";
import { SettingsHeading } from "../settings-heading";
import { mergeMerchant, saveMerchant } from "./actions";

const count = (total: number, word: string) => `${total} ${word}${total === 1 ? "" : "s"}`;

export default async function MerchantsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; merchant?: string | string[]; into?: string | string[]; notice?: string | string[] }>;
}) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.slice(0, 80) : "";
  const user = await currentUser();
  const db = database();
  const list = merchantList(db, user.id, query);
  const categories = categoryList(db, user.id);
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const read = (value: string | string[] | undefined) => findMerchant(db, user.id, readId(typeof value === "string" ? value : null));
  const merchant = read(params.merchant);
  const target = merchant && read(params.into);
  const merging = merchant && target && target.id !== merchant.id ? target : undefined;
  const usage = merchant && merchantUsage(db, user.id, merchant.id);
  const href = (extra: Record<string, string> = {}) => {
    const search = new URLSearchParams({ ...(query ? { q: query } : {}), ...extra });
    return search.size ? `/settings/merchants?${search}` : "/settings/merchants";
  };
  const notice = typeof params.notice === "string" ? <p className="text-sm" role="status">{params.notice}</p> : null;

  return <>
    <SettingsHeading current="/settings/merchants" notice={merchant ? undefined : params.notice} />
    <Panel heading={count(list.length, "merchant")} headingAside={
      <form action="/settings/merchants" className="flex items-center gap-2">
        <input type="search" name="q" aria-label="Search merchants" placeholder="Search" defaultValue={query} className="w-44 compact:w-36" />
        <Button type="submit" size="sm" aria-label="Search"><Search size={15} aria-hidden="true" /></Button>
      </form>
    }>
      {list.length === 0 && <EmptyState icon={Store} title={query ? "No merchants match" : "No merchants yet"}
        action={query ? <ButtonLink href="/settings/merchants" size="sm">Clear search</ButtonLink>
          : <ButtonLink href="/connections" size="sm">Go to Connections</ButtonLink>} />}
      <ul>
        {list.map((item) => <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(7rem,auto)] items-center gap-3 border-t border-line compact:grid-cols-[minmax(0,1fr)_auto] compact:gap-y-0">
          <Link href={href({ merchant: String(item.id) })} scroll={false}
            className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)] items-center gap-3 rounded-md py-2 text-ink! hover:bg-accent pointer-coarse:min-h-11 compact:row-span-2 compact:grid-cols-1 compact:gap-y-0">
            <span id={`merchant-${item.id}`} className="min-w-0 font-medium wrap-anywhere">{item.name}</span>
            <span className="min-w-0 text-sm text-muted wrap-anywhere">{names.get(item.default_category_id ?? 0)}</span>
          </Link>
          <Link href={`/transactions?merchant=${item.id}`} aria-describedby={`merchant-${item.id}`}
            className="text-right text-sm tabular-nums pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:justify-end">
            {count(item.count, "transaction")}
          </Link>
          <Link href={`/transactions?merchant=${item.id}`} aria-label={`Total ${signedMoney(item.total_cents)}`} aria-describedby={`merchant-${item.id}`}
            className="text-right text-ink!">
            <Amount cents={item.total_cents} />
          </Link>
        </li>)}
      </ul>
    </Panel>
    {merchant && usage && !merging && <Modal title={merchant.name} closeHref={href()}>
      <div className="grid gap-4">
        {notice}
        <form key={merchant.id} action={saveMerchant} className="grid gap-3">
          <input type="hidden" name="merchant" value={merchant.id} />
          <input type="hidden" name="q" value={query} />
          <Field label="Name"><input name="name" defaultValue={merchant.name} maxLength={80} required /></Field>
          <Field label="Default category">
            <Select name="category" defaultValue={String(merchant.default_category_id ?? "none")} options={[
              { value: "none", label: "None" },
              ...categoryHierarchy(categories).filter(({ category }) => !category.disabled || category.id === merchant.default_category_id)
                .map(({ category, label }) => ({ value: String(category.id), label })),
            ]} />
          </Field>
          <Switch name="apply" label={`Also apply to ${count(usage.open, "existing transaction")}`} />
          <p className="text-sm text-muted">Categories you chose yourself stay as they are</p>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm">Save merchant</Button>
            <ButtonLink href={href()} size="sm">Cancel</ButtonLink>
          </div>
        </form>
        <form action="/settings/merchants" className="grid gap-2 border-t border-line pt-3">
          <input type="hidden" name="merchant" value={merchant.id} />
          {query && <input type="hidden" name="q" value={query} />}
          <Field label="Merge into">
            <Select key={merchant.id} name="into" placeholder="Choose a merchant" required
              options={merchantList(db, user.id).filter((item) => item.id !== merchant.id).sort((a, b) => a.name.localeCompare(b.name))
                .map(({ id, name }) => ({ value: String(id), label: name }))} />
          </Field>
          <div><Button type="submit" size="sm">Review merge</Button></div>
        </form>
      </div>
    </Modal>}
    {merchant && usage && merging && <Modal title="Merge merchants" closeHref={href({ merchant: String(merchant.id) })}>
      <form action={mergeMerchant} className="grid gap-3">
        <input type="hidden" name="merchant" value={merchant.id} />
        <input type="hidden" name="into" value={merging.id} />
        <input type="hidden" name="q" value={query} />
        <p><strong>{merchant.name}</strong> becomes part of <strong>{merging.name}</strong></p>
        <ul className="list-disc ps-5 text-sm">
          <li>{count(usage.transactions, "transaction")} will show {merging.name}</li>
          <li>New transactions that matched {merchant.name} will match {merging.name}</li>
          <li>{merchant.name} is removed, along with its default category</li>
          <li>Categories on existing transactions stay as they are</li>
        </ul>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" size="sm">Merge merchants</Button>
          <ButtonLink href={href({ merchant: String(merchant.id) })} size="sm">Cancel</ButtonLink>
        </div>
      </form>
    </Modal>}
  </>;
}
