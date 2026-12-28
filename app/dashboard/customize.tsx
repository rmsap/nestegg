"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical } from "lucide-react";
import { useState, type DragEvent } from "react";
import { Button } from "../../components/ui/button";
import { Modal } from "../../components/ui/modal";
import { Switch } from "../../components/ui/switch";
import { column, placeWidget, shiftWidget, widgetNames, type Placed, type Side, type WidgetKey } from "../../lib/dashboard";
import { resetWidgets, saveWidgets } from "./actions";

const sides: Record<Side, string> = { left: "Left column", right: "Right column" };
const iconButton = "grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent hover:text-ink disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent pointer-coarse:size-11";

export function Customize({ initial, closeHref }: { initial: Placed[]; closeHref: string }) {
  const [list, setList] = useState(initial);
  const [dragging, setDragging] = useState<WidgetKey | null>(null);

  function drop(event: DragEvent, side: Side, before?: WidgetKey) {
    event.preventDefault();
    event.stopPropagation();
    if (dragging) setList(placeWidget(list, dragging, side, before));
    setDragging(null);
  }

  return <Modal title="Customize overview" closeHref={closeHref} wide>
    <div className="grid gap-4 min-[681px]:grid-cols-2">
      {(Object.keys(sides) as Side[]).map((side) => <section key={side} aria-label={sides[side]}
        onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(event, side)}>
        <h3 className="mb-1.5 text-sm! font-medium! text-muted">{sides[side]}</h3>
        <ul className="grid gap-1.5">
          {column(list, side).map((item, index, peers) => {
            const name = widgetNames[item.key];
            const Across = side === "left" ? ArrowRight : ArrowLeft;
            const other: Side = side === "left" ? "right" : "left";
            return <li key={item.key} aria-label={name} draggable
              onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", item.key); setDragging(item.key); }}
              onDragEnd={() => setDragging(null)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(event, side, item.key)}
              className={`flex items-center gap-1 rounded-lg border border-line bg-surface py-1 ps-1.5 pe-2 ${dragging === item.key ? "opacity-50" : ""}`}>
              <GripVertical size={16} className="shrink-0 cursor-grab text-muted pointer-coarse:hidden" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
              <button type="button" className={iconButton} aria-label={`Move ${name} up`} disabled={index === 0}
                onClick={() => setList(shiftWidget(list, item.key, -1))}><ArrowUp size={15} aria-hidden="true" /></button>
              <button type="button" className={iconButton} aria-label={`Move ${name} down`} disabled={index === peers.length - 1}
                onClick={() => setList(shiftWidget(list, item.key, 1))}><ArrowDown size={15} aria-hidden="true" /></button>
              <button type="button" className={iconButton} aria-label={`Move ${name} to the ${other} column`}
                onClick={() => setList(placeWidget(list, item.key, other))}><Across size={15} aria-hidden="true" /></button>
              <Switch label={`Show ${name}`} labelHidden checked={!item.hidden}
                onChange={(event) => { const hidden = !event.currentTarget.checked; setList(list.map((each) => each.key === item.key ? { ...each, hidden } : each)); }} />
            </li>;
          })}
        </ul>
      </section>)}
    </div>
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
      <form action={resetWidgets}><Button type="submit" size="sm">Reset to default</Button></form>
      <form action={saveWidgets}>
        <input type="hidden" name="layout" value={JSON.stringify(list)} />
        <Button type="submit" size="sm" variant="primary">Save</Button>
      </form>
    </div>
  </Modal>;
}
