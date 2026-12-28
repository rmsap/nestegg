import { PageHeading } from "../../components/page-heading";

const pages = [
  { href: "/settings", label: "Appearance" },
  { href: "/settings/sign-in", label: "Sign-in" },
  { href: "/settings/categories", label: "Categories" },
  { href: "/settings/merchants", label: "Merchants" },
  { href: "/settings/tags", label: "Tags" },
  { href: "/settings/rules", label: "Rules" },
  { href: "/settings/transactions", label: "Transactions" },
  { href: "/settings/data", label: "Data" },
];

export function SettingsHeading({ current, notice }: { current: string; notice?: string | string[] }) {
  return <>
    <PageHeading title="Settings" tabs={pages.map((page) => ({ ...page, current: page.href === current }))} />
    {typeof notice === "string" && <p className="mb-4 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{notice}</p>}
  </>;
}
