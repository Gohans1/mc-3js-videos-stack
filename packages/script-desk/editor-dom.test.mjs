import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";

import { build } from "vite";

import { CHROME_HYGIENE_ARGV, createWebViewProfile, removeProfileDir } from "../../scripts/webview-profile.ts";
import { openDesk } from "./store";

let files;
let server;
let page;
let desk;
let script;
let holdChange;
let profileDir;

beforeAll(async () => {
  const { output } = await build({
    root: import.meta.dir,
    configFile: false,
    logLevel: "silent",
    build: { write: false },
  });
  files = new Map(output.map((asset) => [`/${asset.fileName}`, asset]));
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/api/scripts") return Response.json(desk.list());
      const match = /^\/api\/scripts\/([^/]+)(\/change)?$/.exec(pathname);
      if (match && !match[2]) return Response.json(desk.get(match[1]));
      if (match && match[2]) {
        const { revision, change } = await request.json();
        if (holdChange) await holdChange;
        return Response.json(desk.change(match[1], change, revision));
      }
      const file = files.get(pathname === "/" ? "/index.html" : pathname);
      if (!file) return new Response(null, { status: 404 });
      if (pathname === "/")
        return new Response(
          String(file.source).replace(
            "<head>",
            `<head><script>
            window.deskTools = {};
            Object.defineProperty(document, "modelContext", { value: {
              async registerTool(tool) { window.deskTools[tool.name] = tool.execute; }
            } });
          </script>`,
          ),
          { headers: { "content-type": "text/html" } },
        );
      return new Response(file.type === "chunk" ? file.code : file.source, {
        headers: {
          "content-type": pathname.endsWith(".css") ? "text/css" : "application/javascript",
        },
      });
    },
  });
  profileDir = createWebViewProfile("script-desk-editor-dom-");
  page = new Bun.WebView({
    width: 1280,
    height: 800,
    backend: {
      type: "chrome",
      argv: [
        "--disable-gpu",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        ...CHROME_HYGIENE_ARGV,
      ],
    },
    dataStore: { directory: profileDir },
    console(type, ...args) {
      if (type === "warn" || type === "error") console[type](...args);
    },
  });
}, 45000);

afterAll(() => {
  try {
    page?.close();
  } catch {}
  page = undefined;
  try {
    Bun.WebView.closeAll?.();
  } catch {}
  try {
    server?.stop(true);
  } catch {}
  server = undefined;
  if (profileDir) {
    const dir = profileDir;
    profileDir = undefined;
    removeProfileDir(dir);
  }
});

beforeEach(async () => {
  desk = openDesk(":memory:");
  script = desk.create("Kịch bản thử", "Đoạn đầu.\n\nĐoạn sau.");
  holdChange = undefined;
  await page.navigate(server.url.href);
  await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await waitFor('document.querySelector("h1")?.textContent === "Kịch bản thử"');
});

afterEach(async () => {
  holdChange = undefined;
  try {
    await page?.evaluate("try { localStorage.clear(); } catch {}");
    await page?.cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    await page?.navigate("about:blank");
  } catch {}
  desk?.[Symbol.dispose]();
  desk = undefined;
});

async function waitFor(expression) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await page.evaluate(`Boolean(${expression})`)) return;
    await Bun.sleep(20);
  }
  const details = await page.evaluate(
    "({ agentError: document.body.dataset.agentError, text: document.body.innerText })",
  );
  throw new Error(`Timed out: ${expression}\n${JSON.stringify(details)}`);
}

const draftInput = 'document.querySelector("textarea.beat-input")';
const reloadButton = 'button[aria-label="Tải lại dữ liệu"]';
const button = (label) =>
  `[...document.querySelectorAll("button")].find((node) => node.textContent.trim() === ${JSON.stringify(label)})`;

test("the phone keyboard adds a line to a script draft and only the save button saves it", async () => {
  await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  expect(await page.evaluate('matchMedia("(hover: none) and (pointer: coarse)").matches')).toBe(
    true,
  );

  await page.click('button[aria-label="Sửa đoạn 1"]');
  await waitFor(`${draftInput} === document.activeElement`);
  await page.press("Enter");
  expect(await page.evaluate(`${draftInput}?.value`)).toBe("Đoạn đầu.\n");
  expect(await page.evaluate(`${draftInput}?.enterKeyHint`)).toBe("enter");
  await page.cdp("Input.insertText", { text: "Dòng mới." });
  expect(desk.get(script.id).beats[0].text).toBe("Đoạn đầu.");

  await page.click(".beat-edit button[type=submit]");
  await waitFor(`!${draftInput}`);
  expect(desk.get(script.id).beats[0].text).toBe("Đoạn đầu.\nDòng mới.");
});

