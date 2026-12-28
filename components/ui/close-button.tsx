import { X } from "lucide-react";
import type { ComponentProps } from "react";

export function CloseButton(props: ComponentProps<"button">) {
  return <button {...props} type="button" aria-label="Close"
    className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent p-2 text-muted hover:bg-accent pointer-coarse:min-h-11 pointer-coarse:min-w-11">
    <X size={16} aria-hidden="true" />
  </button>;
}
