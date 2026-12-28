// Win32 glue pkg/ui does not provide: a WebView2 child under Blood's DirectComposition layer,
// single instance, and waking the UI thread from a worker.
//
// Blood's visual is bound with CreateTargetForHwnd(topmost = TRUE), so it draws above child
// windows: web content shows only where Blood leaves alpha 0, and Blood menus and dialogs paint
// over it. Input still goes to the child HWND because visuals take no part in hit testing.
#define COBJMACROS
#include <windows.h>
#include <objbase.h>
#include <commctrl.h>
#include <shellapi.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "WebView2.h"
#include "host.h"

// Non-static helpers of pkg/ui/win/shell_win.c (declared in ui_win.h); it has no public accessor.
void *ui_win_hwnd_for_host(uint64_t host);
uint64_t ui_win_post_wake(uint64_t host);
// ../../sound/native/sound.c
void sound_on(void (*changed)(void), void (*moved)(void));

#define CLIP_CLASS L"BloodStudioWebClip"
#define INSTANCE_MUTEX L"Local\\BloodStudioDesktop"

enum { WEB_VISIBLE = 1, WEB_INPUT = 2 };

typedef struct Web {
    HWND clip;
    ICoreWebView2Environment *env;
    ICoreWebView2Controller *controller;
    ICoreWebView2 *view;
    wchar_t url[1024];
    RECT bounds;
    RECT shown;
    uint32_t flags;
    int wanted;
    int creating;
} Web;

typedef struct Message {
    struct Message *next;
    uint32_t len;
    char text[];
} Message;

HWND g_hwnd;
static uint64_t g_host;
static Web g_web;
// Callbacks asked for before a release carry an older number and are dropped.
static uint32_t g_generation;
static int g_env_creating;
static wchar_t g_user_data[MAX_PATH];
static Message *g_head, *g_tail;

void utf8_to_wide(const uint8_t *src, uint64_t len, wchar_t *dst, int cap) {
    int n = MultiByteToWideChar(CP_UTF8, 0, (const char *)src, (int)len, dst, cap - 1);
    dst[n > 0 ? n : 0] = 0;
}

void push_bytes(const char *kind, const void *body, size_t body_len) {
    size_t kind_len = strlen(kind);
    Message *m = malloc(sizeof(Message) + kind_len + 1 + body_len);
    if (!m) return;
    memcpy(m->text, kind, kind_len);
    m->text[kind_len] = '\t';
    memcpy(m->text + kind_len + 1, body, body_len);
    m->len = (uint32_t)(kind_len + 1 + body_len);
    m->next = NULL;
    if (g_tail) g_tail->next = m; else g_head = m;
    g_tail = m;
    ui_win_post_wake(g_host);
}

void push_message(const char *kind, const wchar_t *body) {
    int len = WideCharToMultiByte(CP_UTF8, 0, body, -1, NULL, 0, NULL, NULL);
    char *text = malloc((size_t)len + 1);
    if (!text) return;
    WideCharToMultiByte(CP_UTF8, 0, body, -1, text, len, NULL, NULL);
    push_bytes(kind, text, len > 0 ? (size_t)len - 1 : 0);
    free(text);
}

