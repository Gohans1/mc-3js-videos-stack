import { Search } from "lucide-react";
import { startTransition, useEffect, useId, useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function SearchBox({
  name,
  value,
  onChange,
  onEscape,
  label,
  placeholder,
  className,
  debounceMs = 0,
}: {
  name: string;
  value: string;
  onChange: (q: string) => void;
  onEscape?: () => void;
  label: string;
  placeholder: string;
  className?: string;
  debounceMs?: number;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const pendingRef = useRef<string[]>([]);
  const timerRef = useRef(0);
  const lastDispatchedRef = useRef(value);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  useEffect(() => {
    const idx = pendingRef.current.indexOf(value);
    if (idx !== -1) {
      pendingRef.current.splice(0, idx + 1);
      lastDispatchedRef.current = value;
      return;
    }
    clearTimeout(timerRef.current);
    pendingRef.current.length = 0;
    lastDispatchedRef.current = value;
    setDraft((cur) => (cur === value ? cur : value));
  }, [value]);
  const commit = (next: string) => {
    clearTimeout(timerRef.current);
    if (next === lastDispatchedRef.current) return;
    lastDispatchedRef.current = next;
    pendingRef.current.push(next);
    onChange(next);
  };
  return (
    <label htmlFor={id} className={cn("relative flex flex-none items-center", className)}>
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute start-2.5 size-4"
      />
      <Input
        id={id}
        size="search"
        type="search"
        name={name}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (debounceMs <= 0 || !next) {
            clearTimeout(timerRef.current);
            pendingRef.current.push(next);
            lastDispatchedRef.current = next;
            startTransition(() => onChange(next));
          } else {
            clearTimeout(timerRef.current);
            timerRef.current = window.setTimeout(() => commit(next), debounceMs);
          }
        }}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && debounceMs > 0) commit(draft);
          if (e.key === "Escape" && !draft && onEscape) onEscape();
        }}
      />
    </label>
  );
}