test("desktop Shift+Enter adds a line and Enter saves a new script paragraph", async () => {
  await page.evaluate(`${button("Thêm đoạn")}.click()`);
  await waitFor(`${draftInput} === document.activeElement`);
  await page.cdp("Input.insertText", { text: "Đoạn mới." });
  const shiftEnter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 };
  await page.cdp("Input.dispatchKeyEvent", { ...shiftEnter, type: "keyDown", text: "\r" });
  await page.cdp("Input.dispatchKeyEvent", { ...shiftEnter, type: "keyUp" });
  await page.cdp("Input.insertText", { text: "Dòng mới." });
  await page.press("Enter");
  await waitFor(`!${draftInput}`);
  expect(desk.get(script.id).beats.at(-1).text).toBe("Đoạn mới.\nDòng mới.");
});

for (const target of ["beat", "script"]) {
  test(`keeps the editable draft when reload discovers the ${target} was removed`, async () => {
    await page.click('button[aria-label="Sửa đoạn 1"]');
    await waitFor(draftInput);
    await page.cdp("Input.insertText", { text: " Bản nháp đang sửa." });
    await waitFor(`${draftInput}?.value.endsWith(" Bản nháp đang sửa.")`);
    if (target === "beat")
      desk.change(
        script.id,
        { type: "remove", target: { kind: "beat", id: script.beats[0].id } },
        script.revision,
      );
    else desk.removeScript(script.id, script.revision);

    await page.click(reloadButton);
    await waitFor(`document.body.innerText.includes("đã bị xóa")`);

    expect(await page.evaluate(`${draftInput}?.value`)).toBe("Đoạn đầu. Bản nháp đang sửa.");
    expect(await page.evaluate(`Boolean(${button("Hủy")})`)).toBe(true);
  });
}

test("holds the submitted dialog until its save finishes", async () => {
  const save = Promise.withResolvers();
  holdChange = save.promise;
  try {
    await page.click('button[aria-label="Lưu mốc"]');
    await waitFor('document.querySelector("[role=dialog] input")');
    await page.click('[role="dialog"] input');
    await page.cdp("Input.insertText", { text: "Mốc thử" });
    await page.press("Enter");
    await waitFor('document.querySelector("[role=dialog] button[type=submit]")?.disabled');
    expect(
      await page.evaluate('document.querySelector("[role=dialog] input").matches(":disabled")'),
    ).toBe(true);
    await page.press("Escape");
    expect(await page.evaluate('document.querySelector("[role=dialog] input")?.value')).toBe(
      "Mốc thử",
    );
  } finally {
    save.resolve();
  }
  await waitFor('!document.querySelector("[role=dialog]")');
  expect(desk.get(script.id).snapshots[0].name).toBe("Mốc thử");
});

test("retains a newer agent proposal when an older reload response arrives", async () => {
  await waitFor("window.deskTools.propose_script_edit");
  await page.evaluate(`${button("Ghi chú")}.click()`);
  await page.evaluate(`(() => {
    const fetchOriginal = window.fetch;
    const gate = Promise.withResolvers();
    window.releaseReload = gate.resolve;
    window.fetch = async (input, options) => {
      if (input !== "/api/scripts/${script.id}" || options?.method) {
        return fetchOriginal(input, options);
      }
      window.fetch = fetchOriginal;
      const response = await fetchOriginal(input, options);
      window.reloadResponseHeld = true;
      await gate.promise;
      return response;
    };
  })()`);
  try {
    await page.click(reloadButton);
    await waitFor("window.reloadResponseHeld");
    await page.evaluate(
      `void window.deskTools.propose_script_edit(${JSON.stringify({
        beatId: script.beats[0].id,
        baseText: script.beats[0].text,
        text: "Đề xuất mới.",
        reason: "Thử tải lại",
      })}).catch((error) => { document.body.dataset.agentError = String(error); })`,
    );
    await waitFor('document.body.innerText.includes("Đề xuất mới.")');
  } finally {
    await page.evaluate("window.releaseReload()");
  }
  await waitFor(`!document.querySelector(${JSON.stringify(reloadButton)}).disabled`);
  expect(await page.evaluate('document.body.innerText.includes("Đề xuất mới.")')).toBe(true);
});

test("a new agent revision leaves a dirty draft visible after its beat is removed", async () => {
  await waitFor("window.deskTools.propose_script_edit");
  await page.click('button[aria-label="Sửa đoạn 1"]');
  await waitFor(draftInput);
  await page.cdp("Input.insertText", { text: " Chữ chưa lưu." });
  await waitFor(`${draftInput}?.value.endsWith(" Chữ chưa lưu.")`);
  desk.change(
    script.id,
    { type: "remove", target: { kind: "beat", id: script.beats[0].id } },
    script.revision,
  );
  await page.evaluate(
    `window.deskTools.propose_script_edit(${JSON.stringify({
      beatId: script.beats[1].id,
      baseText: script.beats[1].text,
      text: "Một đề xuất mới.",
    })})`,
  );
  expect(await page.evaluate(`${draftInput}?.value`)).toBe("Đoạn đầu. Chữ chưa lưu.");
  expect(await page.evaluate(`Boolean(${button("Hủy")})`)).toBe(true);
});