static void place(void) {
    Web *w = &g_web;
    if (!w->clip) return;
    int show = (w->flags & WEB_VISIBLE) != 0 && w->shown.right > w->shown.left && w->shown.bottom > w->shown.top;
    if (show) {
        SetWindowPos(w->clip, NULL, w->shown.left, w->shown.top, w->shown.right - w->shown.left,
                     w->shown.bottom - w->shown.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    } else {
        ShowWindow(w->clip, SW_HIDE);
    }
    // A disabled child passes its mouse input to the parent, which makes a Blood overlay modal.
    EnableWindow(w->clip, (w->flags & WEB_INPUT) != 0);
    if (w->controller) {
        RECT inner = {w->bounds.left - w->shown.left, w->bounds.top - w->shown.top,
                      w->bounds.right - w->shown.left, w->bounds.bottom - w->shown.top};
        ICoreWebView2Controller_put_Bounds(w->controller, inner);
        ICoreWebView2Controller_put_IsVisible(w->controller, show && !IsIconic(g_hwnd));
    }
}

// ---- COM callbacks ----

typedef struct Handler {
    const void *vtbl;
    LONG refs;
    uint32_t generation;
} Handler;

static HRESULT STDMETHODCALLTYPE handler_query(void *self, REFIID iid, void **out) {
    (void)iid;
    // WebView2 only asks a handler for IUnknown or the one interface it was passed as.
    *out = self;
    InterlockedIncrement(&((Handler *)self)->refs);
    return S_OK;
}
static ULONG STDMETHODCALLTYPE handler_addref(void *self) {
    return (ULONG)InterlockedIncrement(&((Handler *)self)->refs);
}
static ULONG STDMETHODCALLTYPE handler_release(void *self) {
    LONG n = InterlockedDecrement(&((Handler *)self)->refs);
    if (n == 0) free(self);
    return (ULONG)n;
}

#define HANDLER_VTBL(name, Iface, Invoke)                                                      \
    static const Iface##Vtbl name = {                                                          \
        (HRESULT (STDMETHODCALLTYPE *)(Iface *, REFIID, void **))handler_query,                \
        (ULONG (STDMETHODCALLTYPE *)(Iface *))handler_addref,                                  \
        (ULONG (STDMETHODCALLTYPE *)(Iface *))handler_release, Invoke}

static Handler *handler_new(const void *vtbl) {
    Handler *h = calloc(1, sizeof(Handler));
    h->vtbl = vtbl;
    h->refs = 1;
    h->generation = g_generation;
    return h;
}

static HRESULT STDMETHODCALLTYPE on_message(ICoreWebView2WebMessageReceivedEventHandler *self,
                                            ICoreWebView2 *sender,
                                            ICoreWebView2WebMessageReceivedEventArgs *args) {
    (void)self;
    (void)sender;
    LPWSTR text = NULL, from = NULL;
    // A page that was left may still speak.
    ICoreWebView2WebMessageReceivedEventArgs_get_Source(args, &from);
    if (from && !wcscmp(from, g_web.url) && SUCCEEDED(ICoreWebView2WebMessageReceivedEventArgs_TryGetWebMessageAsString(args, &text)) && text) {
        push_message("page", text);
    }
    CoTaskMemFree(from);
    CoTaskMemFree(text);
    return S_OK;
}
HANDLER_VTBL(g_message_vtbl, ICoreWebView2WebMessageReceivedEventHandler, on_message);

static HRESULT STDMETHODCALLTYPE on_navigated(ICoreWebView2NavigationCompletedEventHandler *self,
                                              ICoreWebView2 *sender,
                                              ICoreWebView2NavigationCompletedEventArgs *args) {
    (void)self;
    (void)sender;
    BOOL ok = FALSE;
    ICoreWebView2NavigationCompletedEventArgs_get_IsSuccess(args, &ok);
    COREWEBVIEW2_WEB_ERROR_STATUS why = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
    ICoreWebView2NavigationCompletedEventArgs_get_WebErrorStatus(args, &why);
    // Another page was asked for before this one was there.
    if (!ok && why == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) return S_OK;
    if (!ok) push_message("failed", L"page did not load");
    return S_OK;
}
HANDLER_VTBL(g_navigated_vtbl, ICoreWebView2NavigationCompletedEventHandler, on_navigated);

