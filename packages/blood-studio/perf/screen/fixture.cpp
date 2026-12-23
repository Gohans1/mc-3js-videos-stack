// A window with a known cost, to check what probe.cpp reports: `fixture <delayMs>` answers a click
// and every scroll repaint that much later.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <windowsx.h>

#include <cstdlib>

static int delay, offset, clicks;

static void paint(HWND hwnd) {
  PAINTSTRUCT ps;
  HDC screen = BeginPaint(hwnd, &ps);
  RECT client;
  GetClientRect(hwnd, &client);
  HDC dc = CreateCompatibleDC(screen);
  HBITMAP bitmap = CreateCompatibleBitmap(screen, client.right, client.bottom);
  HGDIOBJ old = SelectObject(dc, bitmap);
  SelectObject(dc, GetStockObject(DC_BRUSH));
  const int row = 37;
  for (int y = -(offset % row); y < client.bottom; y += row) {
    int index = (y + offset) / row;
    SetDCBrushColor(dc, RGB((index * 53) % 256, (index * 97) % 256, (clicks % 2) ? 230 : 40));
    RECT band{0, y, client.right, y + row};
    FillRect(dc, &band, (HBRUSH)GetStockObject(DC_BRUSH));
  }
  BitBlt(screen, 0, 0, client.right, client.bottom, dc, 0, 0, SRCCOPY);
  SelectObject(dc, old);
  DeleteObject(bitmap);
  DeleteDC(dc);
  EndPaint(hwnd, &ps);
}

static LRESULT CALLBACK proc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
  switch (message) {
    case WM_PAINT:
      paint(hwnd);
      return 0;
    case WM_LBUTTONDOWN:
      Sleep(delay);
      clicks++;
      InvalidateRect(hwnd, nullptr, FALSE);
      return 0;
    case WM_MOUSEWHEEL:
      Sleep(delay);
      offset -= GET_WHEEL_DELTA_WPARAM(wp);
      if (offset < 0) offset = 0;
      InvalidateRect(hwnd, nullptr, FALSE);
      UpdateWindow(hwnd);
      return 0;
    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, message, wp, lp);
}

int main(int argc, char** argv) {
  delay = argc > 1 ? atoi(argv[1]) : 0;
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  WNDCLASSW wc{};
  wc.lpfnWndProc = proc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
  wc.lpszClassName = L"bench-fixture";
  RegisterClassW(&wc);
  RECT r{0, 0, 1600, 900};
  AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
  CreateWindowW(wc.lpszClassName, L"bench fixture", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 0, 0, r.right - r.left,
                r.bottom - r.top, nullptr, nullptr, wc.hInstance, nullptr);
  SetTimer(nullptr, 0, 60000, [](HWND, UINT, UINT_PTR, DWORD) { PostQuitMessage(1); });
  MSG msg;
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  return 0;
}
