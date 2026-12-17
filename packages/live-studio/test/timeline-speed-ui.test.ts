import assert from "node:assert/strict";
import { afterAll, beforeAll, describe, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";

import {
  CLEAR_PICKS,
  resolveDetailsDefaultTab,
  resolveDetailsGroup,
  resolveExplicitDetailsGroup,
  resolveNarrowTab,
  type SelectionAction,
  type SelectionFields,
  type Side,
  transitionSelection,
} from "../app/core/selection.ts";
import {
  ContextEaseStrip,
  ContextSpeedSection,
  FREEZE_PRESETS,
  SPEED_PRESETS,
} from "../app/timeline/ContextSpeedSection.tsx";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const DIRTY: SelectionFields & { side: Side } = {
  freezePick: 2,
  layerPicks: ["layer-a"],
  camKey: 1,
  camPicks: [1, 2],
  shotPick: 0,
  shotPicks: [0, 1],
  clips: [{ list: "sfx", i: 0 }],
  clip: { list: "sfx", i: 0 },
  keyPicks: [{ f: 0, path: ["torch", "keys"], i: 0 }],
  textPicks: [3],
  object: "torch",
  side: "notes",
};

const applyPick = (state: SelectionFields & { side: Side }, action: SelectionAction) => ({
  ...state,
  ...transitionSelection(action, state.side),
});

describe("transitionSelection default Speed tab", () => {
  test("routes camera shots, keyframes, multi-select, and freezes to speed by default", () => {
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2 }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "camKey", index: 1 }).side, "speed");
    assert.equal(
      applyPick(DIRTY, { kind: "camKeys", indices: [1, 2], shots: [0, 1] }).side,
      "speed",
    );
    assert.equal(applyPick(DIRTY, { kind: "freeze", index: 0 }).side, "speed");
  });

  test("preserves explicit side overrides on shot, keys, and adjustTarget", () => {
    assert.equal(
      applyPick(DIRTY, { kind: "shot", index: 2, side: "transition" }).side,
      "transition",
    );
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2, side: "anim" }).side, "anim");
    assert.equal(applyPick(DIRTY, { kind: "shot", index: 2, side: "cam" }).side, "cam");
    assert.equal(applyPick(DIRTY, { kind: "adjustTarget", target: "layer-a" }).side, "adjust");
    assert.equal(applyPick(DIRTY, { kind: "adjustTarget", target: 1 }).side, "adjust");
    assert.equal(
      applyPick(DIRTY, {
        kind: "keys",
        refs: [{ f: 0, path: ["HeroCube", "keys"], i: 0 }],
        ownObject: "HeroCube",
        side: "objects",
      }).side,
      "objects",
    );
  });

  test("routes single and multi audio clips to audioSpeed", () => {
    const c0 = { list: "sfx" as const, i: 0 };
    const c1 = { list: "beds" as const, i: 1 };
    assert.equal(applyPick(DIRTY, { kind: "clips", clips: [c0] }).side, "audioSpeed");
    assert.equal(applyPick(DIRTY, { kind: "clips", clips: [c0, c1] }).side, "audioSpeed");
  });

  test("routes layers, text, keys, and objects to speed", () => {
    const keyRef = { f: 0, path: ["lamp", "keys"], i: 0 };
    assert.equal(applyPick(DIRTY, { kind: "layers", ids: ["adj-1"] }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "text", indices: [0] }).side, "speed");
    assert.equal(
      applyPick(DIRTY, { kind: "keys", refs: [keyRef], ownObject: "lamp" }).side,
      "speed",
    );
    assert.equal(applyPick(DIRTY, { kind: "keys", refs: [keyRef], ownObject: null }).side, "speed");
    assert.equal(applyPick(DIRTY, { kind: "object", name: "chest" }).side, "speed");
  });

  test("routes across selections to audioSpeed ONLY when audio is the sole non-empty bucket", () => {
    const c0 = { list: "sfx" as const, i: 0 };
    const k0 = { f: 0, path: ["Hero", "keys"], i: 0 };
    const audioOnly = applyPick(DIRTY, {
      kind: "across",
      layers: [],
      text: [],
      shots: [],
      cam: [],
      keys: [],
      clips: [c0],
    });
    assert.equal(audioOnly.side, "audioSpeed");

    for (const action of [
      { kind: "across", layers: [], text: [0], shots: [], cam: [], keys: [], clips: [c0] },
      { kind: "across", layers: ["l1"], text: [], shots: [], cam: [], keys: [], clips: [c0] },
      { kind: "across", layers: [], text: [], shots: [], cam: [], keys: [k0], clips: [c0] },
      { kind: "across", layers: [], text: [0], shots: [], cam: [2], keys: [], clips: [c0] },
    ] as const) {
      assert.equal(applyPick(DIRTY, action).side, "speed");
    }
  });
});

