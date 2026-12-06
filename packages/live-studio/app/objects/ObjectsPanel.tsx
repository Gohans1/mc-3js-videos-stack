import {
  Box,
  ChevronLeft,
  ChevronRight,
  Diamond,
  Eye,
  EyeOff,
  Magnet,
  Move3d,
  Plus,
  Rotate3d,
  RotateCcw,
  Scale3d,
  Squirrel,
  Trash2,
} from "lucide-react";
import {
  lazy,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { timingClock } from "../../src/timing-state.mjs";
import { useActivity } from "../activity/activity";
import { CurveEditor, EaseTiles } from "../components/EasePicker";
import { EmptyCard, Segmented } from "../components/inspector";
import { TabStage } from "../components/Motion";
import { NumberField } from "../components/NumberField";
import { SearchBox } from "../components/SearchBox";
import { Tip } from "../components/Tip";
import { VirtualList } from "../components/VirtualList";
import { engine } from "../core/engine";
import { matcher } from "../core/search";
import { S } from "../core/state";
import { useStudio } from "../core/store";
import { FPS, stamp } from "../core/time";
import { keyNav } from "../keys/keynav";
import { seek } from "../playback/transport";
import { AssetFolders } from "../sound/AssetFolders";
import {
  canPlace,
  clearClip,
  type GizmoMode,
  OBJECT_EASE,
  placedData,
  placedDoc,
  removeObject,
  renameObject,
  resetTransform,
  select,
  setClip,
  setClipRate,
  setKeyEase,
  setSnap,
  setTransform,
  setVisible,
  startedBy,
  titleOf,
  toggleKey,
  tools,
} from "./placed-data";
import { PropRows, usePropCatalog } from "./PropLibrary";

const ExpressionLibrary = lazy(() =>
  import("./ExpressionLibrary").then((module) => ({ default: module.ExpressionLibrary })),
);
const LIBRARY_VIEWS = [
  { id: "assets", title: "3D assets" },
  { id: "expressions", title: "Expressions" },
] as const;

type Item = { what: string; kind: "block" | "mob" | "custom"; title: string };
let catalog: Promise<Item[]> | null = null;
const MAX_ICONS = 256;
const icons = new Map<string, string | null>();
type IconTask = { what: string; live: boolean; resolve: (u: string | null) => void };
const iconPending: IconTask[] = [];
let iconDraining = false;

const touchIcon = (what: string) => {
  if (!icons.has(what)) return undefined;
  const url = icons.get(what)!;
  icons.delete(what);
  icons.set(what, url);
  return url;
};

const putIcon = (what: string, url: string | null) => {
  icons.delete(what);
  if (icons.size >= MAX_ICONS) {
    const oldest = icons.keys().next().value;
    if (oldest !== undefined) icons.delete(oldest);
  }
  icons.set(what, url);
};

const drainIcons = () => {
  if (iconDraining) return;
  iconDraining = true;
  void (async () => {
    try {
      await Promise.resolve();
      while (iconPending.length) {
        const task = iconPending.shift()!;
        if (!task.live) continue;
        const cached = touchIcon(task.what);
        if (cached !== undefined) {
          task.resolve(cached);
          continue;
        }
        const url =
          (await tools()
            ?.icon(task.what, 64)
            .catch(() => null)) ?? null;
        putIcon(task.what, url);
        if (task.live) task.resolve(url);
      }
    } finally {
      iconDraining = false;
    }
  })();
};

const r = (x: number, d: number) => +x.toFixed(d);
const STILL = "none";
const label = "text-ui text-muted-foreground";

function Num({
  value,
  onSave,
  live,
  onCancel,
  name,
  step = 0.0625,
}: {
  value: number;
  onSave: (v: number) => void;
  live?: (v: number) => void;
  onCancel?: () => void;
  name: string;
  step?: number;
}) {
  return (
    <NumberField
      size="tight"
      name={name}
      value={value}
      step={step}
      live={live}
      onCancel={onCancel}
      onSave={(v) => {
        if (v !== undefined) onSave(v);
      }}
    />
  );
}

const useShown = (name: string) => {
  const [v, setV] = useState(() => ({
    shown: engine.shownTransform(name),
    frame: Math.round(S.t * FPS),
  }));
  useEffect(() => {
    let last = "",
      timer = 0,
      lastPush = 0;
    const read = () => {
      timer = 0;
      lastPush = performance.now();
      const now = { shown: engine.shownTransform(name), frame: Math.round(S.t * FPS) };
      const s = JSON.stringify(now);
      if (s !== last) {
        last = s;
        setV(now);
      }
    };
    const schedule = () => {
      const elapsed = performance.now() - lastPush;
      if (elapsed >= 120) {
        clearTimeout(timer);
        read();
      } else if (!timer) {
        timer = window.setTimeout(read, 120 - elapsed);
      }
    };
    read();
    const offRendered = S.watch("rendered", schedule);
    const offTime = S.watch("time", schedule);
    return () => {
      offRendered();
      offTime();
      clearTimeout(timer);
    };
  }, [name]);
  return v;
};

function Inspector({ name }: { name: string }) {
  useStudio((s) => s.keysRev);
  const gizmo = useStudio((s) => s.gizmo),
    snap = useStudio((s) => s.snap);
  const o = placedData()[name],
    { shown } = useShown(name);
  if (!o) return null;
  const mob = o.what.startsWith("mob:"),
    clips = tools()?.clipsOf(name) ?? [];
  const nav = keyNav(
      o.keys.map((k) => k.t),
      S.t,
      0.5 / FPS,
    ),
    keyNear = nav.here >= 0;
  const iconBtn = "pointer-coarse:size-10";
  let visible = true;
  for (const k of o.keys)
    if (k.t <= S.t + 0.5 / FPS && k.visible !== undefined) visible = k.visible;
  const at = shown?.at ?? o.keys[0].at,
    rot = shown?.rot ?? o.keys[0].rot ?? [0, 0, 0],
    scale = shown?.scale ?? o.keys[0].scale ?? 1;
  const axis = (list: number[], i: number, v: number) => list.map((x, k) => (k === i ? v : x));
  const modes: { id: GizmoMode; title: string; icon: typeof Move3d; key: string }[] = [
    { id: "translate", title: "Move", icon: Move3d, key: "W" },
    { id: "rotate", title: "Rotate", icon: Rotate3d, key: "E" },
    { id: "scale", title: "Scale", icon: Scale3d, key: "R" },
  ];
  return (
    <section aria-label="Selected object" className="bg-card flex flex-col gap-2.5 rounded-xl p-3">
      <div className="flex items-center gap-2">
        <Badge variant="secondary">{mob ? "MOB" : "BLOCK"}</Badge>
        <Input
          key={name}
          variant="title"
          size="tight"
          aria-label="Object name"
          defaultValue={name}
          spellCheck={false}
          className="flex-1"
          onBlur={(e) => {
            if (!renameObject(name, e.target.value)) e.target.value = name;
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = name;
              e.currentTarget.blur();
            }
          }}
        />
        <Tip label="Delete object (Delete)">
          <Button
            variant="remove"
            size="icon-lg"
            className="-me-1 pointer-coarse:size-10"
            aria-label={`Delete ${name}`}
            onClick={() => removeObject(name)}
          >
            <Trash2 />
          </Button>
        </Tip>
      </div>
      <p translate="no" className="text-muted-foreground -mt-1 truncate text-xs" title={o.what}>
        {o.what}
      </p>
      <div className="flex items-center gap-1.5">
        <ToggleGroup
          value={[gizmo]}
          onValueChange={(v: string[]) => v[0] && engine.setGizmo(v[0] as GizmoMode)}
          spacing={1}
          className="flex-1"
          aria-label="Gizmo"
        >
          {modes.map((m) => (
            <Tip key={m.id} label={`${m.title} (${m.key})`}>
              <ToggleGroupItem
                value={m.id}
                aria-label={m.title}
                variant="pick"
                size="lg"
                className="flex-1"
              >
                <m.icon className="size-4" />
                {m.title}
              </ToggleGroupItem>
            </Tip>
          ))}
        </ToggleGroup>
        <Tip
          label={
            snap
              ? "Snap is on: 1 game pixel, 15°. Click to move freely"
              : "Snap is off. Click to move by 1 game pixel and 15°"
          }
        >
          <Button
            variant="quiet"
            size="icon-lg"
            aria-pressed={snap}
            aria-label="Snap"
            onClick={() => setSnap(!snap)}
          >
            <Magnet />
          </Button>
        </Tip>
      </div>
      <div className="-mb-1 flex items-center gap-0.5">
        <span className="text-ui flex-1 font-medium">Transform</span>
        <Tip label="Previous keyframe">
          <Button
            variant="quiet"
            size="icon-lg"
            className={iconBtn}
            aria-label="Previous keyframe"
            disabled={nav.prev === null}
            onClick={() => nav.prev !== null && seek(nav.prev)}
          >
            <ChevronLeft />
          </Button>
        </Tip>
        <Tip
          label={
            keyNear ? "Delete this keyframe" : "Add a keyframe here, keeping the object where it is"
          }
        >
          <Button
            variant={keyNear ? "lit" : "quiet"}
            size="icon-lg"
            className={iconBtn}
            aria-label={
              keyNear ? `Delete keyframe at ${stamp(S.t)}` : `Add keyframe at ${stamp(S.t)}`
            }
            onClick={() => toggleKey(name)}
          >
            <Diamond className={cn(keyNear && "fill-current")} />
          </Button>
        </Tip>
        <Tip label="Next keyframe">
          <Button
            variant="quiet"
            size="icon-lg"
            className={iconBtn}
            aria-label="Next keyframe"
            disabled={nav.next === null}
            onClick={() => nav.next !== null && seek(nav.next)}
          >
            <ChevronRight />
          </Button>
        </Tip>
        <Tip label="Reset rotation and scale at the playhead">
          <Button
            variant="quiet"
            size="icon-lg"
            className={iconBtn}
            aria-label="Reset rotation and scale"
            disabled={rot.every((v) => Math.abs(v) < 1e-4) && Math.abs(scale - 1) < 1e-4}
            onClick={() => resetTransform(name)}
          >
            <RotateCcw />
          </Button>
        </Tip>
      </div>
      <div className="grid grid-cols-[4.5rem_repeat(3,minmax(0,1fr))] items-center gap-1.5">
        <span className={label}>Position</span>
        {["X", "Y", "Z"].map((n, i) => (
          <Num
            key={n}
            name={`Position ${n}`}
            value={r(at[i], 3)}
            live={(v) => engine.previewTransform(name, { at: axis(at, i, v) })}
            onCancel={() => engine.cancelPreviewTransform(name)}
            onSave={(v) => setTransform(name, { at: axis(at, i, v) })}
          />
        ))}
        <span className={label}>Rotation</span>
        {["X", "Y", "Z"].map((n, i) => (
          <Num
            key={n}
            name={`Rotation ${n} (degrees)`}
            step={1}
            value={r(rot[i], 1)}
            live={(v) => engine.previewTransform(name, { rot: axis(rot, i, v) })}
            onCancel={() => engine.cancelPreviewTransform(name)}
            onSave={(v) => setTransform(name, { rot: axis(rot, i, v) })}
          />
        ))}
        <span className={label}>Scale</span>
        <Num
          name="Scale"
          step={0.0625}
          value={r(scale, 3)}
          live={(v) => engine.previewTransform(name, { scale: v })}
          onCancel={() => engine.cancelPreviewTransform(name)}
          onSave={(v) => setTransform(name, { scale: v })}
        />
        <span className="col-span-2" />
      </div>
      {mob && clips.length > 0 && <ClipRow name={name} clips={clips} />}
      {nav.here > 0 && <EaseRow name={name} i={nav.here} />}
      <div className="text-ui flex items-center gap-2">
        <span className="text-muted-foreground min-w-0 flex-1">
          {keyNear ? (
            <>
              Keyframe at <span className="tabular-nums">{stamp(S.t)}</span>
            </>
          ) : (
            <>
              {o.keys.length} keyframe{o.keys.length === 1 ? "" : "s"}. An edit here adds one at{" "}
              <span className="tabular-nums">{stamp(S.t)}</span>
            </>
          )}
        </span>
        <Tip label={visible ? "Hide from the playhead on" : "Show from the playhead on"}>
          <Button variant="secondary" size="md" onClick={() => setVisible(name, !visible)}>
            {visible ? <EyeOff /> : <Eye />}
            {visible ? "Hide" : "Show"}
          </Button>
        </Tip>
      </div>
      <div className="flex flex-wrap gap-1">
        {o.keys.map((k) => (
          <button
            key={k.t}
            type="button"
            onClick={() => seek(k.t)}
            className={cn(
              "bg-background text-muted-foreground hover:text-foreground rounded-md px-1.5 py-0.5 text-xs tabular-nums",
              Math.abs(k.t - S.t) < 0.5 / FPS && "bg-tint text-primary-text",
            )}
          >
            {stamp(k.t)}
          </button>
        ))}
      </div>
    </section>
  );
}

