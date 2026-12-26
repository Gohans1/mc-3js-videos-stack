// One sound at a time: Media Foundation decodes it, WASAPI plays it. Nothing here is loaded or
// started before the first sound, and the thread ends with the sound.
//
// A file Windows does not read ends as SOUND_UNREADABLE, and `sound.convert` makes another of it.
#define COBJMACROS
#define INITGUID
#include <windows.h>
#include <initguid.h>
#include <audioclient.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mmdeviceapi.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// The SDK declares these for C but defines them in no library.
static const CLSID ENUMERATOR = {0xBCDE0395, 0xE52F, 0x467C, {0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}};
static const IID ENUMERATOR_ID = {0xA95664D2, 0x9614, 0x4F35, {0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}};
static const IID CLIENT_ID = {0x1CB9AD4C, 0xDBFA, 0x4C32, {0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}};
static const IID RENDER_ID = {0xF294ACFC, 0x3146, 0x4483, {0xA7, 0xBF, 0xAD, 0xDC, 0xA7, 0xC2, 0x60, 0xE2}};
static const IID CLOCK_ID = {0xCD63314F, 0x3FBA, 0x4A1B, {0x81, 0x2C, 0xEF, 0x96, 0x35, 0x87, 0x28, 0xE7}};
static const IID VOLUME_ID = {0x93014887, 0x242D, 0x4068, {0x8A, 0x15, 0xCF, 0x5E, 0x93, 0xB9, 0x0F, 0xE3}};

enum { SOUND_NONE, SOUND_OPENING, SOUND_PLAYING, SOUND_PAUSED, SOUND_UNREADABLE, SOUND_NO_OUTPUT };

#define SECOND 10000000LL
// A stall of the decoder this long is not heard; the ear needs no more, and a pause drops the rest.
#define BUFFERED (SECOND / 10)
#define DRAW_EVERY_MS 33
// Frames that share one peak: below a hundredth of a second.
#define PEAK_FRAMES 256

// ---- decoding ----

typedef struct Track {
    IMFSourceReader *reader;
    WAVEFORMATEX *format;
    IMFMediaBuffer *buffer;
    BYTE *bytes;
    DWORD left;
    LONGLONG length;  // 0 while unknown
    LONGLONG target;  // after a seek: what lies before it is decoded and dropped
    int ended;
} Track;

static struct {
    HRESULT (WINAPI *startup)(ULONG, DWORD);
    HRESULT (WINAPI *shutdown)(void);
    HRESULT (WINAPI *media_type)(IMFMediaType **);
    HRESULT (WINAPI *wave_format)(IMFMediaType *, WAVEFORMATEX **, UINT32 *, UINT32);
    HRESULT (WINAPI *reader)(LPCWSTR, IMFAttributes *, IMFSourceReader **);
} g_mf;

static int is_web(const wchar_t *path) { return _wcsnicmp(path, L"http://", 7) == 0 || _wcsnicmp(path, L"https://", 8) == 0; }

static wchar_t *wide_path(const uint8_t *path, uint64_t len) {
    int n = MultiByteToWideChar(CP_UTF8, 0, (const char *)path, (int)len, NULL, 0);
    wchar_t *wide = calloc((size_t)n + 1, sizeof(wchar_t));
    if (!wide) return NULL;
    MultiByteToWideChar(CP_UTF8, 0, (const char *)path, (int)len, wide, n);
    if (!is_web(wide)) for (wchar_t *c = wide; *c; c++) if (*c == L'/') *c = L'\\';
    return wide;
}