// Keys the app owns (Escape, Ctrl+K) are handed back to the Blood window while the page has focus.
static HRESULT STDMETHODCALLTYPE on_accelerator(ICoreWebView2AcceleratorKeyPressedEventHandler *self,
                                                ICoreWebView2Controller *sender,
                                                ICoreWebView2AcceleratorKeyPressedEventArgs *args) {
    (void)self;
    (void)sender;
    COREWEBVIEW2_KEY_EVENT_KIND kind = 0;
    UINT key = 0;
    INT lparam = 0;
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_KeyEventKind(args, &kind);
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_VirtualKey(args, &key);
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_KeyEventLParam(args, &lparam);
    int down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
    if (down && (key == VK_ESCAPE || (key == 'K' && (GetKeyState(VK_CONTROL) & 0x8000)))) {
        ICoreWebView2AcceleratorKeyPressedEventArgs_put_Handled(args, TRUE);
        SetFocus(g_hwnd);
        PostMessageW(g_hwnd, WM_KEYDOWN, key, lparam);
    }
    return S_OK;
}
HANDLER_VTBL(g_accelerator_vtbl, ICoreWebView2AcceleratorKeyPressedEventHandler, on_accelerator);

static HRESULT STDMETHODCALLTYPE on_controller(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *self,
                                               HRESULT result, ICoreWebView2Controller *controller) {
    if (((Handler *)self)->generation != g_generation) {
        if (controller) ICoreWebView2Controller_Close(controller);
        return S_OK;
    }
    Web *w = &g_web;
    w->creating = 0;
    if (FAILED(result) || !controller) {
        push_message("failed", L"no browser controller");
        return S_OK;
    }
    ICoreWebView2Controller_AddRef(controller);
    w->controller = controller;
    ICoreWebView2Controller_get_CoreWebView2(controller, &w->view);

    ICoreWebView2Controller2 *c2 = NULL;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(controller, &IID_ICoreWebView2Controller2, (void **)&c2))) {
        COREWEBVIEW2_COLOR background = {255, 0x1D, 0x1E, 0x22};
        ICoreWebView2Controller2_put_DefaultBackgroundColor(c2, background);
        ICoreWebView2Controller2_Release(c2);
    }

    EventRegistrationToken token;
    Handler *message = handler_new(&g_message_vtbl);
    ICoreWebView2_add_WebMessageReceived(w->view, (ICoreWebView2WebMessageReceivedEventHandler *)message, &token);
    handler_release(message);
    Handler *navigated = handler_new(&g_navigated_vtbl);
    ICoreWebView2_add_NavigationCompleted(w->view, (ICoreWebView2NavigationCompletedEventHandler *)navigated, &token);
    handler_release(navigated);
    Handler *keys = handler_new(&g_accelerator_vtbl);
    ICoreWebView2Controller_add_AcceleratorKeyPressed(controller,
        (ICoreWebView2AcceleratorKeyPressedEventHandler *)keys, &token);
    handler_release(keys);

    place();
    ICoreWebView2_Navigate(w->view, w->url);
    return S_OK;
}
HANDLER_VTBL(g_controller_vtbl, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, on_controller);

static void create_controller(void) {
    g_web.creating = 1;
    Handler *h = handler_new(&g_controller_vtbl);
    ICoreWebView2Environment_CreateCoreWebView2Controller(
        g_web.env, g_web.clip, (ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *)h);
    handler_release(h);
}

static HRESULT STDMETHODCALLTYPE on_environment(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *self,
                                                HRESULT result, ICoreWebView2Environment *env) {
    (void)self;
    g_env_creating = 0;
    if (FAILED(result) || !env) {
        push_message("failed", L"no browser environment");
        return S_OK;
    }
    // Released meanwhile: keep nothing, the next placement asks again.
    if (!g_web.wanted) return S_OK;
    ICoreWebView2Environment_AddRef(env);
    g_web.env = env;
    create_controller();
    return S_OK;
}
HANDLER_VTBL(g_environment_vtbl, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, on_environment);

// ---- windows ----

