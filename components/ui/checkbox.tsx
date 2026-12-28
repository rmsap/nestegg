import type { ComponentProps } from "react";

export function Checkbox({ label, labelHidden, className, ...props }: Omit<ComponentProps<"input">, "type"> & {
  label: string;
  /** Keeps the label for screen readers only, as in a table row. */
  labelHidden?: boolean;
}) {
  return <label className={`flex! w-fit cursor-pointer items-center gap-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${labelHidden ? "justify-center" : ""} ${className ?? ""}`}>
    <input {...props} type="checkbox" className="size-4 shrink-0 cursor-pointer p-0! accent-progress disabled:cursor-not-allowed" />
    <span className={labelHidden ? "sr-only" : undefined}>{label}</span>
  </label>;
}
