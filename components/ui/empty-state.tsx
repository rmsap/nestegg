import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({ title, icon: Icon, action, children }: {
  title: string;
  icon?: LucideIcon;
  /** How to get out of the empty state. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  return <div className="grid justify-items-center gap-2 px-4 py-8 text-center">
    {Icon && <Icon size={24} className="text-muted" aria-hidden="true" />}
    <p className="font-medium">{title}</p>
    {children && <div className="max-w-[40ch] text-sm text-muted">{children}</div>}
    {action && <div className="mt-1">{action}</div>}
  </div>;
}
