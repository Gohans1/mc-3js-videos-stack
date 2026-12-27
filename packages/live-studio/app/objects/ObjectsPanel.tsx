import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { Segmented } from "../components/inspector";
import { TabStage } from "../components/Motion";
import { SearchBox } from "../components/SearchBox";
import { matcher } from "../core/search";
import { AssetFolders } from "../sound/AssetFolders";
import { PropRows, usePropCatalog } from "./PropLibrary";

const KINDS = [
  { id: "film", title: "Film", folder: "src/props/" },
  { id: "global", title: "Global", folder: "vault/props/" },
] as const;
type Kind = (typeof KINDS)[number]["id"];
const CAP = 200;

export function ObjectsPanel({ side = false }: { side?: boolean }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("film");
  const [limit, setLimit] = useState(CAP);
  const props = usePropCatalog(true);
  const found = useMemo(() => {
    const hit = matcher(q);
    return {
      film: (props.data?.film ?? []).filter((x) => hit(x.id)),
      global: (props.data?.global ?? []).filter((x) => hit(x.id)),
    };
  }, [props.data, q]);
  const typed = q.trim() !== "";
  const meta = KINDS.find((k) => k.id === kind)!;
  const other = KINDS.find((k) => k.id !== kind)!;
  const total = props.data?.[kind].length;
  const pickKind = (next: Kind) => {
    setKind(next);
    setLimit(CAP);
  };
  return (
    <div
      data-arrow-scroll={!side || undefined}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3 px-3 pt-1 pb-3",
        side ? "overflow-hidden" : "scroll-fade overflow-auto overscroll-contain *:shrink-0",
      )}
    >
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
          items={KINDS.map((k) => ({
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
                  total === undefined ? "Search objects…" : `Search ${total} ${kind} props…`
                }
              />
            </div>
            <AssetFolders label="Open asset folders" ids={["props-project", "props-global"]} />
          </div>
          <TabStage
            activeKey={kind}
            order={KINDS.map((k) => k.id)}
            axis="y"
            distance={6}
            duration={150}
            className={cn("flex flex-col", side && "min-h-0 flex-1")}
          >
            <ul
              className={cn(
                "flex flex-col",
                side && "scroll-fade min-h-0 flex-1 overflow-y-auto overscroll-contain",
              )}
            >
              <PropRows entries={found[kind]} scope={kind} visible={limit} />
              {found[kind].length > limit && (
                <li className="py-2">
                  <Button variant="secondary" size="sm" onClick={() => setLimit(limit + CAP)}>
                    Show more
                  </Button>
                </li>
              )}
              {props.status === "error" && (
                <li role="status" className="text-muted-foreground flex items-center gap-2 py-2">
                  <span>Could not load props.</span>
                  <Button variant="secondary" size="sm" onClick={props.refresh}>
                    Retry
                  </Button>
                </li>
              )}
              {props.status === "loading" && (
                <li role="status" className="text-muted-foreground py-2">
                  Loading props…
                </li>
              )}
              {props.status === "ready" && !found[kind].length && (
                <li className="text-ui text-muted-foreground flex flex-col items-start gap-1.5 px-1 py-2">
                  {typed ? `No props match “${q.trim()}”` : `Add props to ${meta.folder}`}
                  {found[other.id].length > 0 && (
                    <Button variant="secondary" size="md" onClick={() => pickKind(other.id)}>
                      {found[other.id].length} in {other.title}
                    </Button>
                  )}
                </li>
              )}
            </ul>
          </TabStage>
        </div>
      </section>
    </div>
  );
}
