/**
 * The document's side of `blood/lib/dom`: applies steps, reports events, runs effects.
 *
 * The page's module exports `page_open() -> handle`, `page_event(handle, json) -> length of the
 * reply` and `page_reply(handle, out)`. Attributes with a meaning here:
 *   value            sets the field's value, and only when it differs, so the caret stays
 *   data-date        shows that moment in the page's language
 *   data-near        "left,top,bottom": puts a fixed element above that line, below without room
 *   data-mirror      follows the size and scroll of the text field after it
 *   data-focus       "trap" keeps focus inside and gives it back when the element goes; "menu" only
 *                    gives it back
 *   data-first       gets the focus when its data-focus element appears; else the first control does
 *
 * When the page's module fails, what is on the page stays, so that a text in a field can still be
 * copied, and `broken` is shown over it with the class `page-broken`.
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CONTROLS =
  'a[href],button:not(:disabled),input:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]';
const TEXT_FIELDS = "textarea,input";
const GAP = 8;
const TOUCH = matchMedia("(hover: none) and (pointer: coarse)");

/** An input method is writing, so the key belongs to it; Safari ends the writing before the key. */
const isWriting = (event) => event.isComposing || event.keyCode === 229;

export async function start(options) {
  try {
    await open(options);
  } catch (error) {
    showBroken(error, options.broken);
  }
}

function showBroken(error, words) {
  console.error(error);
  const note = document.createElement("p");
  note.className = "page-broken";
  note.setAttribute("role", "alert");
  note.textContent = words;
  document.body.append(note);
}

