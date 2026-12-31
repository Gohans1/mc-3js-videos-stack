import {
  Blend,
  BookOpenText,
  Boxes,
  Clapperboard,
  type LucideIcon,
  MessageSquareText,
  Music2,
  Network,
  SlidersHorizontal,
  Terminal,
  Type,
} from "lucide-react";
import {
  Fragment,
  lazy,
  memo,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { Tabs } from "@/components/Tabs";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

import { isAsking, noteState } from "../../src/note-state.mjs";
import { useActivity } from "../activity/activity";
import { stopCliHotkeyPropagation, stopCliTabHotkeyPropagation } from "../cli/hotkeys";
import { Segmented } from "../components/inspector";
import { TabStage } from "../components/Motion";
import {
  type DetailsGroup as Group,
  hasAnySelection,
  resolveDetailsDefaultTab,
  resolveExplicitDetailsGroup,
  resolveNarrowTab,
} from "../core/selection";
import { set, studio, type StudioState, useStudio } from "../core/store";
import { isToFix } from "../notes/note-filter";
import { NoteStatusGlyph } from "../notes/note-parts";
import { NoteList } from "../notes/NoteList";
import { useOpenFilm } from "../openfilm/state";
import type { BlockSpeedGroup } from "../timeline/BlockSpeedPanel";

const AdjustLibrary = lazy(() =>
  import("../camera/AdjustLibrary").then((m) => ({ default: m.AdjustLibrary })),
);
const AdjustPanel = lazy(() =>
  import("../camera/AdjustPanel").then((m) => ({ default: m.AdjustPanel })),
);
const LightPanel = lazy(() =>
  import("../lighting/LightPanel").then((m) => ({ default: m.LightPanel })),
);
const AnimPanel = lazy(() => import("../camera/AnimPanel").then((m) => ({ default: m.AnimPanel })));
const CamPanel = lazy(() => import("../camera/CamPanel").then((m) => ({ default: m.CamPanel })));
const CliPanel = lazy(() => import("../cli/CliPanel").then((m) => ({ default: m.CliPanel })));
const TransitionLibrary = lazy(() =>
  import("../camera/TransitionLibrary").then((m) => ({ default: m.TransitionLibrary })),
);
const TransitionPanel = lazy(() =>
  import("../camera/TransitionPanel").then((m) => ({ default: m.TransitionPanel })),
);
const KeyPanel = lazy(() => import("../keys/KeyPanel").then((m) => ({ default: m.KeyPanel })));
const LessonsPanel = lazy(() =>
  import("../lessons/LessonsPanel").then((m) => ({ default: m.LessonsPanel })),
);
const ObjectsPanel = lazy(() =>
  import("../objects/ObjectsPanel").then((m) => ({ default: m.ObjectsPanel })),
);
const OwnPanel = lazy(() => import("../own/OwnPanel").then((m) => ({ default: m.OwnPanel })));
const PortsPanel = lazy(() =>
  import("../ports/PortsPanel").then((m) => ({ default: m.PortsPanel })),
);
export const preloadSoundPanel = () => import("../sound/SoundPanel");
const TAB_PRELOADERS: Partial<Record<SideTab, () => Promise<unknown>>> = {
  lessons: () => import("../lessons/LessonsPanel"),
  sound: preloadSoundPanel,
  ports: () => import("../ports/PortsPanel"),
  cli: () => import("../cli/CliPanel"),
  film: () => import("../own/OwnPanel"),
  text: () => import("../text/TextLibrary"),
  openfilm: () => import("../openfilm/Library"),
  objects: () => import("../objects/ObjectsPanel"),
  keys: () => import("../keys/KeyPanel"),
  transition: () => import("../camera/TransitionPanel"),
  cam: () => import("../camera/CamPanel"),
  adjust: () => import("../camera/AdjustPanel"),
};
const preloadSideTab = (id: SideTab) => {
  void TAB_PRELOADERS[id]?.();
};
export const preloadCoreTabs = () =>
  Promise.allSettled([
    TAB_PRELOADERS.cli?.(),
    TAB_PRELOADERS.film?.(),
  ]);
const SoundPanel = lazy(() =>
  preloadSoundPanel().then((m) => ({ default: m.SoundPanel })),
);
const TextLibrary = lazy(() =>
  import("../text/TextLibrary").then((m) => ({ default: m.TextLibrary })),
);
const OpenFilmLibrary = lazy(() =>
  import("../openfilm/Library").then((m) => ({ default: m.OpenFilmLibrary })),
);
const OpenFilmDetails = lazy(() =>
  import("../openfilm/Library").then((m) => ({ default: m.OpenFilmDetails })),
);
const TextPanel = lazy(() => import("../text/TextPanel").then((m) => ({ default: m.TextPanel })));
const SpeedPanel = lazy(() =>
  import("../timeline/FilmSpeedPanel").then((m) => ({ default: m.FilmSpeedPanel })),
);
const BlockSpeedPanel = lazy(() =>
  import("../timeline/BlockSpeedPanel").then((m) => ({ default: m.BlockSpeedPanel })),
);

type SideTab = StudioState["side"];
type Lib = StudioState["lib"];
const CORE_TABS = ["notes", "lessons", "film", "ports", "cli", "openfilm"] as const;
type CoreTab = (typeof CORE_TABS)[number];

const tab =
  "relative flex h-10 upright:h-9 flex-none cursor-pointer items-center gap-1.5 rounded-sm px-1.5 text-sm font-semibold text-label outline-none transition-colors duration-150 not-data-active:hover:bg-surface-subtle not-data-active:hover:text-heading-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:text-primary-text motion-safe:active:scale-[0.96] motion-reduce:transition-none pointer-coarse:h-11";
const coreTab =
  "px-2.5 upright:px-2 not-data-active:hover:text-heading-foreground data-active:bg-tint data-active:text-heading-foreground [&_svg]:size-3.5 data-active:[&_svg]:text-primary-text";
const isCore = (id: string): id is CoreTab => CORE_TABS.some((value) => value === id);
const tabs =
  "relative flex flex-none items-center gap-2.5 overflow-x-auto bg-card px-3 upright:gap-1.5 upright:px-2";
const panel = "mt-2 flex min-h-0 flex-1 flex-col";

function TabUnderline({ inset = false, instant = false }: { inset?: boolean; instant?: boolean }) {
  return (
    <Tabs.Indicator
      aria-hidden
      className={cn(
        "tab-indicator pointer-events-none h-0.5",
        inset ? "px-2.5" : "bg-primary rounded-full",
        instant && "transition-none",
      )}
    >
      {inset && <span className="bg-primary block size-full rounded-full" />}
    </Tabs.Indicator>
  );
}

const WIDE =
  typeof matchMedia === "function"
    ? matchMedia("(min-width: 1280px) and (min-height: 640px)")
    : null;
export const useWide = () =>
  useSyncExternalStore(
    (f) => {
      if (!WIDE) return () => {};
      WIDE.addEventListener("change", f);
      return () => WIDE.removeEventListener("change", f);
    },
    () => WIDE?.matches ?? true,
  );
studio.subscribe((s, was) => {
  if (s.side !== was.side) {
    if (isCore(s.side) && s.lib !== s.side) set({ lib: s.side });
  } else if (s.lib !== was.lib) {
    if (
      isCore(s.lib) &&
      s.side !== s.lib &&
      !(s.lib === "openfilm" && s.side === "speed" && useOpenFilm.getState().selection.kind !== "none")
    ) {
      set({ side: s.lib });
    }
  }
  if (
    s.side !== "openfilm" &&
    hasAnySelection(s) &&
    useOpenFilm.getState().selection.kind !== "none" &&
    (s.layerPicks !== was.layerPicks ||
      s.clips !== was.clips ||
      s.textPicks !== was.textPicks ||
      s.object !== was.object ||
      s.keyPicks !== was.keyPicks ||
      s.shotPick !== was.shotPick ||
      s.shotPicks !== was.shotPicks ||
      s.camKey !== was.camKey ||
      s.camPicks !== was.camPicks ||
      s.freezePick !== was.freezePick)
  ) {
    useOpenFilm.setState({ selection: { kind: "none" } });
  }
});

const noteCountsCache = new WeakMap<
  StudioState["notes"],
  { open: number; check: number; asking: number }
>();

const countNotes = (notes: StudioState["notes"]) => {
  const hit = noteCountsCache.get(notes);
  if (hit) return hit;
  let open = 0,
    check = 0,
    asking = 0;
  for (const n of notes) {
    const st = noteState(n);
    if (st === "open" && isToFix(n)) open++;
    else if (st === "check") {
      if (isAsking(n)) asking++;
      else check++;
    }
  }
  const counts = { open, check, asking };
  noteCountsCache.set(notes, counts);
  return counts;
};

const useNoteCounts = () => countNotes(useStudio((s) => s.notes));

const useEditableParts = () => ({
  sound: useStudio((s) => s.sound),
  text: useStudio((s) => s.text),
  cam: useStudio((s) => s.cam),
  lights: useStudio((s) => s.lights),
  keys: useStudio((s) => !!s.keyFiles?.length),
  placed: useStudio((s) => s.placed),
});

export const useEditable = () =>
  useStudio(
    (s) => s.sound || s.text || s.cam || s.lights || !!s.keyFiles?.length || s.placed,
  );

function NotesCount({ open, check, asking }: { open: number; check: number; asking: number }) {
  if (open <= 0 && check <= 0 && asking <= 0) return null;
  const parts: {
    key: "check" | "asking" | "open";
    textCls: string;
    count: number;
    label: string;
  }[] = [
    ...(check > 0
      ? [
          {
            key: "check" as const,
            textCls: "text-warn-text",
            count: check,
            label: `${check} to choose`,
          },
        ]
      : []),
    ...(asking > 0
      ? [
          {
            key: "asking" as const,
            textCls: "text-ai-text",
            count: asking,
            label: `${asking} asking`,
          },
        ]
      : []),
    ...(open > 0
      ? [
          {
            key: "open" as const,
            textCls: "text-primary-text",
            count: open,
            label: `${open} to fix`,
          },
        ]
      : []),
  ];
  return (
    <span
      title={parts.map((p) => p.label).join(" · ")}
      className="bg-backdrop/90 text-tag border-hairline inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono leading-none tabular-nums"
    >
      {parts.map((p) => (
        <span
          key={p.key}
          className={cn(p.textCls, "inline-flex items-center gap-0.5 font-semibold")}
        >
          <NoteStatusGlyph
            state={p.key === "asking" ? "check" : p.key}
            asking={p.key === "asking"}
            className="size-2.5"
          />
          <span aria-hidden>{p.count}</span>
          <span className="sr-only">{p.label}</span>
        </span>
      ))}
    </span>
  );
}

const useAiTabs = () => {
  const enabled = useStudio((s) => s.aiActivity);
  const lit = useActivity((s) => s.lit);
  return (id: string, open: string, aliases: readonly string[] = []) => {
    const on =
      enabled &&
      (id !== open || (id !== "notes" && id !== "lessons")) &&
      [id, ...aliases].some((name) => `tab:${name}` in lit);
    return {
      "data-ai-lit": on || undefined,
      "aria-description": on ? "Recent activity" : undefined,
    };
  };
};

const LIBS: { id: Lib; title: string; icon: LucideIcon }[] = [
  { id: "notes", title: "Notes", icon: MessageSquareText },
  { id: "lessons", title: "Lessons", icon: BookOpenText },
  { id: "sound", title: "Audio", icon: Music2 },
  { id: "ports", title: "Ports", icon: Network },
  { id: "cli", title: "CLI", icon: Terminal },
  { id: "film", title: "Film", icon: Clapperboard },
  { id: "text", title: "Text", icon: Type },
  { id: "openfilm", title: "Effects", icon: Blend },
  { id: "objects", title: "Objects", icon: Boxes },
  { id: "transition", title: "Transitions", icon: Blend },
  { id: "adjust", title: "Adjustment", icon: SlidersHorizontal },
];
const tool =
  "relative flex min-w-14 flex-col items-center gap-0.5 rounded-md px-2 pt-1.5 pb-1 text-xs text-muted-foreground outline-none transition-colors duration-150 not-data-active:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:text-primary-text motion-safe:active:scale-[0.96] [&>svg]:size-5";
const coreTool =
  "data-active:bg-tint data-active:text-foreground data-active:[&_svg]:text-primary-text";
export const Library = memo(function Library({ lessonsWidthPx }: { lessonsWidthPx: number }) {
  const { sound, text, cam } = useEditableParts(),
    { open, check, asking } = useNoteCounts(),
    lib = useStudio((s) => s.lib),
    aiTab = useAiTabs();
  const notesTone = check > 0 ? "check" : asking > 0 ? "ai" : "open";
  const available = (id: Lib) =>
    isCore(id) || id === "objects" || (id === "sound" ? sound : id === "text" ? text : cam);
  const value = available(lib) ? lib : "notes";
  const showNotes = value === "notes";
  const showSound = value === "sound" && sound;
  const [visited, setVisited] = useState<{ notes: boolean; sound: boolean }>(() => ({
    notes: showNotes,
    sound: showSound,
  }));
  if ((showNotes && !visited.notes) || (showSound && !visited.sound)) {
    setVisited({
      notes: visited.notes || showNotes,
      sound: visited.sound || showSound,
    });
  }
  const mountNotes = value !== "lessons" && (showNotes || visited.notes);
  const mountSound = value !== "lessons" && (showSound || (sound && visited.sound));
  const shown = LIBS;
  return (
    <aside
      aria-label="Library"
      className="bg-background col-start-1 row-[1/-1] flex min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg in-data-cli-expanded:col-[1/-1] in-data-cli-expanded:row-[1/-1] in-data-lib-folded:hidden in-data-review:hidden"
    >
      <Tabs.Root
        value={value}
        onValueChange={(v) => set({ lib: v as Lib })}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="bg-card flex-none">
          <Tabs.List
            aria-label="Libraries"
            onKeyDown={stopCliTabHotkeyPropagation}
            className="scroll-fade-x relative flex [scrollbar-width:none] gap-1 overflow-x-auto overscroll-x-contain px-2 pt-1 pb-1"
          >
            <TabUnderline
              key={value === "lessons" ? "lessons" : "other"}
              inset
              instant={value === "lessons"}
            />
            {shown.map((l) => (
              <Fragment key={l.id}>
                <Tabs.Tab
                  value={l.id}
                  disabled={!available(l.id)}
                  data-cli-tab={l.id === "cli" || undefined}
                  data-tone={l.id === "notes" ? notesTone : undefined}
                  onPointerEnter={available(l.id) ? () => preloadSideTab(l.id) : undefined}
                  onFocus={available(l.id) ? () => preloadSideTab(l.id) : undefined}
                  {...aiTab(l.id, value)}
                  className={cn(tool, "flex-none", isCore(l.id) && coreTool)}
                >
                  <l.icon aria-hidden />
                  <span className="flex items-center gap-1">
                    {l.title}
                    {l.id === "notes" && <NotesCount open={open} check={check} asking={asking} />}
                  </span>
                </Tabs.Tab>
                {l.id === "cli" && LIBS.some((x) => !isCore(x.id)) && (
                  <Separator
                    orientation="vertical"
                    className="mx-1 h-7 data-vertical:self-center"
                  />
                )}
              </Fragment>
            ))}
          </Tabs.List>
        </div>
        <Tabs.Panel
          value={value}
          onKeyDown={value === "cli" ? stopCliHotkeyPropagation : undefined}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabStage
            activeKey={value}
            key={value === "lessons" ? "lessons" : "other"}
            order={shown.map((l) => l.id)}
            className="relative flex min-h-0 flex-1 flex-col"
          >
            {mountNotes && (
              <div
                inert={!showNotes || undefined}
                aria-hidden={!showNotes || undefined}
                className={cn(
                  "flex min-h-0 flex-1 flex-col",
                  !showNotes && "studio-pane-hidden",
                )}
              >
                <NoteList composeDock active={showNotes} />
              </div>
            )}
            {mountSound && (
              <div
                inert={!showSound || undefined}
                aria-hidden={!showSound || undefined}
                className={cn(
                  "flex min-h-0 flex-1 flex-col",
                  !showSound && "studio-pane-hidden",
                )}
              >
                <Suspense fallback={null}>
                  <SoundPanel part="library" active={showSound} />
                </Suspense>
              </div>
            )}
            {showNotes || showSound ? null : (
              <Suspense fallback={null}>
                {value === "text" && text ? (
                  <div className={panel}>
                    <TextLibrary />
                  </div>
                ) : value === "objects" ? (
                  <div className={panel}>
                    <ObjectsPanel part="library" />
                  </div>
                ) : value === "transition" && cam ? (
                  <div className={panel}>
                    <TransitionLibrary />
                  </div>
                ) : value === "adjust" && cam ? (
                  <div className={panel}>
                    <AdjustLibrary />
                  </div>
                ) : value === "film" ? (
                  <OwnPanel />
                ) : value === "openfilm" ? (
                  <OpenFilmLibrary />
                ) : value === "cli" ? (
                  <CliPanel />
                ) : value === "ports" ? (
                  <PortsPanel />
                ) : (
                  <LessonsPanel desktop paneWidthPx={lessonsWidthPx} />
                )}
              </Suspense>
            )}
          </TabStage>
        </Tabs.Panel>
      </Tabs.Root>
    </aside>
  );
});

const GROUPS: Record<Group, { id: SideTab; title: string }[]> = {
  across: [{ id: "speed", title: "Speed" }],
  openfilm: [
    { id: "openfilm", title: "Layer" },
    { id: "speed", title: "Speed" },
  ],
  adjustment: [
    { id: "adjust", title: "Adjustment" },
    { id: "speed", title: "Speed" },
  ],
  sound: [
    { id: "sound", title: "Basic" },
    { id: "voiceChanger", title: "Voice changer" },
    { id: "audioSpeed", title: "Speed" },
  ],
  text: [
    { id: "text", title: "Text" },
    { id: "textAnim", title: "Animation" },
    { id: "speed", title: "Speed" },
  ],
  objects: [
    { id: "objects", title: "Object" },
    { id: "speed", title: "Speed" },
  ],
  keys: [
    { id: "keys", title: "Keyframes" },
    { id: "speed", title: "Speed" },
  ],
  cam: [
    { id: "cam", title: "Camera" },
    { id: "light", title: "Light" },
    { id: "speed", title: "Speed" },
    { id: "anim", title: "Animation" },
    { id: "adjust", title: "Adjust" },
  ],
  transition: [{ id: "transition", title: "Transition" }],
};

const Details = memo(function Details() {
  const { sound, text, cam, lights, keys, placed } = useEditableParts(),
    side = useStudio((s) => s.side),
    hasOpenFilmSelection = useOpenFilm((s) => s.selection.kind !== "none");
  const aiTab = useAiTabs();
  const has: Record<Group, boolean> = {
    across: true,
    openfilm: true,
    cam: cam || lights,
    transition: cam,
    adjustment: cam,
    sound,
    text,
    objects: placed,
    keys,
  };
  const explicitGroup = useStudio(resolveExplicitDetailsGroup),
    picked: Group = explicitGroup ?? (hasOpenFilmSelection ? "openfilm" : "cam"),
    group = has[picked] ? picked : (Object.keys(has) as Group[]).find((g) => has[g])!;
  const camTabs = cam ? GROUPS.cam : GROUPS.cam.filter((x) => x.id === "light");
  const list = group === "cam" ? camTabs : GROUPS[group],
    defaultTab = resolveDetailsDefaultTab(group, cam, lights),
    value = list.some((x) => x.id === side) ? side : defaultTab;
  const showCam =
    value !== "openfilm" &&
    value !== "sound" &&
    value !== "voiceChanger" &&
    value !== "audioSpeed" &&
    value !== "text" &&
    value !== "textAnim" &&
    value !== "objects" &&
    value !== "keys" &&
    value !== "transition" &&
    value !== "adjust" &&
    value !== "light" &&
    value !== "anim" &&
    value !== "speed";
  return (
    <aside
      aria-label="Details"
      className="font-md bg-background col-start-3 row-span-2 row-start-1 flex min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg in-data-cli-expanded:hidden in-data-review:hidden in-data-side-folded:hidden"
    >
      <Tabs.Root
        value={value}
        onValueChange={(v) => set({ side: v as SideTab })}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Tabs.List aria-label="Details" className={tabs}>
          <TabUnderline />
          {list.map((x) => (
            <Tabs.Tab key={x.id} value={x.id} {...aiTab(x.id, value)} className={tab}>
              {x.title}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={value} className={panel}>
          <TabStage
            activeKey={value}
            order={list.map((x) => x.id)}
            className="relative flex min-h-0 flex-1 flex-col"
          >
            {showCam ? (
              <Suspense fallback={null}>
                <CamPanel />
              </Suspense>
            ) : (
              <Suspense fallback={null}>
                {value === "openfilm" ? (
                  <OpenFilmDetails />
                ) : value === "sound" || value === "voiceChanger" || value === "audioSpeed" ? (
                  <SoundPanel
                    part="clip"
                    tab={
                      value === "voiceChanger"
                        ? "voice"
                        : value === "audioSpeed"
                          ? "speed"
                          : "basic"
                    }
                  />
                ) : value === "text" || value === "textAnim" ? (
                  <TextPanel part={value} />
                ) : value === "objects" ? (
                  <ObjectsPanel part="object" />
                ) : value === "keys" ? (
                  <KeyPanel />
                ) : value === "transition" ? (
                  <TransitionPanel />
                ) : value === "adjust" ? (
                  <AdjustPanel />
                ) : value === "light" ? (
                  <LightPanel />
                ) : value === "anim" ? (
                  <AnimPanel />
                ) : group === "cam" ? (
                  <SpeedPanel />
                ) : (
                  <BlockSpeedPanel group={group as BlockSpeedGroup} />
                )}
              </Suspense>
            )}
          </TabStage>
        </Tabs.Panel>
      </Tabs.Root>
    </aside>
  );
});

function AudioTab() {
  const side = useStudio((s) => s.side),
    part = side === "voiceChanger" || side === "sound" ? side : "audioSpeed";
  return (
    <>
      <Segmented
        label="Audio part"
        className="mx-3 mb-2"
        value={part}
        onChange={(v) => set({ side: v })}
        items={GROUPS.sound}
      />
      <TabStage
        activeKey={part}
        order={GROUPS.sound.map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          <SoundPanel
            tab={part === "voiceChanger" ? "voice" : part === "audioSpeed" ? "speed" : "basic"}
          />
        </Suspense>
      </TabStage>
    </>
  );
}

function TextTab() {
  const side = useStudio((s) => s.side),
    picked = useStudio((s) => s.textPicks.length > 0),
    part = side === "textAnim" || side === "text" ? side : "speed";
  return picked ? (
    <>
      <Segmented
        label="Text part"
        className="mx-3 mb-2"
        value={part}
        onChange={(v) => set({ side: v })}
        items={GROUPS.text}
      />
      <TabStage
        activeKey={part}
        order={GROUPS.text.map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          {part === "speed" ? <BlockSpeedPanel group="text" /> : <TextPanel part={part} />}
        </Suspense>
      </TabStage>
    </>
  ) : (
    <Suspense fallback={null}>
      <TextLibrary />
    </Suspense>
  );
}

function ObjectsTab() {
  const side = useStudio((s) => s.side),
    picked = useStudio((s) => Boolean(s.object)),
    part = side === "objects" ? "objects" : "speed";
  return picked ? (
    <>
      <Segmented
        label="Object part"
        className="mx-3 mb-2"
        value={part}
        onChange={(v) => set({ side: v })}
        items={GROUPS.objects}
      />
      <TabStage
        activeKey={part}
        order={GROUPS.objects.map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          {part === "speed" ? <BlockSpeedPanel group="objects" /> : <ObjectsPanel />}
        </Suspense>
      </TabStage>
    </>
  ) : (
    <ObjectsPanel />
  );
}

function KeysTab() {
  const side = useStudio((s) => s.side),
    picked = useStudio((s) => s.keyPicks.length > 0),
    part = side === "keys" ? "keys" : "speed";
  return picked ? (
    <>
      <Segmented
        label="Keyframe part"
        className="mx-3 mb-2"
        value={part}
        onChange={(v) => set({ side: v })}
        items={GROUPS.keys}
      />
      <TabStage
        activeKey={part}
        order={GROUPS.keys.map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          {part === "speed" ? <BlockSpeedPanel group="keys" /> : <KeyPanel />}
        </Suspense>
      </TabStage>
    </>
  ) : (
    <KeyPanel />
  );
}

function OpenFilmTab() {
  const side = useStudio((s) => s.side),
    picked = useOpenFilm((s) => s.selection.kind !== "none"),
    part = side === "openfilm" ? "openfilm" : "speed";
  return picked ? (
    <>
      <Segmented
        label="Overlay part"
        className="mx-3 mb-2"
        value={part}
        onChange={(v) => set({ side: v })}
        items={GROUPS.openfilm}
      />
      <TabStage
        activeKey={part}
        order={GROUPS.openfilm.map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          {part === "speed" ? <BlockSpeedPanel group="openfilm" /> : <OpenFilmDetails />}
        </Suspense>
      </TabStage>
    </>
  ) : (
    <OpenFilmLibrary />
  );
}

function CameraTab() {
  const cam = useStudio((s) => s.cam),
    lights = useStudio((s) => s.lights),
    across = useStudio((s) => resolveExplicitDetailsGroup(s) === "across");
  const camTabs = cam ? GROUPS.cam : GROUPS.cam.filter((x) => x.id === "light");
  const layer = useStudio((s) => s.layerPicks.length > 0);
  const side = useStudio((s) => s.side),
    part = layer
      ? side === "adjust"
        ? "adjust"
        : "speed"
      : camTabs.some((x) => x.id === side)
        ? side
        : cam
          ? "speed"
          : lights
            ? "light"
            : "cam";
  if (across) {
    return (
      <Suspense fallback={null}>
        <BlockSpeedPanel group="across" />
      </Suspense>
    );
  }
  return (
    <>
      {layer ? (
        <Segmented
          label="Adjustment part"
          className="mx-3 mb-2"
          value={part}
          onChange={(v) => set({ side: v })}
          items={GROUPS.adjustment}
        />
      ) : (
        camTabs.length > 1 && (
          <Segmented
            label="Camera part"
            className="mx-3 mb-2"
            value={part}
            onChange={(v) => set({ side: v })}
            items={camTabs}
          />
        )
      )}
      <TabStage
        activeKey={part}
        order={(layer ? GROUPS.adjustment : camTabs).map((x) => x.id)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Suspense fallback={null}>
          {part === "anim" ? (
            <AnimPanel />
          ) : part === "speed" ? (
            layer ? (
              <BlockSpeedPanel group="adjustment" />
            ) : (
              <SpeedPanel />
            )
          ) : part === "adjust" ? (
            <AdjustPanel library />
          ) : part === "light" ? (
            <LightPanel />
          ) : (
            <CamPanel />
          )}
        </Suspense>
      </TabStage>
    </>
  );
}

export const Side = memo(function Side({
  wide,
  desktop = true,
  lessonsLockW = null,
}: {
  wide: boolean;
  desktop?: boolean;
  lessonsLockW?: number | null;
}) {
  const { sound, text, cam, lights, keys, placed } = useEditableParts(),
    { open, check, asking } = useNoteCounts(),
    side = useStudio((s) => s.side),
    explicitGroup = useStudio(resolveExplicitDetailsGroup),
    hasOpenFilmSelection = useOpenFilm((s) => s.selection.kind !== "none");
  const notesTone = check > 0 ? "check" : asking > 0 ? "ai" : "open";
  const layer = useStudio((s) => s.layerPicks.length > 0),
    aiTab = useAiTabs();
  const tabListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (wide) return;
    const list = tabListRef.current;
    if (!list) return;
    const keepSelectedVisible = () => {
      list
        .querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    keepSelectedVisible();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(keepSelectedVisible);
    ro.observe(list);
    return () => ro.disconnect();
  }, [wide, side, sound, text, cam, lights, keys, placed]);
  if (wide) return <Details />;
  const editable = sound || text || cam || lights || keys || placed;
  const activeGroup: Group = explicitGroup ?? (hasOpenFilmSelection ? "openfilm" : "cam");
  const isAcross = activeGroup === "across";
  const raw = resolveNarrowTab(side, activeGroup);
  const shown =
    isCore(raw) ||
    raw === "objects" ||
    (raw === "sound"
      ? sound
      : raw === "text"
        ? text
        : raw === "keys"
          ? keys
          : raw === "cam"
            ? cam || lights || isAcross
            : cam);
  const value = shown ? raw : "notes";
  const sideOrder: SideTab[] = [
    "notes",
    "lessons",
    "sound",
    "ports",
    "cli",
    "film",
    "text",
    "openfilm",
    "objects",
    "keys",
    "transition",
    "cam",
  ];
  return (
    <aside
      aria-label="Side panels"
      className="font-md sideways:row-span-3 bg-background upright:flex-1 upright:rounded-none sideways:rounded-none col-start-2 row-span-2 row-start-1 flex min-h-0 min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg in-data-cli-expanded:col-[1/-1] in-data-cli-expanded:row-[1/-1] in-data-cli-side:row-span-3 in-data-lessons-focused:col-[1/-1] in-data-lessons-focused:row-[1/-1] in-data-review:hidden in-data-side-folded:hidden in-data-[cli-expanded=library]:hidden"
    >
      <Tabs.Root
        value={value}
        onValueChange={(v) => set({ side: v as SideTab })}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="bg-card flex-none">
          <Tabs.List
            ref={tabListRef}
            aria-label="Panels"
            onKeyDown={stopCliTabHotkeyPropagation}
            className={cn(
              tabs,
              "scroll-fade-x [scrollbar-width:none] overflow-x-auto overscroll-x-contain border-b-0 py-0.5",
              editable && "justify-between gap-2",
            )}
          >
            <TabUnderline
              key={value === "lessons" ? "lessons" : "other"}
              instant={value === "lessons"}
            />
            <Tabs.Tab
              value="notes"
              data-tone={notesTone}
              {...aiTab("notes", value)}
              className={cn(tab, coreTab)}
            >
              <MessageSquareText aria-hidden />
              Notes
              <NotesCount open={open} check={check} asking={asking} />
            </Tabs.Tab>
            <Tabs.Tab value="lessons" {...aiTab("lessons", value)} className={cn(tab, coreTab)}>
              <BookOpenText aria-hidden />
              Lessons
            </Tabs.Tab>
            <Tabs.Tab
              value="sound"
              {...aiTab("sound", value)}
              disabled={!sound}
              onPointerEnter={sound ? () => preloadSideTab("sound") : undefined}
              onFocus={sound ? () => preloadSideTab("sound") : undefined}
              className={tab}
            >
              Audio
            </Tabs.Tab>
            <Tabs.Tab value="ports" className={cn(tab, coreTab)}>
              <Network aria-hidden />
              Ports
            </Tabs.Tab>
            <Tabs.Tab
              value="cli"
              {...aiTab("cli", value)}
              data-cli-tab
              className={cn(tab, coreTab)}
            >
              <Terminal aria-hidden />
              CLI
            </Tabs.Tab>
            {(sound || text || placed || keys || cam || lights) && (
              <Separator orientation="vertical" className="mx-0.5 h-5 data-vertical:self-center" />
            )}
            <Tabs.Tab value="film" {...aiTab("film", value)} className={cn(tab, coreTab)}>
              <Clapperboard aria-hidden />
              Film
            </Tabs.Tab>
            <Tabs.Tab value="text" {...aiTab("text", value)} disabled={!text} className={tab}>
              Text
            </Tabs.Tab>
            <Tabs.Tab value="openfilm" {...aiTab("openfilm", value)} className={tab}>
              Effects
            </Tabs.Tab>
            <Tabs.Tab value="objects" {...aiTab("objects", value)} className={tab}>
              Objects
            </Tabs.Tab>
            <Tabs.Tab value="keys" {...aiTab("keys", value)} disabled={!keys} className={tab}>
              Keyframes
            </Tabs.Tab>
            <Tabs.Tab
              value="transition"
              {...aiTab("transition", value)}
              disabled={!cam}
              className={tab}
            >
              Transitions
            </Tabs.Tab>
            <Tabs.Tab
              value="cam"
              {...aiTab("cam", value, ["light", "speed", "adjust", "anim"])}
              disabled={!cam && !lights && !isAcross}
              className={tab}
            >
              {isAcross ? "Batch" : layer ? "Adjustment" : !cam && lights ? "Light" : "Camera"}
            </Tabs.Tab>
          </Tabs.List>
        </div>
        <Tabs.Panel
          value={value}
          onKeyDown={value === "cli" ? stopCliHotkeyPropagation : undefined}
          className={isCore(value) ? "flex min-h-0 flex-1 flex-col" : panel}
        >
          <TabStage
            activeKey={value}
            key={value === "lessons" ? "lessons" : "other"}
            order={sideOrder}
            className="relative flex min-h-0 flex-1 flex-col"
          >
            {value === "notes" ? (
              <NoteList composeDock />
            ) : value === "sound" && sound ? (
              <AudioTab />
            ) : value === "text" && text ? (
              <TextTab />
            ) : value === "objects" ? (
              <ObjectsTab />
            ) : value === "cam" && (cam || lights || isAcross) ? (
              <CameraTab />
            ) : value === "transition" && cam ? (
              <>
                <TransitionLibrary />
                <TransitionPanel />
              </>
            ) : value === "keys" && keys ? (
              <KeysTab />
            ) : value === "film" ? (
              <OwnPanel />
            ) : value === "openfilm" ? (
              <OpenFilmTab />
            ) : value === "cli" ? (
              <Suspense fallback={null}>
                <CliPanel />
              </Suspense>
            ) : value === "ports" ? (
              <PortsPanel />
            ) : (
              <LessonsPanel desktop={desktop} lockWidthPx={lessonsLockW} dock="end" />
            )}
          </TabStage>
        </Tabs.Panel>
      </Tabs.Root>
    </aside>
  );
});
