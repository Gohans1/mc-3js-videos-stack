// What host.c and field.c share.
#pragma once
#include <windows.h>
#include <stdint.h>

extern HWND g_hwnd;

void utf8_to_wide(const uint8_t *src, uint64_t len, wchar_t *dst, int cap);
// Hands `kind\tbody` to the app.
void push_bytes(const char *kind, const void *body, size_t body_len);
void push_message(const char *kind, const wchar_t *body);

// What the field and dropped files need of the window; nonzero when `answer` is all there is to say.
int field_message(UINT msg, WPARAM wp, LPARAM lp, LRESULT *answer);
