// Measures a Windows app from the outside: DXGI Desktop Duplication for what is on screen,
// SendInput for input, a job object for its processes. No admin rights. Plan on stdin, JSON lines out.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <endpointvolume.h>
#include <mmdeviceapi.h>
#include <mmsystem.h>
#include <pdh.h>
#include <pdhmsg.h>
#include <psapi.h>

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Box { int x, y, w, h; };
struct Image { int w = 0, h = 0; std::vector<uint8_t> px; };

static HANDLE job;
static HWND window;
static int wantW = 1600, wantH = 900;
static LARGE_INTEGER freq;
static ID3D11Device* device;
static ID3D11DeviceContext* context;
static IDXGIOutputDuplication* duplication;
static ID3D11Texture2D* latest;
static ID3D11Texture2D* staging;
static int stagingW, stagingH;
static LONGLONG latestPresent;
static RECT output;
static POINT cursorBefore, cursorSet;
static bool moved;
static LONGLONG inputAt, launchAt;
static DWORD ownInputTick;

// True when the last keyboard or mouse input was not one this probe injected.
static bool someoneElse() {
  LASTINPUTINFO last{sizeof(LASTINPUTINFO), 0};
  GetLastInputInfo(&last);
  return (LONG)(last.dwTime - ownInputTick) > 100;
}

static LONGLONG now() {
  LARGE_INTEGER t;
  QueryPerformanceCounter(&t);
  return t.QuadPart;
}
static double ms(LONGLONG from, LONGLONG to) { return (to - from) * 1000.0 / freq.QuadPart; }

static bool cursorTaken() {
  POINT p;
  GetCursorPos(&p);
  return moved && (abs(p.x - cursorSet.x) > 2 || abs(p.y - cursorSet.y) > 2);
}

static void restoreCursor() {
  if (moved && !cursorTaken()) SetCursorPos(cursorBefore.x, cursorBefore.y);
}

[[noreturn]] static void fail(const std::string& message) {
  std::string safe;
  for (char c : message) safe += (c == '"' || c == '\\' || c < 32) ? ' ' : c;
  printf("{\"error\":\"%s\"}\n", safe.c_str());
  fflush(stdout);
  restoreCursor();
  if (job) TerminateJobObject(job, 1);
  ExitProcess(1);
}

static void emit(const std::string& name, double value) {
  printf("{\"name\":\"%s\",\"value\":%.3f}\n", name.c_str(), value);
  fflush(stdout);
}

#define CHECK(expr)                                                        \
  do {                                                                     \
    HRESULT hr_ = (expr);                                                  \
    if (FAILED(hr_)) {                                                     \
      char b_[96];                                                         \
      snprintf(b_, sizeof b_, "line %d HRESULT 0x%08lx", __LINE__, hr_);   \
      fail(b_);                                                            \
    }                                                                      \
  } while (0)

static void openCapture() {
  IDXGIFactory1* factory;
  CHECK(CreateDXGIFactory1(__uuidof(IDXGIFactory1), (void**)&factory));
  IDXGIAdapter1* adapter;
  for (UINT a = 0; factory->EnumAdapters1(a, &adapter) == S_OK; a++) {
    IDXGIOutput* out;
    for (UINT o = 0; adapter->EnumOutputs(o, &out) == S_OK; o++) {
      DXGI_OUTPUT_DESC desc;
      CHECK(out->GetDesc(&desc));
      if (desc.DesktopCoordinates.left != 0 || desc.DesktopCoordinates.top != 0) continue;
      output = desc.DesktopCoordinates;
      CHECK(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, nullptr, 0,
                              D3D11_SDK_VERSION, &device, nullptr, &context));
      IDXGIOutput1* out1;
      CHECK(out->QueryInterface(__uuidof(IDXGIOutput1), (void**)&out1));
      CHECK(out1->DuplicateOutput(device, &duplication));
      return;
    }
  }
  fail("no primary output to duplicate (locked session or remote desktop?)");
}

