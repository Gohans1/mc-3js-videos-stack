import { setupTagTemplates } from "./tag-templates.js";

const byId = (id) => document.getElementById(id);
const voice = byId("voice");
const script = byId("script");
const generate = byId("generate");
const status = byId("status");
const voiceStatus = byId("voice-status");
const reload = byId("reload-voices");
const check = byId("check");
const recordings = byId("recordings");
const recordingStatus = byId("recording-status");
const reloadRecordings = byId("reload-recordings");
const pendingKey = "genvoice-mobile:pending";
const voiceKey = "genvoice-mobile:voice";
const recordingIds = new Set();
const dateFormat = new Intl.DateTimeFormat("vi", { dateStyle: "short", timeStyle: "short" });

let phase = "idle";
let pending = readRun(pendingKey);

function readPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readRun(key) {
  const id = readPreference(key);
  return /^mobile_[a-f0-9]{32}$/.test(id) ? id : null;
}

function remember(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

function setPending(id) {
  pending = id;
  remember(pendingKey, id);
}

function updateForm() {
  const busy = phase === "submitting" || phase === "observing";
  generate.textContent = busy ? "Đang tạo giọng…" : "Tạo giọng";
  generate.disabled = phase !== "idle" || !voice.value || voice.disabled || !script.value.trim();
  check.hidden = phase !== "paused";
}

function setPhase(value, message, error = false) {
  phase = value;
  status.textContent = message;
  status.toggleAttribute("data-error", error);
  updateForm();
}

async function api(path, init, timeout = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function loadVoices() {
  voice.disabled = true;
  reload.hidden = true;
  voiceStatus.textContent = "";
  voice.replaceChildren(new Option("Đang tải giọng…", ""));
  updateForm();
  try {
    const { voices } = await api("api/voices", undefined, 50_000);
    for (const { key, name, provider } of voices) {
      const label = provider === "elevenlabs" ? name : `${name} · ${provider}`;
      voice.add(new Option(label, key));
    }
    voice.remove(0);
    const saved = readPreference(voiceKey);
    if (voices.some(({ key }) => key === saved)) voice.value = saved;
    voice.disabled = false;
  } catch (error) {
    voice.replaceChildren(new Option("Chưa có danh sách giọng", ""));
    voiceStatus.textContent = error.status ? error.message : "Mất kết nối khi tải danh sách giọng.";
    reload.hidden = false;
  }
  updateForm();
}

function addRecording({ id, name, text, createdAt }, newest = false) {
  if (recordingIds.has(id)) return;
  const card = byId("recording-card").content.firstElementChild.cloneNode(true);
  card.querySelector("strong").textContent = name;
  card.querySelector(".recording-text").textContent = text;
  const time = card.querySelector("time");
  time.dateTime = createdAt;
  time.textContent = dateFormat.format(new Date(createdAt));
  const audio = card.querySelector("audio");
  audio.src = `api/runs/${id}/audio`;
  audio.setAttribute("aria-label", `Nghe bản thu ${name}, ${time.textContent}`);
  card.querySelector("a").href = `api/runs/${id}/audio?download`;
  if (newest) recordings.prepend(card);
  else recordings.append(card);
  recordingIds.add(id);
}

async function loadRecordings() {
  reloadRecordings.hidden = true;
  recordingStatus.textContent = "Đang tải bản thu…";
  try {
    const data = await api("api/runs");
    for (const recording of data.recordings) addRecording(recording);
    recordingStatus.textContent = recordingIds.size ? "" : "Chưa có bản thu.";
  } catch {
    recordingStatus.textContent = "Chưa tải được danh sách bản thu.";
    reloadRecordings.hidden = false;
  }
}

async function observe(id) {
  setPhase("observing", "Đang chờ GenVoice xử lý…");
  const started = Date.now();
  while (Date.now() - started < 230_000) {
    try {
      const job = await api(`api/runs/${id}`);
      if (job.status === "completed") {
        addRecording(job, true);
        if (reloadRecordings.hidden) recordingStatus.textContent = "";
        setPending(null);
        setPhase("idle", "Đã lưu vào kho giọng dùng chung.");
        return;
      }
      if (job.status === "failed") {
        setPending(null);
        setPhase("idle", job.error || "GenVoice chưa tạo được bản thu.", true);
        return;
      }
    } catch (error) {
      if (error.status === 410 || (error.status === 404 && Date.now() - started >= 55_000)) {
        setPending(null);
        setPhase("idle", error.message, true);
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  setPhase("paused", "Chưa lấy được kết quả. Bấm kiểm tra lại để tiếp tục chờ.", true);
}

byId("voice-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (generate.disabled) return;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const runId = `mobile_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  setPending(runId);
  setPhase("submitting", "Đang gửi nội dung đến GenVoice…");
  try {
    await api(
      "api/runs",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId, voice: voice.value, text: script.value }),
      },
      55_000,
    );
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      setPending(null);
      setPhase("idle", error.message, true);
      return;
    }
  }
  await observe(runId);
});

script.addEventListener("input", updateForm);
voice.addEventListener("change", () => remember(voiceKey, voice.value));
reload.addEventListener("click", loadVoices);
reloadRecordings.addEventListener("click", loadRecordings);
check.addEventListener("click", () => observe(pending));
setupTagTemplates(script);
void loadVoices();
void loadRecordings();
if (pending) void observe(pending);
