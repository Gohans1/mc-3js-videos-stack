import "@ui-sdk/web/dialog";

const storageKey = "genvoice-mobile:audio-tag-templates";
const snippetPattern = /^(?:\[[ \t]*[^[\]\s][^[\]\r\n]*\][ \t]*)+$/u;

function loadTemplates() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) {
      return saved.filter(
        (entry) =>
          typeof entry?.id === "string" &&
          typeof entry.name === "string" &&
          typeof entry.snippet === "string" &&
          snippetPattern.test(entry.snippet),
      );
    }
  } catch {
    return [];
  }
  return [];
}

export function setupTagTemplates(script) {
  const byId = (id) => document.getElementById(id);
  const dialog = byId("tag-dialog");
  const panel = byId("tag-panel");
  const form = byId("tag-form");
  const heading = byId("tag-form-title");
  const name = byId("tag-name");
  const snippet = byId("tag-snippet");
  const cancel = byId("cancel-tag-edit");
  const list = byId("tag-list");
  const empty = byId("tag-empty");
  const status = byId("tag-status");
  const row = byId("tag-row").content.firstElementChild;
  let templates = loadTemplates();
  let editingId = null;

  function message(text, error = false) {
    status.textContent = text;
    status.toggleAttribute("data-error", error);
  }

  function persist(next) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      message("Trình duyệt chưa lưu được mẫu.", true);
      return false;
    }
    templates = next;
    render();
    return true;
  }

  function edit(template = null) {
    editingId = template?.id ?? null;
    heading.textContent = template ? "Sửa mẫu" : "Thêm mẫu";
    name.value = template?.name ?? "";
    snippet.value = template?.snippet ?? "";
    cancel.hidden = !template;
    message("");
  }

  function insert(text) {
    const start = script.selectionStart;
    const end = script.selectionEnd;
    const before = script.value.slice(0, start);
    const after = script.value.slice(end);
    const addition = `${/\S$/.test(before) ? " " : ""}${text}${/^\S/.test(after) ? " " : ""}`;
    if (before.length + addition.length + after.length > script.maxLength) {
      message("Đã vượt giới hạn 5.000 ký tự của ô nội dung.", true);
      return;
    }
    script.setRangeText(addition, start, end, "end");
    script.dispatchEvent(new Event("input", { bubbles: true }));
    panel.setAttribute("final-focus", "#script");
    dialog.open = false;
  }

  function render() {
    empty.hidden = templates.length > 0;
    list.replaceChildren(
      ...templates.map((template) => {
        const item = row.cloneNode(true);
        item.querySelector("strong").textContent = template.name;
        item.querySelector("code").textContent = template.snippet;
        const insertButton = item.querySelector('[data-action="insert"]');
        const editButton = item.querySelector('[data-action="edit"]');
        const deleteButton = item.querySelector('[data-action="delete"]');
        insertButton.setAttribute("aria-label", `Chèn ${template.name}`);
        editButton.setAttribute("aria-label", `Sửa ${template.name}`);
        deleteButton.setAttribute("aria-label", `Xoá ${template.name}`);
        insertButton.addEventListener("click", () => insert(template.snippet));
        editButton.addEventListener("click", () => {
          edit(template);
          name.focus();
        });
        deleteButton.addEventListener("click", () => {
          if (!persist(templates.filter(({ id }) => id !== template.id))) return;
          if (editingId === template.id) edit();
          name.focus();
          message("Đã xoá mẫu.");
        });
        return item;
      }),
    );
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const label = name.value.trim();
    const text = snippet.value.trim();
    if (!label || !snippetPattern.test(text)) {
      message("Nhập tên và một hoặc nhiều tag trong ngoặc vuông, ví dụ [laughs].", true);
      (label ? snippet : name).focus();
      return;
    }
    const template = {
      id: editingId ?? crypto.getRandomValues(new Uint32Array(4)).join("-"),
      name: label,
      snippet: text,
    };
    const next = editingId
      ? templates.map((entry) => (entry.id === editingId ? template : entry))
      : [...templates, template];
    if (!persist(next)) return;
    edit();
    message("Đã lưu mẫu.");
  });
  cancel.addEventListener("click", () => {
    edit();
    name.focus();
  });
  dialog.addEventListener("openchange", (event) => {
    if (!event.detail.value) return;
    panel.removeAttribute("final-focus");
    templates = loadTemplates();
    edit();
    render();
  });
  render();
}