function EaseRow({ name, i }: { name: string; i: number }) {
  const o = placedData()[name],
    k = o.keys[i],
    curve = Array.isArray(k.ease) ? k.ease : null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-ui">
        <span className="font-medium">Speed</span>{" "}
        <span className="text-muted-foreground tabular-nums">
          {stamp(o.keys[i - 1].t)} → {stamp(k.t)}
        </span>
      </p>
      <EaseTiles
        value={k.ease}
        fallback={OBJECT_EASE}
        onPick={(v) => setKeyEase(name, i, v)}
        className="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-x-2 gap-y-2.5"
      />
      {curve && (
        <CurveEditor
          value={curve}
          doc={placedDoc}
          preview={(v) => placedDoc.preview(name, i, v)}
          onSave={(v) => setKeyEase(name, i, v)}
        />
      )}
    </div>
  );
}

function ClipRow({ name, clips }: { name: string; clips: string[] }) {
  const o = placedData()[name],
    run = tools()?.clipAt(name, timingClock.sourceAt(S.t + 0.5 / FPS)) ?? null,
    by = startedBy(o);
  const now = run?.clip ?? clips.find((c) => /idle/i.test(c)) ?? STILL,
    here = by && Math.abs(by.t - S.t) < 0.5 / FPS;
  const link =
    "rounded-sm font-medium text-foreground underline decoration-dotted underline-offset-2 outline-none hover:text-primary-text focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_4.5rem] items-center gap-1.5">
        <span className={label}>Animation</span>
        <Select
          items={[
            { value: STILL, label: "None (stands still)" },
            ...clips.map((c) => ({ value: c, label: c })),
          ]}
          value={now}
          onValueChange={(v) => v && v !== now && setClip(name, v)}
        >
          <SelectTrigger className="h-8 w-full" aria-label="Animation from the playhead on">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={STILL}>None (stands still)</SelectItem>
            {clips.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Num
          name="Animation speed"
          step={0.1}
          value={run?.rate ?? 1}
          onSave={(v) => setClipRate(name, v, now)}
        />
      </div>
      <p className="text-muted-foreground ps-19.5 text-xs">
        {here ? (
          <>
            Starts at this keyframe.{" "}
            <button type="button" className={link} onClick={() => clearClip(name)}>
              Remove
            </button>
          </>
        ) : by ? (
          <>
            Started by the keyframe at{" "}
            <button type="button" className={cn(link, "tabular-nums")} onClick={() => seek(by.t)}>
              {stamp(by.t)}
            </button>
            . Another one starts here.
          </>
        ) : (
          <>Pick one to start it at the playhead.</>
        )}
      </p>
    </div>
  );
}