// Takes the next presented desktop image, if one arrives in time.
static bool pump(DWORD timeoutMs) {
  DXGI_OUTDUPL_FRAME_INFO info;
  IDXGIResource* resource = nullptr;
  HRESULT hr = duplication->AcquireNextFrame(timeoutMs, &info, &resource);
  if (hr == DXGI_ERROR_WAIT_TIMEOUT) return false;
  if (FAILED(hr)) fail("screen capture lost (session locked, mode change or UAC prompt)");
  bool fresh = info.LastPresentTime.QuadPart != 0;
  if (fresh) {
    ID3D11Texture2D* frame;
    CHECK(resource->QueryInterface(__uuidof(ID3D11Texture2D), (void**)&frame));
    if (!latest) {
      D3D11_TEXTURE2D_DESC desc;
      frame->GetDesc(&desc);
      desc.Usage = D3D11_USAGE_DEFAULT;
      desc.BindFlags = 0;
      desc.MiscFlags = 0;
      desc.CPUAccessFlags = 0;
      CHECK(device->CreateTexture2D(&desc, nullptr, &latest));
    }
    context->CopyResource(latest, frame);
    frame->Release();
    latestPresent = info.LastPresentTime.QuadPart;
  }
  resource->Release();
  duplication->ReleaseFrame();
  return fresh;
}

static IAudioMeterInformation* meter;

static float loudness() {
  float peak = 0;
  CHECK(meter->GetPeakValue(&peak));
  return peak;
}

static void listen() {
  CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
  IMMDeviceEnumerator* devices;
  IMMDevice* speaker;
  CHECK(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, __uuidof(IMMDeviceEnumerator), (void**)&devices));
  if (FAILED(devices->GetDefaultAudioEndpoint(eRender, eMultimedia, &speaker))) fail("no loudspeaker");
  CHECK(speaker->Activate(__uuidof(IAudioMeterInformation), CLSCTX_ALL, nullptr, (void**)&meter));
  for (int i = 0; i < 50; i++, Sleep(10))
    if (loudness() > 0) fail("someone else plays a sound");
}

static std::vector<DWORD> processes() {
  struct {
    JOBOBJECT_BASIC_PROCESS_ID_LIST list;
    ULONG_PTR more[511];
  } buffer{};
  if (!QueryInformationJobObject(job, JobObjectBasicProcessIdList, &buffer, sizeof buffer, nullptr))
    fail("cannot list the app's processes");
  std::vector<DWORD> ids;
  for (DWORD i = 0; i < buffer.list.NumberOfProcessIdsInList; i++)
    ids.push_back((DWORD)buffer.list.ProcessIdList[i]);
  return ids;
}

static bool ours(HWND hwnd) {
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  auto ids = processes();
  return std::find(ids.begin(), ids.end(), pid) != ids.end();
}

static BOOL CALLBACK pickWindow(HWND hwnd, LPARAM out) {
  RECT r;
  if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) || !GetClientRect(hwnd, &r)) return TRUE;
  if (r.right < 300 || r.bottom < 200 || !ours(hwnd)) return TRUE;
  *(HWND*)out = hwnd;
  return FALSE;
}

static void key(WORD vk, WORD scan, DWORD flags) {
  INPUT in{};
  in.type = INPUT_KEYBOARD;
  in.ki.wVk = vk;
  in.ki.wScan = scan;
  in.ki.dwFlags = flags;
  SendInput(1, &in, sizeof in);
  ownInputTick = GetTickCount();
}

static void mouse(DWORD flags, DWORD data = 0) {
  INPUT in{};
  in.type = INPUT_MOUSE;
  in.mi.dwFlags = flags;
  in.mi.mouseData = data;
  SendInput(1, &in, sizeof in);
  ownInputTick = GetTickCount();
}

static bool findWindow() {
  if (window && IsWindow(window)) return true;
  window = nullptr;
  EnumWindows(pickWindow, (LPARAM)&window);
  if (!window) return false;
  RECT outer, client;
  GetWindowRect(window, &outer);
  GetClientRect(window, &client);
  if (client.right != wantW || client.bottom != wantH || outer.left > 0 || outer.top > 0) {
    int w = wantW + (outer.right - outer.left) - client.right;
    int h = wantH + (outer.bottom - outer.top) - client.bottom;
    SetWindowPos(window, HWND_TOP, 0, 0, w, h, SWP_SHOWWINDOW);
  }
  // Windows only lets a background process take the foreground right after it sent input.
  key(VK_MENU, 0, 0);
  key(VK_MENU, 0, KEYEVENTF_KEYUP);
  SetForegroundWindow(window);
  return true;
}