static LRESULT CALLBACK parent_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    (void)id;
    (void)data;
    LRESULT answer = 0;
    if (field_message(msg, wp, lp, &answer)) return answer;
    switch (msg) {
    case WM_SETCURSOR:
        // pkg/ui claims the cursor for any HTCLIENT, including a child's; let the child keep its own.
        if ((HWND)wp != hwnd) return FALSE;
        break;
    case WM_LBUTTONDOWN:
        // Win32 does not take keyboard focus back from a child on a click in the parent.
        if (GetFocus() != hwnd) SetFocus(hwnd);
        break;
    case WM_MOVE:
        if (g_web.controller) ICoreWebView2Controller_NotifyParentWindowPositionChanged(g_web.controller);
        break;
    case WM_SIZE:
        if (g_web.controller) {
            ICoreWebView2Controller_put_IsVisible(g_web.controller,
                wp != SIZE_MINIMIZED && (g_web.flags & WEB_VISIBLE));
        }
        break;
    case WM_NCDESTROY:
        RemoveWindowSubclass(hwnd, parent_proc, 1);
        break;
    }
    return DefSubclassProc(hwnd, msg, wp, lp);
}

// ---- exports ----

uint32_t bsd_single_instance(const uint8_t *title, uint64_t title_len) {
    // Never closed: the process holds the mutex until it exits.
    CreateMutexW(NULL, TRUE, INSTANCE_MUTEX);
    if (GetLastError() != ERROR_ALREADY_EXISTS) return 1;
    wchar_t wide[256];
    utf8_to_wide(title, title_len, wide, 256);
    HWND other = FindWindowW(L"BloodUiWindowClass", wide);
    if (other) {
        if (IsIconic(other)) ShowWindow(other, SW_RESTORE);
        SetForegroundWindow(other);
    }
    return 0;
}

// Callable from any thread. The host's wake flag, unlike a posted message, survives the message
// pump that runs before its wait.
void bsd_wake(void) {
    if (g_host) ui_win_post_wake(g_host);
}

// For what is only seen: a minimised window draws nothing.
static void wake_shown(void) {
    if (g_host && !IsIconic(g_hwnd)) ui_win_post_wake(g_host);
}

uint32_t bsd_attach(uint64_t host, const uint8_t *user_data, uint64_t user_data_len) {
    g_hwnd = ui_win_hwnd_for_host(host);
    if (!g_hwnd) return 0;
    g_host = host;
    sound_on(bsd_wake, wake_shown);
    utf8_to_wide(user_data, user_data_len, g_user_data, MAX_PATH);
    WNDCLASSW wc = {.lpfnWndProc = DefWindowProcW, .hInstance = GetModuleHandleW(NULL), .lpszClassName = CLIP_CLASS};
    RegisterClassW(&wc);
    DragAcceptFiles(g_hwnd, TRUE);
    return SetWindowSubclass(g_hwnd, parent_proc, 1, 0) ? 1 : 0;
}

uint64_t bsd_uptime_us(void) {
    FILETIME created, exited, kernel, user, now;
    GetProcessTimes(GetCurrentProcess(), &created, &exited, &kernel, &user);
    GetSystemTimePreciseAsFileTime(&now);
    ULARGE_INTEGER a = {.LowPart = created.dwLowDateTime, .HighPart = created.dwHighDateTime};
    ULARGE_INTEGER b = {.LowPart = now.dwLowDateTime, .HighPart = now.dwHighDateTime};
    return (b.QuadPart - a.QuadPart) / 10;
}

uint64_t bsd_since_input_ms(void) {
    LASTINPUTINFO last = {.cbSize = sizeof(last)};
    return GetLastInputInfo(&last) ? GetTickCount() - last.dwTime : 0;
}