function Icon({ item }: { item: Item }) {
  const [url, setUrl] = useState<string | null | undefined>(() => touchIcon(item.what));
  useEffect(() => {
    if (item.kind === "mob" || url !== undefined) return;
    const task: IconTask = { what: item.what, live: true, resolve: setUrl };
    iconPending.push(task);
    drainIcons();
    return () => {
      task.live = false;
    };
  }, [item.kind, item.what, url]);
  return (
    <span
      aria-hidden
      className="bg-background text-muted-foreground grid size-9 flex-none place-items-center rounded-md"
    >
      {url ? (
        <img src={url} alt="" className="size-8 [image-rendering:pixelated]" />
      ) : item.kind === "mob" ? (
        <Squirrel className="size-4" />
      ) : (
        <Box className="size-4" />
      )}
    </span>
  );
}

const OBJECT_ROW_PX = 44;
const objectItemKey = (item: Item) => item.what;
const startRowCarry = (what: string) => (e: ReactPointerEvent) => {
  if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
  e.preventDefault();
  getSelection()?.removeAllRanges();
  const x0 = e.clientX,
    y0 = e.clientY;
  const stop = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", stop);
    removeEventListener("pointercancel", stop);
  };
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    stop();
    engine.startObjectCarry(what, ev);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", stop);
  addEventListener("pointercancel", stop);
};