async function open({ wasm, root, broken, stored = [] }) {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(wasm), {});
  const nodes = new Map([[1, root]]);
  const ids = new WeakMap();
  const handlers = new Map();
  const calls = new Map();
  // The elements that ask for something that happens elsewhere, oldest first.
  const waiting = { away: new Set(), leave: new Set(), escape: new Set(), moved: new Set() };
  const page = instance.exports.page_open();
  let lastCall = 0;
  let applying = false;
  let dead = false;
  let scope;
  let ways = [];
  const dates = new Intl.DateTimeFormat(document.documentElement.lang, {
    dateStyle: "short",
    timeStyle: "short",
  });

  /** Tells the page and shows what it answers; true when the browser must not do its part. */
  function send(message) {
    if (dead) return false;
    let reply;
    applying = true;
    try {
      reply = answerTo(message);
      const focused = document.activeElement;
      const placed = new Set();
      for (const step of reply.steps) apply(step, placed);
      for (const node of placed) if (node.isConnected) place(node);
      moveFocus(focused);
    } catch (error) {
      dead = true;
      showBroken(error, broken);
      return false;
    } finally {
      applying = false;
    }
    for (const effect of reply.effects) run(effect);
    return reply.prevent;
  }

  function answerTo(message) {
    const { memory, blood_alloc, blood_free, page_event, page_reply } = instance.exports;
    const input = encoder.encode(JSON.stringify({ ...message, touch: TOUCH.matches }));
    const at = blood_alloc(input.length, 16) >>> 0;
    new Uint8Array(memory.buffer, at, input.length).set(input);
    const size = page_event(page, at, input.length) >>> 0;
    blood_free(at, input.length);
    if (!size) throw new Error(`The page did not understand ${JSON.stringify(message)}.`);
    const out = blood_alloc(size, 16) >>> 0;
    page_reply(page, out, size);
    const reply = JSON.parse(decoder.decode(new Uint8Array(memory.buffer, out, size)));
    blood_free(out, size);
    return reply;
  }

  function apply(step, placed) {
    const [kind, s] = Object.entries(step)[0];
    if (kind === "New") {
      const node = make(s);
      nodes.set(s.id, node);
      ids.set(node, s.id);
      for (let i = 0; i < s.attrs.length; i += 2) set(node, s.id, s.attrs[i], s.attrs[i + 1], placed);
      nodes.get(s.parent).insertBefore(node, nodes.get(s.before) ?? null);
      return;
    }
    const node = nodes.get(s.id);
    if (kind === "Move") nodes.get(s.parent).insertBefore(node, nodes.get(s.before) ?? null);
    else if (kind === "Words") node.data = s.words;
    else if (kind === "Set") set(node, s.id, s.name, s.value, placed);
    else if (kind === "Unset") unset(node, s.id, s.name);
    else drop(node);
  }

  function make({ tag, words }) {
    if (!tag) return document.createTextNode(words);
    if (tag !== "svg") return document.createElement(tag);
    const template = document.createElement("template");
    template.innerHTML = words;
    return template.content.firstChild;
  }

  function set(node, id, name, value, placed) {
    if (name.startsWith("on:")) listen(node, id, name.slice(3), value);
    else if (name === "value") {
      if (node.value !== value) node.value = value;
    } else {
      node.setAttribute(name, value);
      if (name === "data-date") node.textContent = dates.format(new Date(value));
      if (name === "data-near" || name === "data-mirror") placed.add(node);
    }
  }

  function unset(node, id, name) {
    if (!name.startsWith("on:")) return node.removeAttribute(name);
    const type = name.slice(3);
    handlers.get(id)?.set(type, undefined);
    waiting[type]?.delete(node);
  }

  function drop(node) {
    const id = ids.get(node);
    if (id) {
      nodes.delete(id);
      handlers.delete(id);
      for (const nodes of Object.values(waiting)) nodes.delete(node);
    }
    for (const kid of [...node.childNodes]) drop(kid);
    node.remove();
  }

  function listen(node, id, type, message) {
    let own = handlers.get(id);
    if (!own) handlers.set(id, (own = new Map()));
    const known = own.has(type);
    own.set(type, message);
    if (waiting[type]) return void waiting[type].add(node);
    if (known) return;
    node.addEventListener(type, (event) => {
      // The browser would load the page anew and lose what is written.
      if (type === "submit") event.preventDefault();
      const on = handlers.get(id)?.get(type);
      if (on !== undefined && send({ on, ...read(event, node) })) event.preventDefault();
    });
  }

  /** Tells the elements that wait for `type`; one that goes meanwhile is not told. */
  function tell(type, who = () => true) {
    for (const node of [...waiting[type]])
      if (waiting[type].has(node) && who(node)) send({ on: handlers.get(ids.get(node)).get(type) });
  }

  document.addEventListener("pointerdown", (event) => tell("away", (node) => !node.contains(event.target)), true);
  document.addEventListener("focusin", (event) => {
    if (!applying) tell("leave", (node) => !node.contains(event.target));
  });
  document.addEventListener("keydown", (event) => {
    if (isWriting(event)) return;
    if (event.key === "Tab" && scope?.dataset.focus === "trap") keepInside(event);
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const newest = [...waiting.escape].at(-1);
    if (newest) tell("escape", (node) => node === newest);
  });
  const moved = () => tell("moved");
  document.addEventListener("scroll", moved, true);
  window.addEventListener("resize", moved);

  function read(event, node) {
    const field = event.target.matches?.(TEXT_FIELDS) ? event.target : undefined;
    const out = {
      value: field?.value ?? "",
      key: event.key ?? "",
      shift: Boolean(event.shiftKey),
      command: Boolean(event.ctrlKey || event.metaKey),
      alt: Boolean(event.altKey),
      composing: isWriting(event),
      by_key: event.type === "click" && event.detail === 0,
      in_field: Boolean(field),
    };
    if (event.type === "submit")
      out.fields = [...new FormData(node)].map(([name, value]) => ({ name, value }));
    if (event.type === "pointerup" || event.type === "keyup")
      Object.assign(out, field ? pickedInField(field) : pickedInText(node));
    return out;
  }

  function moveFocus(before) {
    const now = [...root.querySelectorAll("[data-focus]")].at(-1);
    if (now === scope) return;
    if (!scope) ways = waysBack(before);
    scope = now;
    if (now) (now.querySelector("[data-first]") ?? controls(now)[0] ?? now).focus();
    else if (document.activeElement === document.body) ways.find((node) => node.isConnected && !node.matches(":disabled"))?.focus();
  }

  /** What had the focus, then what stands after it, then before: the first may be gone when the dialog closes. */
  function waysBack(before) {
    const page = controls(root).filter((node) => !node.closest("[data-focus]"));
    const at = page.indexOf(before);
    return at < 0 ? [before] : [...page.slice(at), ...page.slice(0, at).reverse()];
  }

  function keepInside(event) {
    const all = controls(scope);
    const at = all.indexOf(document.activeElement);
    const next = event.shiftKey ? (at <= 0 ? all.at(-1) : undefined) : at === all.length - 1 || at < 0 ? all[0] : undefined;
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  function run(effect) {
    if (effect === "Unselect") return void getSelection()?.removeAllRanges();
    const [kind, e] = Object.entries(effect)[0];
    if (kind === "Fetch") void ask(e);
    else if (kind === "Copy") void copy(e);
    else if (kind === "Keep") {
      if (e.value) localStorage.setItem(e.key, e.value);
      else localStorage.removeItem(e.key);
    } else if (kind === "Focus") {
      const node = document.querySelector(e.selector);
      node?.focus({ preventScroll: !e.scroll });
      if (e.caret != null) node?.setSelectionRange(e.caret, e.caret);
    } else if (kind === "ScrollTop") {
      for (const node of document.querySelectorAll(e.selector)) node.scrollTo(0, 0);
      window.scrollTo(0, 0);
    } else if (kind === "Offer") offer(e);
    else {
      const call = calls.get(e.call);
      calls.delete(e.call);
      if (kind === "Answer") call?.resolve(JSON.parse(e.json));
      else call?.reject(new Error(e.why));
    }
  }

  async function ask({ path, json, on }) {
    let status = 0;
    let body = "";
    try {
      const response = await window.fetch(
        path,
        json == null
          ? undefined
          : { method: "POST", headers: { "Content-Type": "application/json" }, body: json },
      );
      body = await response.text();
      status = response.status;
    } catch (error) {
      body = error.message;
    }
    send({ on, status, body });
  }

  async function copy({ text, on }) {
    try {
      await navigator.clipboard.writeText(text);
      send({ on, status: 200 });
    } catch (error) {
      send({ on, status: 0, body: error.message });
    }
  }

  function offer({ name, about, schema, reads_only, on }) {
    void document.modelContext
      ?.registerTool({
        name,
        description: about,
        inputSchema: JSON.parse(schema),
        annotations: { readOnlyHint: reads_only, untrustedContentHint: true },
        execute: (input) =>
          new Promise((resolve, reject) => {
            calls.set(++lastCall, { resolve, reject });
            send({ on, call: lastCall, body: JSON.stringify(input ?? {}) });
          }),
      })
      ?.catch((error) => console.warn(`The page could not offer ${name}.`, error));
  }

  if (document.modelContext) (await import("./controls.js")).offerControls(document.modelContext);
  send({
    on: "start",
    fields: [
      ...stored.map((key) => ({ name: key, value: localStorage.getItem(key) ?? "" })),
      { name: "agents", value: document.modelContext ? "yes" : "" },
    ],
  });
}