// Geometry is in window points. The first visible placement creates the browser; another address shows another page.
void bsd_web_sync(const uint8_t *url, uint64_t url_len, float x, float y, float w, float h,
                  float clip_x, float clip_y, float clip_w, float clip_h, uint32_t flags) {
    if (!g_hwnd) return;
    Web *web = &g_web;
    float scale = (float)GetDpiForWindow(g_hwnd) / 96.0f;
    RECT bounds = {lroundf(x * scale), lroundf(y * scale), lroundf((x + w) * scale), lroundf((y + h) * scale)};
    RECT clip = bounds;
    if (clip_w > 0 && clip_h > 0) {
        RECT c = {lroundf(clip_x * scale), lroundf(clip_y * scale), lroundf((clip_x + clip_w) * scale),
                  lroundf((clip_y + clip_h) * scale)};
        IntersectRect(&clip, &bounds, &c);
    }
    wchar_t address[1024];
    utf8_to_wide(url, url_len, address, 1024);
    if (web->wanted && wcscmp(address, web->url)) {
        wcscpy(web->url, address);
        if (web->view) ICoreWebView2_Navigate(web->view, web->url);
    }
    if (!web->wanted) {
        if (!(flags & WEB_VISIBLE)) return;
        web->wanted = 1;
        wcscpy(web->url, address);
        web->clip = CreateWindowExW(0, CLIP_CLASS, L"", WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN, 0, 0, 0, 0,
                                    g_hwnd, NULL, GetModuleHandleW(NULL), NULL);
    } else if (EqualRect(&bounds, &web->bounds) && EqualRect(&clip, &web->shown) && flags == web->flags) {
        return;
    }
    web->bounds = bounds;
    web->shown = clip;
    web->flags = flags;
    place();
    if (web->controller || web->creating) return;
    if (web->env) {
        create_controller();
    } else if (!g_env_creating) {
        g_env_creating = 1;
        // A click on Blood's own play button is not a gesture inside the page.
        // The page comes from this computer: looking for a proxy first can take seconds.
        SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                                L"--autoplay-policy=no-user-gesture-required --no-proxy-server");
        Handler *h = handler_new(&g_environment_vtbl);
        HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
            NULL, g_user_data, NULL, (ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *)h);
        handler_release(h);
        if (FAILED(hr)) {
            g_env_creating = 0;
            push_message("failed", L"no WebView2 runtime");
        }
    }
}

// Closes the browser; its process group exits.
void bsd_web_release(void) {
    Web *w = &g_web;
    if (!w->wanted) return;
    g_generation++;
    if (w->view) ICoreWebView2_Release(w->view);
    if (w->controller) {
        ICoreWebView2Controller_Close(w->controller);
        ICoreWebView2Controller_Release(w->controller);
    }
    if (w->env) ICoreWebView2Environment_Release(w->env);
    if (w->clip) DestroyWindow(w->clip);
    memset(w, 0, sizeof(*w));
}

uint32_t bsd_web_post(const uint8_t *text, uint64_t len) {
    if (!g_web.view) return 0;
    int cap = MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)len, NULL, 0) + 1;
    wchar_t *wide = malloc((size_t)cap * sizeof(wchar_t));
    if (!wide) return 0;
    utf8_to_wide(text, len, wide, cap);
    HRESULT hr = ICoreWebView2_PostWebMessageAsString(g_web.view, wide);
    free(wide);
    return SUCCEEDED(hr);
}

// How long the message is that `bsd_web_next` gives next; 0 when there is none.
uint64_t bsd_web_waits(void) { return g_head ? g_head->len : 0; }

// Pops one "kind\tbody" message into `out`, which holds `bsd_web_waits()` bytes.
void bsd_web_next(uint8_t *out, uint64_t cap) {
    Message *m = g_head;
    if (!m || m->len > cap) return;
    g_head = m->next;
    if (!g_head) g_tail = NULL;
    memcpy(out, m->text, m->len);
    free(m);
}

// Opens a web page in the person's browser; anything but http and https is left alone.
void bsd_visit(const uint8_t *url, uint64_t len) {
    if (len < 8 || (_strnicmp((const char *)url, "http://", 7) && _strnicmp((const char *)url, "https://", 8))) return;
    wchar_t wide[2048];
    if (len >= sizeof(wide) / sizeof(*wide)) return;
    utf8_to_wide(url, len, wide, sizeof(wide) / sizeof(*wide));
    ShellExecuteW(g_hwnd, L"open", wide, NULL, NULL, SW_SHOWNORMAL);
}