function renderObjectRow(x: Item) {
  return (
    <div
      onPointerDown={startRowCarry(x.what)}
      onDragStart={(e) => e.preventDefault()}
      className="group hover:bg-card flex h-11 cursor-grab touch-none items-center gap-2 rounded-lg px-1 transition-colors duration-150 select-none active:cursor-grabbing"
    >
      <Icon item={x} />
      <span className="flex min-w-0 flex-1 flex-col py-1">
        <span className="text-ui truncate first-letter:uppercase">{x.title}</span>
        <span translate="no" className="text-muted-foreground truncate text-xs">
          {x.what}
        </span>
      </span>
      <Tip label="Add in the middle of the view">
        <Button
          variant="quiet"
          size="icon-lg"
          className="flex-none pointer-coarse:size-10"
          aria-label={`Add ${titleOf(x.what)}`}
          onClick={() => engine.addObjectInFront(x.what)}
        >
          <Plus />
        </Button>
      </Tip>
    </div>
  );
}

const KINDS = [
  { id: "block", title: "Blocks", one: "block" },
  { id: "mob", title: "Mobs", one: "mob" },
  { id: "custom", title: "Custom", one: "custom object" },
  { id: "global", title: "Global", one: "global prop" },
  { id: "film", title: "Film", one: "film prop" },
] as const;
type Kind = (typeof KINDS)[number]["id"];
const CAP = 200;
const nsOf = (x: Item) => x.what.split(":")[1] ?? "";
const order = (a: Item, b: Item) =>
  a.kind === "custom" && b.kind === "custom" && nsOf(a) !== nsOf(b)
    ? nsOf(a) === "gohans"
      ? -1
      : nsOf(b) === "gohans"
        ? 1
        : nsOf(a).localeCompare(nsOf(b))
    : a.title.localeCompare(b.title);
