// The place for words: Windows' own edit control, for every way to type that Windows knows. Like the web view it
// lies under Blood's layer and shows where Blood leaves alpha 0. Also pictures pasted and dropped.
#include <windows.h>
#include <commctrl.h>
#include <shellapi.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "host.h"

enum { FIELD_VISIBLE = 1, FIELD_PRESSED = 2, FIELD_LOCKED = 4 };

static HWND g_field;
static HFONT g_font;
static HBRUSH g_brush;
static COLORREF g_ink, g_ground;
static float g_font_px;
static RECT g_bounds;
static uint32_t g_flags;
static int g_quiet;
static int g_offers;

static void tell_key(const char *name) { push_bytes("pressed", name, strlen(name)); }

static void tell_files(HDROP drop) {
    UINT count = DragQueryFileW(drop, 0xFFFFFFFF, NULL, 0);
    for (UINT i = 0; i < count; i++) {
        UINT len = DragQueryFileW(drop, i, NULL, 0);
        wchar_t *path = malloc((len + 1) * sizeof(wchar_t));
        if (!path) return;
        DragQueryFileW(drop, i, path, len + 1);
        push_message("file", path);
        free(path);
    }
}

// A device independent bitmap is a bmp file without its first 14 bytes.
static void tell_bitmap(const uint8_t *dib, size_t len) {
    const BITMAPINFOHEADER *head = (const BITMAPINFOHEADER *)dib;
    if (len < sizeof(*head)) return;
    size_t from = 14 + head->biSize + (head->biSize == sizeof(*head) && head->biCompression == BI_BITFIELDS ? 12 : 0)
        + (head->biBitCount <= 8 ? (head->biClrUsed ? head->biClrUsed : 1u << head->biBitCount) * 4 : head->biClrUsed * 4);
    uint8_t *file = malloc(14 + len);
    if (!file) return;
    uint32_t size = (uint32_t)(14 + len), offset = (uint32_t)from;
    memset(file, 0, 14);
    file[0] = 'B';
    file[1] = 'M';
    memcpy(file + 2, &size, 4);
    memcpy(file + 10, &offset, 4);
    memcpy(file + 14, dib, len);
    push_bytes("image", file, 14 + len);
    free(file);
}

// Whether the clipboard held pictures or files.
static int paste_pictures(void) {
    UINT png = RegisterClipboardFormatW(L"PNG");
    UINT format = IsClipboardFormatAvailable(CF_HDROP) ? CF_HDROP : IsClipboardFormatAvailable(png) ? png : CF_DIB;
    if (!IsClipboardFormatAvailable(format) || !OpenClipboard(g_hwnd)) return 0;
    HANDLE data = GetClipboardData(format);
    if (data && format == CF_HDROP) {
        tell_files((HDROP)data);
    } else if (data) {
        const void *bytes = GlobalLock(data);
        if (bytes && format == CF_DIB) tell_bitmap(bytes, GlobalSize(data));
        else if (bytes) push_bytes("image", bytes, GlobalSize(data));
        if (bytes) GlobalUnlock(data);
    }
    CloseClipboard();
    return 1;
}

static void tell_text(void) {
    int len = GetWindowTextLengthW(g_field);
    wchar_t *text = malloc(((size_t)len + 1) * sizeof(wchar_t));
    if (!text) return;
    GetWindowTextW(g_field, text, len + 1);
    int kept = 0;
    for (int i = 0; text[i]; i++) if (text[i] != L'\r') text[kept++] = text[i];
    text[kept] = 0;
    push_message("wrote", text);
    free(text);
}

// The app counts a line break as one letter, the edit control as two.
static int place_in_text(const wchar_t *lines, int letters) {
    int at = 0;
    for (; letters > 0 && lines[at]; at++) if (lines[at] != L'\r') letters--;
    return at;
}

static wchar_t *field_lines(void) {
    int len = GetWindowTextLengthW(g_field);
    wchar_t *lines = malloc(((size_t)len + 1) * sizeof(wchar_t));
    if (lines) GetWindowTextW(g_field, lines, len + 1);
    return lines;
}