describe("Side details group, narrow layout, and default tab resolution", () => {
  test("resolves openfilm group when openfilm item is selected even with side=speed", () => {
    assert.equal(resolveDetailsGroup({ ...CLEAR_PICKS, side: "speed" }, true), "openfilm");
    assert.equal(resolveExplicitDetailsGroup({ ...CLEAR_PICKS, side: "speed" }), null);
    assert.equal(resolveExplicitDetailsGroup({ ...CLEAR_PICKS, side: "openfilm" }), "openfilm");
  });

  test("resolves narrow-mode tab for side=speed across all track groups without misrouting to camera", () => {
    assert.equal(resolveNarrowTab("speed", "text"), "text");
    assert.equal(resolveNarrowTab("speed", "objects"), "objects");
    assert.equal(resolveNarrowTab("speed", "keys"), "keys");
    assert.equal(resolveNarrowTab("speed", "openfilm"), "openfilm");
    assert.equal(resolveNarrowTab("speed", "adjustment"), "cam");
    assert.equal(resolveNarrowTab("speed", "across"), "cam");
    assert.equal(resolveNarrowTab("speed", "cam"), "cam");
    assert.equal(resolveNarrowTab("audioSpeed", "sound"), "sound");
    assert.equal(resolveNarrowTab("text", "text"), "text");
  });

  test("resolves multi-track selection to across group with speed default tab", () => {
    const group = resolveDetailsGroup(
      {
        ...CLEAR_PICKS,
        clips: [{ list: "sfx", i: 0 }],
        textPicks: [1],
        side: "speed",
      },
      false,
    );
    assert.equal(group, "across");
    assert.equal(resolveDetailsDefaultTab("across", true, true), "speed");
  });

  test("gives explicit timeline picks priority over stale openfilm selection", () => {
    assert.equal(resolveDetailsGroup({ ...CLEAR_PICKS, shotPick: 1, side: "speed" }, true), "cam");
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, layerPicks: ["l1"], side: "speed" }, true),
      "adjustment",
    );
    assert.equal(
      resolveDetailsGroup(
        { ...CLEAR_PICKS, clips: [{ list: "sfx", i: 0 }], side: "audioSpeed" },
        true,
      ),
      "sound",
    );
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, textPicks: [0], side: "speed" }, true),
      "text",
    );
    assert.equal(
      resolveDetailsGroup({ ...CLEAR_PICKS, object: "lamp", side: "speed" }, true),
      "objects",
    );
    assert.equal(
      resolveDetailsGroup(
        { ...CLEAR_PICKS, keyPicks: [{ f: 0, path: ["a"], i: 0 }], side: "speed" },
        true,
      ),
      "keys",
    );
  });

  test("defaults inspector tabs to speed/audioSpeed for every track group", () => {
    assert.equal(resolveDetailsDefaultTab("sound", true, true), "audioSpeed");
    assert.equal(resolveDetailsDefaultTab("cam", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("cam", false, true), "light");
    assert.equal(resolveDetailsDefaultTab("text", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("adjustment", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("openfilm", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("objects", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("keys", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("across", true, true), "speed");
    assert.equal(resolveDetailsDefaultTab("transition", true, true), "transition");
  });
});

describe("ContextSpeedSection and ContextEaseStrip rendering", () => {
  test("renders speed presets, active readout, duration preview, badge, and unlock action", () => {
    const html = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Shot speed",
        value: 1.5,
        badge: "Curve",
        durationPreview: { from: 1.6, to: 1.07 },
        statusNote: "Camera track is locked",
        statusAction: { label: "Unlock Camera track", onClick: () => {} },
        disabled: true,
        onCommit: () => {},
      }),
    );
    assert.match(html, /Shot speed/);
    assert.match(html, /1\.50x/);
    assert.match(html, /Curve/);
    assert.match(html, /1\.60s → 1\.07s/);
    assert.match(html, /Unlock Camera track/);
    for (const preset of SPEED_PRESETS) {
      assert.match(html, new RegExp(`${preset}x`));
    }
  });

  test("renders batch mode Set/Scale and Ripple toggles when enabled", () => {
    const html = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Clip speed (3)",
        value: 1,
        mode: "scale",
        onModeChange: () => {},
        ripple: true,
        onRippleChange: () => {},
        onCommit: () => {},
      }),
    );
    assert.match(html, /Set/);
    assert.match(html, /Scale ×/);
    assert.match(html, /Ripple/);
    assert.match(html, /×1\.5/);
  });

  test("renders freeze presets and ease strip cleanly", () => {
    const freezeHtml = renderToStaticMarkup(
      createElement(ContextSpeedSection, {
        label: "Freeze duration",
        value: 0.5,
        min: 1 / 30,
        max: 30,
        step: 0.05,
        unit: "s",
        presets: FREEZE_PRESETS,
        resetValue: 1,
        resetLabel: "1s",
        onCommit: () => {},
      }),
    );
    assert.match(freezeHtml, /Freeze duration/);
    for (const preset of FREEZE_PRESETS) {
      assert.match(freezeHtml, new RegExp(`${preset}s`));
    }

    const easeHtml = renderToStaticMarkup(
      createElement(ContextEaseStrip, {
        value: "smooth",
        onPick: () => {},
      }),
    );
    assert.match(easeHtml, /Linear/);
    assert.match(easeHtml, /Smooth/);
    assert.match(easeHtml, /Ease In/);
    assert.match(easeHtml, /Ease Out/);
  });
});