function InFilm() {
  const lights = useActivity((state) => state.lit);
  useStudio((s) => s.keysRev);
  const object = useStudio((s) => s.object),
    names = Object.keys(placedData());
  if (!names.length) return null;
  return (
    <section aria-label="In this film" className="flex flex-none flex-col gap-1.5">
      <h3 className="text-label px-0.5 text-xs font-semibold">In this film ({names.length})</h3>
      <div className="flex flex-wrap gap-1">
        {names.map((n) => (
          <button
            key={n}
            data-ai-lit={`object:${n}` in lights || undefined}
            type="button"
            aria-pressed={object === n}
            onClick={() => select(n)}
            className="bg-card text-ui text-label hover:bg-raised-2 hover:text-foreground aria-pressed:bg-tint aria-pressed:text-primary-text h-7 max-w-full truncate rounded-md px-2"
          >
            {n}
          </button>
        ))}
      </div>
    </section>
  );
}

function ObjectLibrary({ side, placeable }: { side: boolean; placeable: boolean }) {
  const ready = useStudio((s) => s.ready);
  const [items, setItems] = useState<Item[] | null>(null);
  const [q, setQ] = useState("");
  const [pick, setKind] = useState<Kind>("block");
  const kinds = placeable ? KINDS : KINDS.filter(({ id }) => id === "global" || id === "film");
  const kind = kinds.some(({ id }) => id === pick) ? pick : "film";
  const scope = kind === "global" || kind === "film" ? kind : null;
  const props = usePropCatalog(scope !== null);
  useEffect(() => {
    if (!ready || !placeable || !tools()) return;
    catalog ??= tools()!.catalog();
    catalog.then((xs) => setItems([...xs].sort(order))).catch(() => setItems([]));
  }, [ready, placeable]);
  const found = useMemo(() => {
    const hit = matcher(q);
    const all = (items ?? []).filter((x) => hit(x.what + " " + x.title));
    return {
      block: all.filter((x) => x.kind === "block"),
      mob: all.filter((x) => x.kind === "mob"),
      custom: all.filter((x) => x.kind === "custom"),
      global: (props.data?.global ?? []).filter((x) => hit(x.id)),
      film: (props.data?.film ?? []).filter((x) => hit(x.id)),
    };
  }, [items, props.data, q]);
  const shown = kind === "film" || kind === "global" ? [] : found[kind];
  const meta = KINDS.find((k) => k.id === kind)!;
  const typed = q.trim() !== "";
  const elsewhere = kinds.filter((k) => k.id !== kind && found[k.id].length);
  const total = scope ? props.data?.[scope].length : items?.filter((x) => x.kind === kind).length;
  const [limit, setLimit] = useState(CAP);
  const pickKind = (next: Kind) => {
    setKind(next);
    setLimit(CAP);
  };
  return (
    <section
      aria-label="Object library"
      className={cn("flex gap-2", side ? "min-h-0 flex-1 items-stretch" : "flex-col")}
    >
      <Segmented
        label="Kind"
        vertical={side}
        value={kind}
        onChange={pickKind}
        className={cn(side && "w-27 flex-none self-start")}
        items={kinds.map((k) => ({
          id: k.id,
          title: (
            <>
              <span className="truncate">{k.title}</span>
              {typed && found[k.id].length > 0 && (
                <span className="text-muted-foreground ms-auto tabular-nums">
                  {found[k.id].length}
                </span>
              )}
            </>
          ),
        }))}
      />
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5", side && "min-h-0")}>
        <div className="flex flex-none items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <SearchBox
              name="object-search"
              value={q}
              onChange={(value) => {
                setQ(value);
                setLimit(CAP);
              }}
              label="Search objects"
              placeholder={
                total === undefined ? "Search objects…" : "Search " + total + " " + meta.one + "s…"
              }
            />
          </div>
          <AssetFolders
            label="Open asset folders"
            ids={
              scope
                ? ["props-project", "props-global"]
                : ["assets-project", "assets-global", "props-project", "props-global"]
            }
          />
        </div>
        {!scope && (
          <p className="text-muted-foreground flex-none px-0.5 text-xs">
            Drag onto the picture, or click + to add it in the middle of the view.
          </p>
        )}
        <TabStage
          activeKey={kind}
          order={kinds.map((k) => k.id)}
          axis="y"
          distance={6}
          duration={150}
          className={cn("flex flex-col", side && "min-h-0 flex-1")}
        >
          {!scope && shown.length > 0 ? (
            <VirtualList
              items={shown}
              getKey={objectItemKey}
              estimateSize={OBJECT_ROW_PX}
              overscan={4}
              measure={false}
              role="list"
              ariaLabel={meta.title}
              resetKey={`${kind}\0${q}`}
              data-arrow-scroll
              className={
                side
                  ? "scroll-fade min-h-0 flex-1"
                  : "scroll-fade h-[min(70vh,28rem)] min-h-64 flex-none"
              }
              renderItem={renderObjectRow}
            />
          ) : (
            <ul
              className={cn(
                "flex flex-col",
                side && "scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain",
              )}
            >
              {scope && <PropRows entries={found[scope]} scope={scope} visible={limit} />}
              {scope && found[scope].length > limit && (
                <li className="py-2">
                  <Button variant="secondary" size="sm" onClick={() => setLimit(limit + CAP)}>
                    Show more
                  </Button>
                </li>
              )}
              {scope && props.status === "error" && (
                <li role="status" className="text-muted-foreground flex items-center gap-2 py-2">
                  <span>Could not load props.</span>
                  <Button variant="secondary" size="sm" onClick={props.refresh}>
                    Retry
                  </Button>
                </li>
              )}
              {scope && props.status === "loading" && (
                <li role="status" className="text-muted-foreground py-2">
                  Loading props…
                </li>
              )}
              {((scope && props.status === "ready" && !found[scope].length) ||
                (!scope && items && !shown.length)) && (
                <li className="text-ui text-muted-foreground flex flex-col items-start gap-1.5 px-1 py-2">
                  {scope
                    ? typed
                      ? "No props match “" + q.trim() + "”"
                      : "Add props to " + (scope === "global" ? "vault/props/" : "src/props/")
                    : !items?.length
                      ? "Couldn't list the film's blocks and mobs"
                      : typed
                        ? `No ${meta.one}s match "${q.trim()}"`
                        : `This film has no ${meta.one}s`}
                  {elsewhere.map((k) => (
                    <Button key={k.id} variant="secondary" size="md" onClick={() => pickKind(k.id)}>
                      {found[k.id].length} in {k.title}
                    </Button>
                  ))}
                </li>
              )}
            </ul>
          )}
        </TabStage>
      </div>
    </section>
  );
}

