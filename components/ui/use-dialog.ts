import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, type KeyboardEvent } from "react";

const focusable = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const focusables = (panel: HTMLElement | null) =>
  [...panel?.querySelectorAll<HTMLElement>(focusable) ?? []].filter((element) => element.offsetParent !== null);

/** Focus, Tab trapping, Escape and scroll lock for an overlay that closes by going to a URL or calling back. */
export function useDialog(close: string | (() => void), title: string) {
  const router = useRouter();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const leave = () => typeof close === "string" ? router.push(close, { scroll: false }) : close();
  const escape = useEffectEvent(leave);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) escape();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const target = focusables(panelRef.current).find((element) => element !== closeRef.current) ?? closeRef.current ?? panelRef.current;
    target?.focus();
  }, [title]);

  function trap(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const list = focusables(panelRef.current);
    if (list.length === 0) {
      event.preventDefault();
      panelRef.current?.focus();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !list.includes(active as HTMLElement))) {
      event.preventDefault();
      first.focus();
    }
  }

  return { panelRef, closeRef, leave, trap };
}