describe("ContextSpeedSection interactive keyboard behavior", () => {
  let server: { stop: () => void; url: URL } | undefined;
  let page:
    | {
        navigate: (url: string) => Promise<void>;
        evaluate: (code: string) => Promise<unknown>;
        close: () => void;
      }
    | undefined;

  beforeAll(async () => {
    const componentPath = fileURLToPath(
      new URL("../app/timeline/ContextSpeedSection.tsx", import.meta.url),
    );
    const entrySource = `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { ContextSpeedSection } from ${JSON.stringify(componentPath)};

      window.__commits = [];
      window.__cancels = 0;

      function App() {
        const [val, setVal] = useState(1);
        const [mode, setMode] = useState("set");
        return (
          <ContextSpeedSection
            label="Clip speed"
            value={val}
            mode={mode}
            onModeChange={setMode}
            onCommit={(v) => {
              window.__commits.push(v);
              setVal(v);
            }}
            onCancel={() => {
              window.__cancels += 1;
            }}
          />
        );
      }

      createRoot(document.getElementById("root")).render(<App />);
    `;
    const entryPath = fileURLToPath(new URL("./__context-speed-fixture.tsx", import.meta.url));
    const bundle = await Bun.build({
      entrypoints: [entryPath],
      files: { [entryPath]: entrySource },
      target: "browser",
    });
    if (!bundle.success) {
      throw new Error(bundle.logs.map((l) => l.message).join("\n"));
    }
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: {
        "/": new Response(
          `<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>`,
          { headers: { "Content-Type": "text/html" } },
        ),
        "/app.js": new Response(bundle.outputs[0], {
          headers: { "Content-Type": "text/javascript" },
        }),
      },
    });
    page = await createSwiftShaderWebView({ width: 480, height: 320 });
    await page.navigate(server.url.href);
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (await page.evaluate(`Boolean(document.querySelector('[aria-label="Clip speed value"]'))`)) {
        break;
      }
      await Bun.sleep(20);
    }
  }, 30000);

  afterAll(() => {
    page?.close();
    server?.stop();
  });

  test("Enter commits strictly once without double-commit on blur, and Escape cancels without committing", async () => {
    const res = (await page!.evaluate(`(async () => {
      const input = document.querySelector('[aria-label="Clip speed value"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const tick = () => new Promise((r) => setTimeout(r, 20));

      input.focus();
      await tick();
      input.blur();
      await tick();
      const afterUntouchedBlur = { commits: [...window.__commits], cancels: window.__cancels };

      input.focus();
      await tick();
      setter.call(input, '2.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      const afterEnter = { commits: [...window.__commits], cancels: window.__cancels, value: input.value };

      input.focus();
      await tick();
      setter.call(input, '7.5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      const afterEscape = { commits: [...window.__commits], cancels: window.__cancels, value: input.value };

      const scaleBtn = Array.from(document.querySelectorAll('[role="radio"]')).find((el) => el.textContent.includes('Scale'));
      input.focus();
      await tick();
      setter.call(input, '9.1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      scaleBtn.dispatchEvent(md);
      if (!md.defaultPrevented) input.blur();
      scaleBtn.click();
      await tick();
      const afterModeSwitch = { commits: [...window.__commits], value: input.value, mdPrevented: md.defaultPrevented };

      return { afterUntouchedBlur, afterEnter, afterEscape, afterModeSwitch };
    })()`)) as {
      afterUntouchedBlur: { commits: number[]; cancels: number };
      afterEnter: { commits: number[]; cancels: number; value: string };
      afterEscape: { commits: number[]; cancels: number; value: string };
      afterModeSwitch: { commits: number[]; value: string; mdPrevented: boolean };
    };

    assert.deepEqual(res.afterUntouchedBlur.commits, []);
    assert.equal(res.afterUntouchedBlur.cancels, 0);
    assert.deepEqual(res.afterEnter.commits, [2.5]);
    assert.equal(res.afterEnter.cancels, 0);
    assert.deepEqual(res.afterEscape.commits, [2.5]);
    assert.equal(res.afterEscape.cancels, 1);
    assert.equal(res.afterEscape.value, "2.50");
    assert.equal(res.afterModeSwitch.mdPrevented, true);
    assert.deepEqual(res.afterModeSwitch.commits, [2.5]);
    assert.equal(res.afterModeSwitch.value, "2.50");
  });
});