static Box onScreen(Box box) {
  POINT origin{0, 0};
  ClientToScreen(window, &origin);
  box.x += origin.x - output.left;
  box.y += origin.y - output.top;
  if (box.x < 0 || box.y < 0 || box.x + box.w > output.right - output.left ||
      box.y + box.h > output.bottom - output.top)
    fail("region is outside the primary screen");
  return box;
}

static Image read(Box box) {
  Box s = onScreen(box);
  if (!staging || stagingW != s.w || stagingH != s.h) {
    if (staging) staging->Release();
    D3D11_TEXTURE2D_DESC desc{};
    latest->GetDesc(&desc);
    desc.Width = s.w;
    desc.Height = s.h;
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.MiscFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    CHECK(device->CreateTexture2D(&desc, nullptr, &staging));
    stagingW = s.w;
    stagingH = s.h;
  }
  D3D11_BOX src{(UINT)s.x, (UINT)s.y, 0, (UINT)(s.x + s.w), (UINT)(s.y + s.h), 1};
  context->CopySubresourceRegion(staging, 0, 0, 0, 0, latest, 0, &src);
  D3D11_MAPPED_SUBRESOURCE map;
  CHECK(context->Map(staging, 0, D3D11_MAP_READ, 0, &map));
  Image image{s.w, s.h, std::vector<uint8_t>((size_t)s.w * s.h * 4)};
  for (int y = 0; y < s.h; y++)
    memcpy(&image.px[(size_t)y * s.w * 4], (uint8_t*)map.pData + (size_t)y * map.RowPitch, (size_t)s.w * 4);
  context->Unmap(staging, 0);
  return image;
}

// Share of pixels whose colour differs by more than a small amount.
static double differs(const Image& a, const Image& b) {
  if (a.w != b.w || a.h != b.h) fail("reference size differs from the region");
  size_t count = 0;
  for (size_t i = 0; i < a.px.size(); i += 4) {
    int d = abs(a.px[i] - b.px[i]) + abs(a.px[i + 1] - b.px[i + 1]) + abs(a.px[i + 2] - b.px[i + 2]);
    if (d > 24) count++;
  }
  return (double)count / (a.px.size() / 4);
}

static void save(const std::string& path, const Image& image) {
  std::ofstream f(path, std::ios::binary);
  BITMAPFILEHEADER file{};
  BITMAPINFOHEADER info{};
  file.bfType = 0x4d42;
  file.bfOffBits = sizeof file + sizeof info;
  file.bfSize = file.bfOffBits + (DWORD)image.px.size();
  info.biSize = sizeof info;
  info.biWidth = image.w;
  info.biHeight = -image.h;
  info.biPlanes = 1;
  info.biBitCount = 32;
  f.write((char*)&file, sizeof file);
  f.write((char*)&info, sizeof info);
  f.write((const char*)image.px.data(), image.px.size());
  if (!f) fail("cannot write " + path);
}

static Image load(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  BITMAPFILEHEADER file{};
  BITMAPINFOHEADER info{};
  f.read((char*)&file, sizeof file);
  f.read((char*)&info, sizeof info);
  if (!f || info.biBitCount != 32 || info.biHeight >= 0) fail("not a reference snapshot: " + path);
  Image image{info.biWidth, -info.biHeight, {}};
  image.px.resize((size_t)image.w * image.h * 4);
  f.seekg(file.bfOffBits);
  f.read((char*)image.px.data(), image.px.size());
  return image;
}

// Refuses to type or click once a person is using the machine.
static void guardInput() {
  if (!window || !ours(GetForegroundWindow())) fail("the app lost the foreground; input stopped");
  if (cursorTaken() || someoneElse()) fail("someone else is using the mouse or keyboard; input stopped");
}

static void settle(DWORD duration) {
  LONGLONG start = now();
  while (ms(start, now()) < duration) pump(5);
}

