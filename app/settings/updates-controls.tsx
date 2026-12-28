"use client";

import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { saveUpdateCheck } from "./actions";

export function CheckSwitch({ enabled }: { enabled: boolean }) {
  return <form action={saveUpdateCheck}>
    <Switch key={String(enabled)} name="check" label="Check for updates" defaultChecked={enabled}
      onChange={(event) => event.currentTarget.form?.requestSubmit()} />
  </form>;
}

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const code = useRef<HTMLElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      // Plain http on a local address has no clipboard, so the command is selected instead.
      if (code.current) getSelection()?.selectAllChildren(code.current);
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <code ref={code} className="min-w-0 rounded-lg bg-inset px-2.5 py-1.5 text-sm wrap-anywhere select-all">{command}</code>
    <Button type="button" size="sm" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
  </div>;
}