static BOOL CALLBACK load_mf(PINIT_ONCE once, void *arg, void **out) {
    (void)once; (void)arg; (void)out;
    HMODULE plat = LoadLibraryExW(L"mfplat.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    HMODULE rw = LoadLibraryExW(L"mfreadwrite.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    // An edition of Windows without media features has neither.
    if (!plat || !rw) return TRUE;
    g_mf.startup = (void *)GetProcAddress(plat, "MFStartup");
    g_mf.shutdown = (void *)GetProcAddress(plat, "MFShutdown");
    g_mf.media_type = (void *)GetProcAddress(plat, "MFCreateMediaType");
    g_mf.wave_format = (void *)GetProcAddress(plat, "MFCreateWaveFormatExFromMFMediaType");
    g_mf.reader = (void *)GetProcAddress(rw, "MFCreateSourceReaderFromURL");
    return TRUE;
}

static int mf_ready(void) {
    static INIT_ONCE once = INIT_ONCE_STATIC_INIT;
    InitOnceExecuteOnce(&once, load_mf, NULL, NULL);
    return g_mf.startup && g_mf.shutdown && g_mf.media_type && g_mf.wave_format && g_mf.reader;
}

static int start_mf(const wchar_t *path) {
    return mf_ready() && SUCCEEDED(g_mf.startup(MF_VERSION, is_web(path) ? MFSTARTUP_FULL : MFSTARTUP_LITE));
}

static HRESULT ask_for(IMFSourceReader *reader, const GUID *subtype) {
    IMFMediaType *type = NULL;
    HRESULT hr = g_mf.media_type(&type);
    if (FAILED(hr)) return hr;
    IMFMediaType_SetGUID(type, &MF_MT_MAJOR_TYPE, &MFMediaType_Audio);
    IMFMediaType_SetGUID(type, &MF_MT_SUBTYPE, subtype);
    hr = IMFSourceReader_SetCurrentMediaType(reader, (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM, NULL, type);
    IMFMediaType_Release(type);
    return hr;
}

static void track_drop(Track *t) {
    if (!t->buffer) return;
    IMFMediaBuffer_Unlock(t->buffer);
    IMFMediaBuffer_Release(t->buffer);
    t->buffer = NULL;
    t->left = 0;
}

static void track_close(Track *t) {
    track_drop(t);
    if (t->format) CoTaskMemFree(t->format);
    if (t->reader) IMFSourceReader_Release(t->reader);
    memset(t, 0, sizeof(*t));
}

static int track_open(Track *t, const wchar_t *path) {
    memset(t, 0, sizeof(*t));
    if (FAILED(g_mf.reader(path, NULL, &t->reader))) return 0;
    IMFSourceReader_SetStreamSelection(t->reader, (DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE);
    IMFSourceReader_SetStreamSelection(t->reader, (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM, TRUE);
    IMFMediaType *type = NULL;
    UINT32 size = 0;
    int ok = (SUCCEEDED(ask_for(t->reader, &MFAudioFormat_PCM)) || SUCCEEDED(ask_for(t->reader, &MFAudioFormat_Float))) &&
             SUCCEEDED(IMFSourceReader_GetCurrentMediaType(t->reader, (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM, &type)) &&
             SUCCEEDED(g_mf.wave_format(type, &t->format, &size, 0)) && t->format->nBlockAlign > 0 && t->format->nSamplesPerSec > 0;
    if (type) IMFMediaType_Release(type);
    if (!ok) {
        track_close(t);
        return 0;
    }
    PROPVARIANT length;
    PropVariantInit(&length);
    if (SUCCEEDED(IMFSourceReader_GetPresentationAttribute(t->reader, (DWORD)MF_SOURCE_READER_MEDIASOURCE, &MF_PD_DURATION, &length)) &&
        length.vt == VT_UI8) {
        t->length = (LONGLONG)length.uhVal.QuadPart;
    }
    PropVariantClear(&length);
    return 1;
}

static int track_seek(Track *t, LONGLONG at) {
    track_drop(t);
    t->ended = 0;
    t->target = at;
    PROPVARIANT where;
    PropVariantInit(&where);
    where.vt = VT_I8;
    where.hVal.QuadPart = at;
    return SUCCEEDED(IMFSourceReader_SetCurrentPosition(t->reader, &GUID_NULL, &where));
}

// The next decoded piece, without what lies before a seek's target.
static int track_next(Track *t) {
    while (!t->ended) {
        DWORD flags = 0;
        LONGLONG at = 0;
        IMFSample *sample = NULL;
        HRESULT hr = IMFSourceReader_ReadSample(t->reader, (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM, 0, NULL, &flags, &at, &sample);
        if (FAILED(hr) || (flags & (MF_SOURCE_READERF_ENDOFSTREAM | MF_SOURCE_READERF_ERROR))) t->ended = 1;
        if (!sample) continue;
        hr = IMFSample_ConvertToContiguousBuffer(sample, &t->buffer);
        IMFSample_Release(sample);
        if (FAILED(hr) || FAILED(IMFMediaBuffer_Lock(t->buffer, &t->bytes, NULL, &t->left))) {
            if (SUCCEEDED(hr)) IMFMediaBuffer_Release(t->buffer);
            t->buffer = NULL;
            t->ended = 1;
            return 0;
        }
        LONGLONG frames = 0;
        if (at < t->target) frames = (t->target - at) * t->format->nSamplesPerSec / SECOND;
        LONGLONG early = frames * t->format->nBlockAlign;
        if (early < t->left) {
            t->bytes += early;
            t->left -= (DWORD)early;
            t->target = 0;
            return 1;
        }
        track_drop(t);
    }
    return 0;
}

// Up to `frames` frames; fewer only at the end.
static uint32_t track_read(Track *t, BYTE *out, uint32_t frames) {
    uint32_t done = 0;
    const DWORD block = t->format->nBlockAlign;
    while (done < frames) {
        if (t->left < block) {
            track_drop(t);
            if (!track_next(t)) break;
            continue;
        }
        uint32_t n = min(frames - done, t->left / block);
        memcpy(out + (size_t)done * block, t->bytes, (size_t)n * block);
        t->bytes += (size_t)n * block;
        t->left -= n * block;
        done += n;
    }
    return done;
}

// ---- the player ----

typedef struct Player {
    LONG refs;
    HANDLE told;
    SRWLOCK lock;
    // What the window wants.
    int quit;
    int play;
    LONGLONG seek;  // -1: nowhere
    float volume;
    // What is.
    int status;
    LONGLONG position;
    LONGLONG length;
    wchar_t *path;
} Player;

typedef struct Output {
    IAudioClient *client;
    IAudioRenderClient *render;
    IAudioClock *clock;
    IAudioStreamVolume *volume;
    HANDLE due;
    UINT32 frames;
    UINT64 rate;
    float loud;
    int running;
} Output;

// Only the window's thread touches the pointer itself.
static Player *g_player;
static void (*g_changed)(void);
static void (*g_moved)(void);

static void changed(void) { if (g_changed) g_changed(); }
static void moved(void) { if (g_moved) g_moved(); }

static void player_release(Player *p) {
    if (InterlockedDecrement(&p->refs) != 0) return;
    CloseHandle(p->told);
    free(p->path);
    free(p);
}

static void player_say(Player *p, int status) {
    AcquireSRWLockExclusive(&p->lock);
    int news = p->status != status;
    p->status = status;
    ReleaseSRWLockExclusive(&p->lock);
    if (news) changed();
}

static void output_close(Output *o) {
    if (o->client) IAudioClient_Stop(o->client);
    if (o->volume) IAudioStreamVolume_Release(o->volume);
    if (o->clock) IAudioClock_Release(o->clock);
    if (o->render) IAudioRenderClient_Release(o->render);
    if (o->client) IAudioClient_Release(o->client);
    if (o->due) CloseHandle(o->due);
    memset(o, 0, sizeof(*o));
}

static int output_open(Output *o, const WAVEFORMATEX *format) {
    memset(o, 0, sizeof(*o));
    o->loud = -1.0f;
    IMMDeviceEnumerator *devices = NULL;
    IMMDevice *device = NULL;
    HRESULT hr = CoCreateInstance(&ENUMERATOR, NULL, CLSCTX_ALL, &ENUMERATOR_ID, (void **)&devices);
    if (SUCCEEDED(hr)) hr = IMMDeviceEnumerator_GetDefaultAudioEndpoint(devices, eRender, eMultimedia, &device);
    if (SUCCEEDED(hr)) hr = IMMDevice_Activate(device, &CLIENT_ID, CLSCTX_ALL, NULL, (void **)&o->client);
    // Windows converts whatever the file has to what the device plays.
    if (SUCCEEDED(hr)) hr = IAudioClient_Initialize(o->client, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | AUDCLNT_STREAMFLAGS_NOPERSIST,
        BUFFERED, 0, format, NULL);
    if (SUCCEEDED(hr)) hr = (o->due = CreateEventW(NULL, FALSE, FALSE, NULL)) ? S_OK : E_FAIL;
    if (SUCCEEDED(hr)) hr = IAudioClient_SetEventHandle(o->client, o->due);
    if (SUCCEEDED(hr)) hr = IAudioClient_GetBufferSize(o->client, &o->frames);
    if (SUCCEEDED(hr)) hr = IAudioClient_GetService(o->client, &RENDER_ID, (void **)&o->render);
    if (SUCCEEDED(hr)) hr = IAudioClient_GetService(o->client, &CLOCK_ID, (void **)&o->clock);
    if (SUCCEEDED(hr)) hr = IAudioClient_GetService(o->client, &VOLUME_ID, (void **)&o->volume);
    if (SUCCEEDED(hr)) hr = IAudioClock_GetFrequency(o->clock, &o->rate);
    if (device) IMMDevice_Release(device);
    if (devices) IMMDeviceEnumerator_Release(devices);
    if (SUCCEEDED(hr) && o->rate > 0) return 1;
    output_close(o);
    return 0;
}

static void output_volume(Output *o, float loud) {
    if (loud == o->loud) return;
    o->loud = loud;
    UINT32 channels = 0;
    IAudioStreamVolume_GetChannelCount(o->volume, &channels);
    for (UINT32 i = 0; i < channels; i++) IAudioStreamVolume_SetChannelVolume(o->volume, i, loud);
}

// Fills the free part of the device's buffer, going round at the end of the sound. 0: the device is
// gone; -1: there is nothing in the sound.
static int output_fill(Output *o, Track *t, LONGLONG *decoded, LONGLONG *whole) {
    UINT32 waiting = 0;
    if (FAILED(IAudioClient_GetCurrentPadding(o->client, &waiting))) return 0;
    UINT32 free_frames = o->frames - waiting;
    if (free_frames == 0) return 1;
    BYTE *out = NULL;
    if (FAILED(IAudioRenderClient_GetBuffer(o->render, free_frames, &out))) return 0;
    UINT32 done = 0;
    int empty_rounds = 0;
    while (done < free_frames && empty_rounds < 2) {
        uint32_t n = track_read(t, out + (size_t)done * t->format->nBlockAlign, free_frames - done);
        done += n;
        *decoded += n;
        if (done == free_frames) break;
        // The end: now the length is known to the frame, whatever the file said.
        if (*decoded > 0) *whole = *decoded;
        empty_rounds = n ? 0 : empty_rounds + 1;
        *decoded = 0;
        if (!track_seek(t, 0)) break;
    }
    int alive = SUCCEEDED(IAudioRenderClient_ReleaseBuffer(o->render, done, 0));
    return alive && done == 0 ? -1 : alive;
}

static void play_until_told(Player *p, Track *t) {
    Output o = {0};
    const LONGLONG rate = t->format->nSamplesPerSec;
    LONGLONG base = 0, decoded = 0, whole = 0;  // in frames: where the output's clock began, what is decoded, the length
    ULONGLONG drawn = 0;
    int lost = 0, failures = 0;
    for (;;) {
        AcquireSRWLockExclusive(&p->lock);
        int quit = p->quit, play = p->play;
        LONGLONG seek = p->seek;
        float volume = p->volume;
        LONGLONG here = p->position;
        p->seek = -1;
        ReleaseSRWLockExclusive(&p->lock);
        if (quit) break;

        // Opening the device again after it went (headphones pulled out) goes on where it was.
        if (!o.client && play) {
            if (failures > 2 || !output_open(&o, t->format)) {
                lost = 1;
                failures = 0;
                player_say(p, SOUND_NO_OUTPUT);
                WaitForSingleObject(p->told, INFINITE);
                continue;
            }
            if (lost && seek < 0) seek = here;
            lost = 0;
        }
        if (seek >= 0) {
            if (o.client) {
                IAudioClient_Stop(o.client);
                IAudioClient_Reset(o.client);
                o.running = 0;
            }
            if (t->length > 0 && seek > t->length) seek = t->length;
            track_seek(t, seek);
            base = decoded = seek * rate / SECOND;
            AcquireSRWLockExclusive(&p->lock);
            p->position = seek;
            ReleaseSRWLockExclusive(&p->lock);
            changed();
        }
        if (!play) {
            if (o.running) IAudioClient_Stop(o.client);
            o.running = 0;
            player_say(p, SOUND_PAUSED);
            WaitForSingleObject(p->told, INFINITE);
            continue;
        }
        output_volume(&o, volume);
        int alive = output_fill(&o, t, &decoded, &whole);
        if (alive < 0) {
            player_say(p, SOUND_UNREADABLE);
            break;
        }
        if (alive && !o.running) {
            alive = SUCCEEDED(IAudioClient_Start(o.client));
            o.running = alive;
        }
        UINT64 ticks = 0;
        if (alive) alive = SUCCEEDED(IAudioClock_GetPosition(o.clock, &ticks, NULL));
        if (!alive) {
            output_close(&o);
            lost = 1;
            failures++;
            continue;
        }
        LONGLONG at = base + (LONGLONG)((double)ticks / (double)o.rate * (double)rate);
        if (whole > 0) at %= whole;
        ULONGLONG now = GetTickCount64();
        AcquireSRWLockExclusive(&p->lock);
        if (p->seek < 0) p->position = at * SECOND / rate;
        if (whole > 0) p->length = whole * SECOND / rate;
        ReleaseSRWLockExclusive(&p->lock);
        if (ticks > 0) {
            failures = 0;
            player_say(p, SOUND_PLAYING);
        }
        if (now - drawn > DRAW_EVERY_MS) {
            drawn = now;
            moved();
        }
        HANDLE either[2] = {p->told, o.due};
        // A device that went without a word gives no more signs.
        if (WaitForMultipleObjects(2, either, FALSE, 2000) == WAIT_TIMEOUT) {
            output_close(&o);
            lost = 1;
            failures++;
        }
    }
    output_close(&o);
}

static DWORD WINAPI player_main(void *arg) {
    Player *p = arg;
    int com = SUCCEEDED(CoInitializeEx(NULL, COINIT_MULTITHREADED));
    int ready = start_mf(p->path);
    Track track = {0};
    if (ready && track_open(&track, p->path)) {
        AcquireSRWLockExclusive(&p->lock);
        p->length = track.length;
        ReleaseSRWLockExclusive(&p->lock);
        play_until_told(p, &track);
        track_close(&track);
    } else {
        player_say(p, SOUND_UNREADABLE);
    }
    if (ready) g_mf.shutdown();
    if (com) CoUninitialize();
    player_release(p);
    return 0;
}

// ---- exports: the window's thread ----

// Called on the sound's thread: `changed` when it starts, stops or fails, `moved` while it plays.
void sound_on(void (*changed_)(void), void (*moved_)(void)) {
    g_changed = changed_;
    g_moved = moved_;
}

void sound_close(void) {
    Player *p = g_player;
    if (!p) return;
    g_player = NULL;
    AcquireSRWLockExclusive(&p->lock);
    p->quit = 1;
    ReleaseSRWLockExclusive(&p->lock);
    SetEvent(p->told);
    player_release(p);
}

// Plays a file or a web address from its start, round and round, in place of what played before.
void sound_open(const uint8_t *path, uint64_t len, float volume) {
    sound_close();
    Player *p = calloc(1, sizeof(Player));
    if (!p) return;
    p->path = wide_path(path, len);
    p->refs = 2;
    p->told = CreateEventW(NULL, FALSE, FALSE, NULL);
    InitializeSRWLock(&p->lock);
    p->play = 1;
    p->seek = -1;
    p->volume = volume;
    p->status = SOUND_OPENING;
    HANDLE thread = p->path && p->told ? CreateThread(NULL, 0, player_main, p, 0, NULL) : NULL;
    if (!thread) {
        if (p->told) CloseHandle(p->told);
        free(p->path);
        free(p);
        return;
    }
    CloseHandle(thread);
    g_player = p;
}

// `seek_us` below 0 stays where it is.
void sound_set(uint32_t play, int64_t seek_us, float volume) {
    Player *p = g_player;
    if (!p) return;
    AcquireSRWLockExclusive(&p->lock);
    p->play = play != 0;
    // Tried again, it says again how that went.
    if (p->status == SOUND_NO_OUTPUT) p->status = SOUND_OPENING;
    if (seek_us >= 0) p->seek = p->position = seek_us * 10;
    p->volume = volume;
    ReleaseSRWLockExclusive(&p->lock);
    SetEvent(p->told);
}

// The status, and the position and the length in microseconds.
void sound_state(uint64_t *out, uint64_t cap) {
    if (cap < 3) return;
    memset(out, 0, 3 * sizeof(*out));
    Player *p = g_player;
    if (!p) return;
    AcquireSRWLockShared(&p->lock);
    out[0] = (uint64_t)p->status;
    out[1] = (uint64_t)(p->position / 10);
    out[2] = (uint64_t)(p->length / 10);
    ReleaseSRWLockShared(&p->lock);
}

// ---- exports: any thread, no device ----

static float loudness(const BYTE *at, int bits, int is_float) {
    if (is_float) {
        float x;
        memcpy(&x, at, 4);
        return x < 0 ? -x : x;
    }
    switch (bits) {
    case 8: return (float)abs(at[0] - 128) / 128.0f;
    case 16: return (float)abs((int16_t)(at[0] | at[1] << 8)) / 32768.0f;
    case 24: return (float)abs((int32_t)((uint32_t)at[0] << 8 | (uint32_t)at[1] << 16 | (uint32_t)at[2] << 24) >> 8) / 8388608.0f;
    case 32: {
        int32_t x;
        memcpy(&x, at, 4);
        return (float)(x < 0 ? -(double)x : (double)x) / 2147483648.0f;
    }
    }
    return 0.0f;
}

static int is_float_format(const WAVEFORMATEX *f) {
    if (f->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) return 1;
    return f->wFormatTag == WAVE_FORMAT_EXTENSIBLE && ((const WAVEFORMATEXTENSIBLE *)f)->SubFormat.Data1 == WAVE_FORMAT_IEEE_FLOAT;
}

// Fills `out` with the loudest of each equal part of the sound, 0 to 1. Answers how many frames
// there are from `from_us` on; 0 when Windows cannot read the file.
uint64_t sound_peaks(const uint8_t *path, uint64_t len, int64_t from_us, float *out, uint64_t cap) {
    wchar_t *wide = wide_path(path, len);
    if (!wide) return 0;
    uint64_t frames = 0, pieces = 0, room = 0;
    float *peaks = NULL;
    BYTE *piece = NULL;
    int com = SUCCEEDED(CoInitializeEx(NULL, COINIT_MULTITHREADED));
    int ready = start_mf(wide);
    Track t = {0};
    if (ready && track_open(&t, wide)) {
        const int channels = t.format->nChannels, bits = t.format->wBitsPerSample, is_float = is_float_format(t.format);
        const DWORD block = t.format->nBlockAlign;
        piece = malloc((size_t)block * PEAK_FRAMES);
        if (piece && (from_us <= 0 || track_seek(&t, from_us * 10))) {
            for (uint32_t got; (got = track_read(&t, piece, PEAK_FRAMES)) > 0;) {
                if (pieces == room) {
                    float *more = realloc(peaks, (size_t)(room = room ? room * 2 : 1024) * sizeof(float));
                    if (!more) break;
                    peaks = more;
                }
                float peak = 0.0f;
                for (uint32_t i = 0; i < got; i++)
                    for (int c = 0; c < channels; c++) {
                        float x = loudness(piece + (size_t)i * block + (size_t)c * (size_t)(bits / 8), bits, is_float);
                        if (x > peak) peak = x;
                    }
                peaks[pieces++] = peak;
                frames += got;
            }
        }
        for (uint64_t i = 0; i < cap; i++) {
            uint64_t from = i * pieces / cap, to = max(from + 1, (i + 1) * pieces / cap);
            out[i] = 0.0f;
            for (uint64_t k = from; k < to && k < pieces; k++) out[i] = max(out[i], min(peaks[k], 1.0f));
        }
        track_close(&t);
    }
    free(piece);
    free(peaks);
    free(wide);
    if (ready) g_mf.shutdown();
    if (com) CoUninitialize();
    return frames;
}