static void moveTo(int x, int y) {
  guardInput();
  POINT p{x, y};
  ClientToScreen(window, &p);
  SetCursorPos(p.x, p.y);
  GetCursorPos(&cursorSet);
  moved = true;
  mouse(MOUSEEVENTF_MOVE);
  settle(250);
}

static void waitWindow(DWORD timeoutMs) {
  LONGLONG start = now();
  while (!findWindow()) {
    pump(5);
    if (ms(start, now()) > timeoutMs) fail("no window appeared");
  }
}

static double cpuMs() {
  JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
  if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &info, sizeof info, nullptr))
    fail("cannot read CPU time");
  return (info.TotalUserTime.QuadPart + info.TotalKernelTime.QuadPart) / 1e4;
}

static void memory(const std::string& name) {
  double privateMb = 0, workingMb = 0, gpuMb = 0;
  auto ids = processes();
  for (DWORD id : ids) {
    HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, FALSE, id);
    if (!p) p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id);
    PROCESS_MEMORY_COUNTERS_EX m{};
    if (p && GetProcessMemoryInfo(p, (PROCESS_MEMORY_COUNTERS*)&m, sizeof m)) {
      privateMb += m.PrivateUsage / 1e6;
      workingMb += m.WorkingSetSize / 1e6;
    }
    if (p) CloseHandle(p);
  }
  PDH_HQUERY query;
  PDH_HCOUNTER counter;
  if (PdhOpenQueryW(nullptr, 0, &query) == ERROR_SUCCESS &&
      PdhAddEnglishCounterW(query, L"\\GPU Process Memory(*)\\Dedicated Usage", 0, &counter) == ERROR_SUCCESS &&
      PdhCollectQueryData(query) == ERROR_SUCCESS) {
    DWORD size = 0, count = 0;
    PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, &size, &count, nullptr);
    std::vector<uint8_t> buffer(size);
    auto items = (PDH_FMT_COUNTERVALUE_ITEM_W*)buffer.data();
    if (PdhGetFormattedCounterArrayW(counter, PDH_FMT_LARGE, &size, &count, items) == ERROR_SUCCESS) {
      for (DWORD i = 0; i < count; i++) {
        for (DWORD id : ids) {
          wchar_t prefix[32];
          swprintf(prefix, 32, L"pid_%lu_", id);
          if (wcsncmp(items[i].szName, prefix, wcslen(prefix)) == 0) gpuMb += items[i].FmtValue.largeValue / 1e6;
        }
      }
    }
    PdhCloseQuery(query);
  }
  emit("mem." + name + ".privateMB", privateMb);
  emit("mem." + name + ".workingSetMB", workingMb);
  emit("mem." + name + ".gpuDedicatedMB", gpuMb);
  emit("mem." + name + ".processes", ids.size());
}

static void launch(const std::string& command) {
  int n = MultiByteToWideChar(CP_UTF8, 0, command.c_str(), -1, nullptr, 0);
  std::vector<wchar_t> wide(n);
  MultiByteToWideChar(CP_UTF8, 0, command.c_str(), -1, wide.data(), n);
  job = CreateJobObjectW(nullptr, nullptr);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits);
  STARTUPINFOW si{};
  si.cb = sizeof si;
  PROCESS_INFORMATION pi{};
  launchAt = now();
  if (!CreateProcessW(nullptr, wide.data(), nullptr, nullptr, FALSE, CREATE_SUSPENDED, nullptr, nullptr, &si, &pi))
    fail("cannot start " + command);
  if (!AssignProcessToJobObject(job, pi.hProcess)) {
    TerminateProcess(pi.hProcess, 1);
    fail("cannot track the app's processes");
  }
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
}

static DWORD WINAPI watchdog(LPVOID seconds) {
  Sleep((DWORD)(uintptr_t)seconds * 1000);
  fail("probe time limit reached");
}