test("only one Script Desk action can start in a single event turn", async () => {
  const second = desk.create("Kịch bản thứ hai", "Nội dung hai.");
  desk.create("Kịch bản thứ ba", "Nội dung ba.");
  await page.click(reloadButton);
  await waitFor(
    'document.querySelector(".script-link[title=\'Kịch bản thứ ba\']")?.matches(":enabled")',
  );
  const requests = await page.evaluate(`(async () => {
    const original = window.fetch;
    const gate = Promise.withResolvers();
    const loads = [];
    window.fetch = async (input, options) => {
      loads.push(input);
      if (input === "/api/scripts/${second.id}") await gate.promise;
      return original(input, options);
    };
    try {
      document.querySelector(".script-link[title='Kịch bản thứ hai']").click();
      document.querySelector(".script-link[title='Kịch bản thứ ba']").click();
      return loads;
    } finally {
      gate.resolve();
      window.fetch = original;
    }
  })()`);
  expect(requests).toEqual([`/api/scripts/${second.id}`]);
  await waitFor('document.querySelector("h1")?.textContent === "Kịch bản thứ hai"');
});

async function highlightFirstWord() {
  await page.evaluate(`(() => {
    const text = document.querySelector("article .beat-text");
    const range = document.createRange();
    range.setStart(text.firstChild, 0);
    range.setEnd(text.firstChild, 4);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    text.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  })()`);
  await page.click('button[aria-label="Ghi chú phần bôi đen"]');
}

test("an unsent AI note and its excerpt survive beat navigation and closing the inspector", async () => {
  const textbox = 'textarea[name="note"]';
  await highlightFirstWord();
  await waitFor(`document.querySelector(${JSON.stringify(textbox)})`);
  await page.click(textbox);
  await page.cdp("Input.insertText", { text: "Ghi chú chưa gửi." });
  await page.evaluate(`${button("Đoạn 2")}.click()`);
  await page.evaluate(`${button("Đoạn 1")}.click()`);
  await page.click('button[aria-label="Ẩn chi tiết kịch bản"]');
  await page.click('button[aria-label="Hiện chi tiết kịch bản"]');
  await page.evaluate(`${button("Ghi chú")}.click()`);
  expect(await page.evaluate(`document.querySelector(${JSON.stringify(textbox)})?.value`)).toBe(
    "Ghi chú chưa gửi.",
  );
  expect(await page.evaluate('document.querySelector("blockquote.excerpt")?.textContent')).toBe(
    "Đoạn",
  );
  await page.evaluate(`${button("Lưu ghi chú")}.click()`);
  await waitFor('document.body.innerText.includes("Ghi chú chưa gửi.")');
  expect(desk.get(script.id).notes[0]).toMatchObject({
    beatId: script.beats[0].id,
    excerpt: "Đoạn",
    text: "Ghi chú chưa gửi.",
  });
});

test("clearing a stale excerpt retains the draft and saves it for the whole beat", async () => {
  const draft = "Sửa nội dung của cả đoạn này.";
  const input = "document.querySelector('textarea[name=\"note\"]')";
  await highlightFirstWord();
  await waitFor(input);
  await page.click('textarea[name="note"]');
  await page.cdp("Input.insertText", { text: draft });
  desk.change(
    script.id,
    { type: "edit", beatId: script.beats[0].id, text: "Nội dung mới." },
    script.revision,
  );
  await page.click(reloadButton);
  await waitFor('document.body.innerText.includes("Nội dung mới.")');
  await page.evaluate(`${button("Bỏ trích đoạn")}.click()`);
  expect(await page.evaluate(`${input}?.value`)).toBe(draft);
  await page.evaluate(`${button("Lưu ghi chú")}.click()`);
  await waitFor(`document.body.innerText.includes(${JSON.stringify(draft)})`);
  const note = desk.get(script.id).notes[0];
  expect(note?.text).toBe(draft);
  expect(note?.excerpt).toBeUndefined();
});

test("an externally removed beat leaves its unsent AI note available to copy", async () => {
  const draft = "Phần này vẫn cần AI xử lý.";
  const textbox = 'textarea[name="note"]';
  await page.evaluate(`${button("Ghi chú")}.click()`);
  await waitFor(`document.querySelector(${JSON.stringify(textbox)})`);
  await page.click(textbox);
  await page.cdp("Input.insertText", { text: draft });
  desk.change(
    script.id,
    { type: "remove", target: { kind: "beat", id: script.beats[0].id } },
    script.revision,
  );
  await page.click(reloadButton);
  const recovery =
    "document.querySelector(\"section[aria-label='Ghi chú chưa gửi của đoạn đã xóa']\")";
  await waitFor(`${recovery}?.textContent.includes(${JSON.stringify(draft)})`);
  expect(
    await page.evaluate(
      `Boolean(${recovery}?.querySelector("button[aria-label='Sao chép ghi chú chưa gửi']"))`,
    ),
  ).toBe(true);
  expect(desk.get(script.id).notes).toHaveLength(0);
});