// What stands before the caret, after `t` when a letter was just typed; nothing while letters are selected.
static void tell_caret(int typed) {
    wchar_t *lines = field_lines();
    if (!lines) return;
    DWORD from = 0, to = 0;
    SendMessageW(g_field, EM_GETSEL, (WPARAM)&from, (LPARAM)&to);
    lines[from == to ? to : 0] = 0;
    if (wcschr(lines, L'/') || g_offers) {
        wchar_t *said = malloc((wcslen(lines) + 2) * sizeof(wchar_t));
        if (said) {
            int n = 0;
            said[n++] = typed ? L't' : L'-';
            for (int i = 0; lines[i]; i++) if (lines[i] != L'\r') said[n++] = lines[i];
            said[n] = 0;
            push_message("caret", said);
            free(said);
        }
    }
    free(lines);
}

static LRESULT CALLBACK field_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    (void)id;
    (void)data;
    int repeated = (lp & (1 << 30)) != 0;
    switch (msg) {
    case WM_NCHITTEST:
        // Under a menu or a dialog of Blood's the pointer is Blood's.
        if (!(g_flags & FIELD_PRESSED)) return HTTRANSPARENT;
        break;
    case WM_PASTE:
        if (!IsClipboardFormatAvailable(CF_UNICODETEXT) && paste_pictures()) return 0;
        break;
    case WM_KEYDOWN:
        if (g_offers && (wp == VK_UP || wp == VK_DOWN || wp == VK_TAB) && !(GetKeyState(VK_SHIFT) & 0x8000) && !(GetKeyState(VK_CONTROL) & 0x8000)) {
            tell_key(wp == VK_UP ? "Up" : wp == VK_DOWN ? "Down" : "Tab");
            return 0;
        }
        break;
    case WM_CHAR:
        if (wp == VK_TAB) return 0;
        if (wp == 1) {
            SendMessageW(hwnd, EM_SETSEL, 0, -1);
            return 0;
        }
        // Ctrl+Backspace would write a box.
        if (wp == 127) return 0;
        if (wp == VK_ESCAPE) {
            if (!repeated) tell_key("Escape");
            return 0;
        }
        if (wp == VK_RETURN && !(GetKeyState(VK_SHIFT) & 0x8000)) {
            if (!repeated) tell_key("Enter");
            return 0;
        }
        break;
    }
    LRESULT answer = DefSubclassProc(hwnd, msg, wp, lp);
    if (msg == WM_CHAR || msg == WM_KEYDOWN || msg == WM_LBUTTONUP || msg == WM_PASTE) tell_caret(msg == WM_CHAR);
    return answer;
}

int field_message(UINT msg, WPARAM wp, LPARAM lp, LRESULT *answer) {
    switch (msg) {
    case WM_COMMAND:
        if (!g_field || (HWND)lp != g_field) return 0;
        if (HIWORD(wp) == EN_CHANGE && !g_quiet) tell_text();
        return 1;
    case WM_CTLCOLOREDIT:
    case WM_CTLCOLORSTATIC:
        if (!g_field || (HWND)lp != g_field) return 0;
        SetTextColor((HDC)wp, g_ink);
        SetBkColor((HDC)wp, g_ground);
        *answer = (LRESULT)g_brush;
        return 1;
    case WM_DROPFILES:
        tell_files((HDROP)wp);
        DragFinish((HDROP)wp);
        return 1;
    case WM_KEYDOWN:
        if (wp == 'V' && (GetKeyState(VK_CONTROL) & 0x8000) && !IsClipboardFormatAvailable(CF_UNICODETEXT)) paste_pictures();
        return 0;
    }
    return 0;
}

static COLORREF color_of(uint32_t rgb) { return RGB(rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255); }