int main(int argc, char** argv) {
  DWORD maxSeconds = argc > 1 ? atoi(argv[1]) : 180;
  DWORD minIdleSeconds = argc > 2 ? atoi(argv[2]) : 60;
  // Tick of the last input a previous probe run injected, so back to back sessions are not refused.
  DWORD previousOwnTick = argc > 3 ? strtoul(argv[3], nullptr, 10) : 0;
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  QueryPerformanceFrequency(&freq);
  timeBeginPeriod(1);
  CreateThread(nullptr, 0, watchdog, (LPVOID)(uintptr_t)maxSeconds, 0, nullptr);
  GetCursorPos(&cursorBefore);

  std::vector<std::string> plan;
  for (std::string line; std::getline(std::cin, line);) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (!line.empty()) plan.push_back(line);
  }
  // Any new window takes the focus, so launching counts as taking over too.
  bool takesOver = std::any_of(plan.begin(), plan.end(), [](const std::string& l) {
    return l.rfind("launch ", 0) == 0 || l.rfind("click ", 0) == 0 || l.rfind("type ", 0) == 0 ||
           l.rfind("scroll ", 0) == 0;
  });
  LASTINPUTINFO last{sizeof(LASTINPUTINFO), 0};
  GetLastInputInfo(&last);
  bool ownLast = previousOwnTick && (LONG)(last.dwTime - previousOwnTick) <= 100;
  if (takesOver && !ownLast && GetTickCount() - last.dwTime < minIdleSeconds * 1000)
    fail("someone used the mouse or keyboard recently; not taking over");
  ownInputTick = last.dwTime;

  if (plan == std::vector<std::string>{"idleSeconds"}) {
    emit("env.idleSeconds", ownLast ? 1e6 : (GetTickCount() - last.dwTime) / 1000.0);
    return 0;
  }
  openCapture();
  pump(1000);
  DEVMODEW mode{};
  mode.dmSize = sizeof mode;
  EnumDisplaySettingsW(nullptr, ENUM_CURRENT_SETTINGS, &mode);
  double vsync = 1000.0 / mode.dmDisplayFrequency;
  emit("env.refreshHz", mode.dmDisplayFrequency);

  for (const std::string& line : plan) {
    std::istringstream in(line);
    std::string cmd;
    in >> cmd;
    if (cmd == "size") {
      in >> wantW >> wantH;
    } else if (cmd == "launch") {
      std::string rest;
      std::getline(in >> std::ws, rest);
      launch(rest);
    } else if (cmd == "until") {
      // until <metric> <x y w h> <timeoutMs> <since: launch|input> <reference.bmp>
      std::string name, since, path;
      Box box;
      DWORD timeout;
      in >> name >> box.x >> box.y >> box.w >> box.h >> timeout >> since;
      std::getline(in >> std::ws, path);
      Image ref = load(path);
      LONGLONG from = since == "launch" ? launchAt : inputAt;
      waitWindow(timeout);
      LONGLONG start = now();
      while (true) {
        if (latest && differs(read(box), ref) < 0.02) break;
        while (!pump(5))
          if (ms(start, now()) > timeout) fail("never matched: " + name);
        if (ms(start, now()) > timeout) fail("never matched: " + name);
      }
      emit(name, ms(from, std::max(latestPresent, from)));
      if (since == "launch") emit("launch.cpuMs", cpuMs());
    } else if (cmd == "snapshot") {
      // snapshot <x y w h> <waitMs> <file.bmp>
      Box box;
      DWORD wait;
      std::string path;
      in >> box.x >> box.y >> box.w >> box.h >> wait;
      std::getline(in >> std::ws, path);
      waitWindow(30000);
      settle(wait);
      if (!latest) fail("no frame captured");
      save(path, read(box));
    } else if (cmd == "click") {
      // click <x> <y> [<metric> <x y w h> <timeoutMs>] : with a region, time until it first changes
      int x, y;
      std::string name;
      Box box{};
      DWORD timeout = 0;
      in >> x >> y;
      in >> name >> box.x >> box.y >> box.w >> box.h >> timeout;
      waitWindow(30000);
      moveTo(x, y);
      Image before = name.empty() ? Image{} : read(box);
      guardInput();
      inputAt = now();
      mouse(MOUSEEVENTF_LEFTDOWN);
      mouse(MOUSEEVENTF_LEFTUP);
      if (name.empty()) continue;
      while (true) {
        if (pump(5) && latestPresent > inputAt && differs(read(box), before) > 0.001) break;
        if (ms(inputAt, now()) > timeout) fail("nothing changed: " + name);
      }
      emit(name, ms(inputAt, latestPresent));
    } else if (cmd == "listen") {
      // Before a click: opens the meter of the loudspeaker, which must be silent.
      listen();
    } else if (cmd == "heard") {
      // heard <metric> <timeoutMs> : time from the last input until the loudspeaker plays anything
      std::string name;
      DWORD timeout;
      in >> name >> timeout;
      if (!meter) fail("heard needs listen before the click");
      while (loudness() <= 0) {
        if (ms(inputAt, now()) > timeout) fail("nothing was heard: " + name);
        Sleep(1);
      }
      emit(name, ms(inputAt, now()));
    } else if (cmd == "type") {
      std::string text;
      std::getline(in >> std::ws, text);
      for (size_t i = 0; i < text.size(); i++) {
        guardInput();
        if (i + 1 == text.size()) inputAt = now();
        key(0, (unsigned char)text[i], KEYEVENTF_UNICODE);
        key(0, (unsigned char)text[i], KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
        if (i + 1 < text.size()) settle(120);
      }
    } else if (cmd == "key") {
      int vk;
      in >> vk;
      guardInput();
      inputAt = now();
      key((WORD)vk, 0, 0);
      key((WORD)vk, 0, KEYEVENTF_KEYUP);
    } else if (cmd == "scroll") {
      // scroll <metric> <x y w h> <durationMs> <wheelDelta> <intervalMs>
      std::string name;
      Box box;
      DWORD duration;
      int delta;
      double interval;
      in >> name >> box.x >> box.y >> box.w >> box.h >> duration >> delta >> interval;
      waitWindow(30000);
      moveTo(box.x + box.w / 2, box.y + box.h / 2);
      Image previous = read(box);
      std::vector<LONGLONG> frames;
      LONGLONG start = now();
      double next = 0;
      int sent = 0;
      while (ms(start, now()) < duration) {
        if (ms(start, now()) >= next) {
          if (sent++ % 32 == 0) guardInput();
          mouse(MOUSEEVENTF_WHEEL, (DWORD)delta);
          next += interval;
        }
        if (pump(1)) {
          Image current = read(box);
          if (differs(current, previous) > 0.001) {
            frames.push_back(latestPresent);
            previous = std::move(current);
          }
        }
      }
      if (frames.size() < 10) fail("the region did not scroll: " + name);
      std::vector<double> gaps;
      for (size_t i = 1; i < frames.size(); i++) gaps.push_back(ms(frames[i - 1], frames[i]));
      double slots = 0;
      for (double g : gaps) slots += std::max(1.0, (double)(long long)(g / vsync + 0.5));
      std::vector<double> sorted = gaps;
      std::sort(sorted.begin(), sorted.end());
      auto pct = [&](double q) {
        size_t i = (size_t)(q * sorted.size() + 0.999999);
        return sorted[std::min(sorted.size() - 1, i ? i - 1 : 0)];
      };
      emit(name + ".frameMsP50", pct(0.5));
      emit(name + ".frameMsP95", pct(0.95));
      emit(name + ".frameMsP99", pct(0.99));
      emit(name + ".missedVsyncPct", (slots - gaps.size()) / slots * 100);
      emit(name + ".fps", (frames.size() - 1) * 1000.0 / ms(frames.front(), frames.back()));
    } else if (cmd == "sleep") {
      DWORD duration;
      in >> duration;
      settle(duration);
    } else if (cmd == "idle") {
      std::string name;
      DWORD duration;
      in >> name >> duration;
      double before = cpuMs();
      LONGLONG start = now();
      Sleep(duration);
      emit(name, (cpuMs() - before) / ms(start, now()) * 1000);
    } else if (cmd == "mem") {
      std::string name;
      in >> name;
      memory(name);
    } else {
      fail("unknown command: " + cmd);
    }
  }
  emit("env.ownInputTick", ownInputTick);
  restoreCursor();
  if (job) TerminateJobObject(job, 0);
  return 0;
}