export function ObjectInspector() {
  const object = useStudio((s) => s.object);
  useStudio((s) => s.keysRev);
  return object && placedData()[object] ? (
    <Inspector key={object} name={object} />
  ) : (
    <EmptyCard title="No object selected">
      Click an object on the picture, or drag one in from the list below.
    </EmptyCard>
  );
}

export function ObjectsPanel({ part = "all" }: { part?: "all" | "object" | "library" }) {
  useStudio((s) => s.keysRev);
  const loaded = useStudio((s) => s.keyFiles !== null);
  const hasPlacement = useStudio((s) => s.placed);
  const [view, setView] = useState<(typeof LIBRARY_VIEWS)[number]["id"]>("assets");
  if (!loaded) return null;
  const placeable = hasPlacement && canPlace();
  if (part === "object" && !placeable)
    return (
      <EmptyCard title="This film can't take objects yet" className="m-3">
        It needs a placed key file and makePlaced in its scene (bun run skills get core --ref
        contract).
      </EmptyCard>
    );
  const side = part === "library";
  const assets = (
    <div
      data-arrow-scroll={!side || undefined}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3 px-3 pt-1 pb-3",
        side ? "overflow-hidden" : "scroll-fade overflow-auto overscroll-contain *:shrink-0",
      )}
    >
      {placeable && part !== "library" && <ObjectInspector />}
      {placeable && part !== "object" && <InFilm />}
      {part !== "object" && <ObjectLibrary side={side} placeable={placeable} />}
    </div>
  );
  if (part === "object") return assets;
  return (
    <>
      <Segmented
        label="Objects view"
        className="mx-3 mb-2 flex-none"
        items={[...LIBRARY_VIEWS]}
        value={view}
        onChange={setView}
        animateIndicator={false}
        keepClickFocus
      />
      {view === "expressions" ? (
        <Suspense
          fallback={
            <div role="status" className="mx-3">
              <span className="sr-only">Loading expressions</span>
              <Skeleton className="h-28" />
            </div>
          }
        >
          <ExpressionLibrary />
        </Suspense>
      ) : (
        assets
      )}
    </>
  );
}