// Places the field, in window points, with letters `size` points high. Colours are 0xRRGGBB.
void bsd_field_sync(float x, float y, float w, float h, float size, uint32_t ink, uint32_t ground, uint32_t flags) {
    if (!g_hwnd || (!g_field && !(flags & FIELD_VISIBLE))) return;
    if (!g_field) {
        // Blood's window has no surface for GDI; a layered child brings its own.
        g_field = CreateWindowExW(WS_EX_LAYERED, L"EDIT", L"", WS_CHILD | WS_CLIPSIBLINGS | ES_MULTILINE | ES_AUTOVSCROLL, 0, 0, 0, 0,
                                  g_hwnd, NULL, GetModuleHandleW(NULL), NULL);
        if (!g_field) return;
        SetLayeredWindowAttributes(g_field, 0, 255, LWA_ALPHA);
        SendMessageW(g_field, EM_SETLIMITTEXT, 0, 0);
        SetWindowSubclass(g_field, field_proc, 1, 0);
    }
    float scale = (float)GetDpiForWindow(g_hwnd) / 96.0f;
    if (size * scale != g_font_px) {
        g_font_px = size * scale;
        if (g_font) DeleteObject(g_font);
        g_font = CreateFontW(-lroundf(g_font_px), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                             CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Segoe UI");
        SendMessageW(g_field, WM_SETFONT, (WPARAM)g_font, TRUE);
    }
    if (!g_brush || color_of(ground) != g_ground || color_of(ink) != g_ink) {
        g_ink = color_of(ink);
        g_ground = color_of(ground);
        if (g_brush) DeleteObject(g_brush);
        g_brush = CreateSolidBrush(g_ground);
        InvalidateRect(g_field, NULL, TRUE);
    }
    RECT bounds = {lroundf(x * scale), lroundf(y * scale), lroundf((x + w) * scale), lroundf((y + h) * scale)};
    if (EqualRect(&bounds, &g_bounds) && flags == g_flags) return;
    uint32_t before = g_flags;
    g_bounds = bounds;
    g_flags = flags;
    if ((flags ^ before) & FIELD_LOCKED) SendMessageW(g_field, EM_SETREADONLY, (flags & FIELD_LOCKED) != 0, 0);
    if (flags & FIELD_VISIBLE) {
        SetWindowPos(g_field, HWND_TOP, bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top,
                     SWP_NOACTIVATE | SWP_SHOWWINDOW);
    } else {
        if (GetFocus() == g_field) SetFocus(g_hwnd);
        ShowWindow(g_field, SW_HIDE);
    }
}

// Puts the keyboard into the field, behind its last letter.
void bsd_field_focus(void) {
    if (!g_field) return;
    SetFocus(g_field);
    int len = GetWindowTextLengthW(g_field);
    SendMessageW(g_field, EM_SETSEL, len, len);
}

// Replaces the text, which the app knows already.
void bsd_field_write(const uint8_t *text, uint64_t len) {
    if (!g_field) return;
    int wide_len = MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)len, NULL, 0);
    wchar_t *wide = malloc(((size_t)wide_len + 1) * sizeof(wchar_t));
    wchar_t *lines = malloc(((size_t)wide_len * 2 + 1) * sizeof(wchar_t));
    if (wide && lines) {
        utf8_to_wide(text, len, wide, wide_len + 1);
        int n = 0;
        for (int i = 0; wide[i]; i++) {
            if (wide[i] == L'\n') lines[n++] = L'\r';
            lines[n++] = wide[i];
        }
        lines[n] = 0;
        g_quiet = 1;
        SetWindowTextW(g_field, lines);
        g_quiet = 0;
        SendMessageW(g_field, EM_SETSEL, n, n);
    }
    free(wide);
    free(lines);
}

// Whether commands are offered, so the keys that choose one are not for the text.
void bsd_field_offers(bool on) { g_offers = on; }

// Writes over the letters `from` to `to`, as typing does, and puts the caret `past` the end of what was written. The app knows it already.
void bsd_field_type(uint32_t from, uint32_t to, const uint8_t *text, uint64_t len, uint32_t past) {
    wchar_t *lines = g_field ? field_lines() : NULL;
    int wide_len = MultiByteToWideChar(CP_UTF8, 0, (const char *)text, (int)len, NULL, 0);
    wchar_t *wide = malloc(((size_t)wide_len + 1) * sizeof(wchar_t));
    if (lines && wide) {
        utf8_to_wide(text, len, wide, wide_len + 1);
        SetFocus(g_field);
        g_quiet = 1;
        SendMessageW(g_field, EM_SETSEL, place_in_text(lines, (int)from), place_in_text(lines, (int)to));
        SendMessageW(g_field, EM_REPLACESEL, TRUE, (LPARAM)wide);
        g_quiet = 0;
        DWORD at = 0;
        SendMessageW(g_field, EM_GETSEL, 0, (LPARAM)&at);
        SendMessageW(g_field, EM_SETSEL, at + past, at + past);
        SendMessageW(g_field, EM_SCROLLCARET, 0, 0);
    }
    free(lines);
    free(wide);
}
