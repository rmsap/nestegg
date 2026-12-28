"use client";

import { useRouter } from "next/navigation";
import { Select } from "../../components/ui/select";

export function MetricSelect({ value, options }: { value: string; options: { value: string; label: string; href: string }[] }) {
  const router = useRouter();
  return <div className="w-44">
    <Select key={value} name="metric" aria-label="Figure" defaultValue={value} options={options}
      onValueChange={(next) => router.push(options.find((option) => option.value === next)!.href, { scroll: false })} />
  </div>;
}
