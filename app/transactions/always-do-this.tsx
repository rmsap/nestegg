import { Workflow } from "lucide-react";
import { ButtonLink } from "../../components/ui/button";

/** Opens the rule editor with the change just made filled in. */
export function AlwaysDoThis({ query }: { query: { when: string; category?: string; rename?: string } }) {
  return <div>
    <ButtonLink size="sm" href={`/settings/rules?${new URLSearchParams({ add: "1", ...query })}`}>
      <Workflow size={14} aria-hidden="true" />Always do this
    </ButtonLink>
  </div>;
}
