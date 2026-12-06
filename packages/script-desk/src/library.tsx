"use client";

import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { BookOpen, ChevronDown, FileText, Plus } from "lucide-react";
import { useState } from "react";

import type { ScriptSummary } from "../model";

type LibraryProps = {
  scripts: ScriptSummary[];
  active?: ScriptSummary;
  locked: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onAgent: () => void;
};

export function ScriptLibrary({ scripts, active, locked, onSelect, onNew, onAgent }: LibraryProps) {
  return (
    <>
      <Button className="button sidebar-new" disabled={locked} onClick={onNew}>
        <Plus /> Kịch bản mới
      </Button>
      <div className="script-list" role="group" aria-label="Danh sách kịch bản">
        {scripts.map((script) => (
          <Button
            key={script.id}
            className="script-link"
            title={script.title}
            aria-current={script.id === active?.id ? "page" : undefined}
            disabled={locked}
            onClick={() => onSelect(script.id)}
          >
            <FileText />
            <span>{script.title}</span>
          </Button>
        ))}
      </div>
      <Button className="button sidebar-agent" onClick={onAgent}>
        Dùng với AI
      </Button>
    </>
  );
}

export function ScriptPicker(props: LibraryProps) {
  const [open, setOpen] = useState(false);
  const label = props.active ? `Đổi kịch bản · ${props.active.title}` : "Chọn kịch bản";
  return (
    <div className="script-picker">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          className="button quiet script-picker-trigger"
          aria-label={label}
          title={label}
        >
          <BookOpen aria-hidden />
          <span>{props.active?.title ?? "Kịch bản"}</span>
          <ChevronDown aria-hidden />
        </PopoverTrigger>
        <PopoverContent
          className="script-picker-content"
          align="start"
          sideOffset={6}
          initialFocus={props.active && !props.locked ? ".script-link[aria-current]" : "auto"}
        >
          <PopoverTitle>Danh sách kịch bản</PopoverTitle>
          <ScriptLibrary
            {...props}
            onSelect={(id) => {
              setOpen(false);
              props.onSelect(id);
            }}
            onNew={() => {
              setOpen(false);
              props.onNew();
            }}
            onAgent={() => {
              setOpen(false);
              props.onAgent();
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