const controls = (node) =>
  [...node.querySelectorAll(CONTROLS)].filter((control) => control.getClientRects().length > 0);

function place(node) {
  if (node.dataset.near === undefined) return follow(node, node.nextElementSibling);
  const [left, top, bottom] = node.dataset.near.split(",").map(Number);
  const above = top - node.offsetHeight - GAP;
  const y = above >= GAP ? above : bottom + GAP;
  const fit = (at, room, size) => `${Math.max(GAP, Math.min(at, room - size - GAP))}px`;
  node.style.left = fit(left, window.innerWidth, node.offsetWidth);
  node.style.top = fit(y, window.innerHeight, node.offsetHeight);
}

function follow(layer, field) {
  const scroll = () => {
    layer.scrollTop = field.scrollTop;
    layer.scrollLeft = field.scrollLeft;
  };
  new ResizeObserver(() => {
    layer.style.width = `${field.clientWidth}px`;
    layer.style.height = `${field.clientHeight}px`;
    scroll();
  }).observe(field);
  field.addEventListener("scroll", scroll);
}

const lineOf = ({ left, top, bottom }) => ({ left, top, bottom });

function pickedInText(node) {
  const selection = getSelection();
  if (!selection?.rangeCount) return {};
  if (selection.isCollapsed) return { collapsed: true };
  const range = selection.getRangeAt(0);
  if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return {};
  const text = range.toString();
  const line = [...range.getClientRects()].find((rect) => rect.width > 0);
  if (!line) return {};
  const before = range.cloneRange();
  before.selectNodeContents(node);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { picked: { start, end: start + text.length, text, ...lineOf(line) } };
}

// A text field does not tell where its text stands; the mirror under it does.
function pickedInField(field) {
  const { selectionStart: start, selectionEnd: end, previousElementSibling: layer } = field;
  if (start === end) return { collapsed: true };
  if (layer?.dataset.mirror === undefined) return {};
  const texts = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const clip = layer.getBoundingClientRect();
  let offset = 0;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const next = offset + node.data.length;
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end > offset && end <= next) {
      range.setEnd(node, end - offset);
      const line = [...range.getClientRects()].find(
        (rect) => rect.width > 0 && rect.bottom > clip.top && rect.top < clip.bottom,
      );
      return line
        ? { picked: { start, end, text: field.value.slice(start, end), ...lineOf(line) } }
        : {};
    }
    offset = next;
  }
  return {};
}
