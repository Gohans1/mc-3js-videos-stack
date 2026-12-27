import { paint } from './paint.js'

const JPEG = 'image/jpeg'
const QUALITY = 0.85
/** A frame this near to the moment wanted is that moment. */
const NEAR_S = 0.12
const SEEK_WITHIN_MS = 1500
const OPEN_WITHIN_MS = 8000
const SAME_S = 0.004
const CROP_PX = 480
const CROP_PART = 0.34

const videoOf = (film, path, version, light) =>
  `api/films/${encodeURIComponent(film)}/video?${new URLSearchParams({ path, v: version, ...(light ? { light: '1' } : {}) })}`

/** Resolves once `video` has a frame of `at`; false when it takes too long. */
function standAt(video, at, within) {
  return new Promise(resolve => {
    const events = ['seeked', 'loadeddata', 'canplay', 'error']
    const done = ok => {
      clearTimeout(late)
      for (const name of events) video.removeEventListener(name, look)
      resolve(ok)
    }
    const look = () => {
      if (video.error) return done(false)
      if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - at) <= 0.015) done(true)
    }
    const late = setTimeout(done, within, false)
    for (const name of events) video.addEventListener(name, look)
    if (Math.abs(video.currentTime - at) > 0.015) video.currentTime = at
    look()
  })
}

function createVideo() {
  const video = document.createElement('video')
  video.playsInline = true
  video.preload = 'auto'
  return video
}

function forget(video) {
  video.pause()
  video.removeAttribute('src')
  video.load()
}

function frameOf(video, width, height, items) {
  const canvas = new OffscreenCanvas(width, height)
  const g = canvas.getContext('2d')
  g.drawImage(video, 0, 0, width, height)
  paint(g, items)
  return toAddress(canvas, QUALITY)
}

function partOf(video, [x, y]) {
  const { videoWidth: w, videoHeight: h } = video
  const side = Math.max(32, Math.round(Math.min(w, h) * CROP_PART))
  const left = Math.max(0, Math.min(w - side, x * w - side / 2))
  const top = Math.max(0, Math.min(h - side, y * h - side / 2))
  const canvas = new OffscreenCanvas(CROP_PX, CROP_PX)
  canvas.getContext('2d').drawImage(video, left, top, side, side, 0, 0, CROP_PX, CROP_PX)
  return toAddress(canvas, QUALITY)
}

export async function toAddress(canvas, quality) {
  const blob = await canvas.convertToBlob({ type: JPEG, quality })
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/**
 * The one thing of a film's room that Blood does not do itself: a video, and pictures of it. The room
 * decides everything; this carries out its orders and tells what the video does.
 */
export function createVideoStage(tell) {
  const video = createVideo()
  let turn = 0
  let loaded = null
  let shown = false
  let clock = 0
  let wanted = null

  const time = () => tell({ Time: { turn, t: wanted ?? video.currentTime, playing: !video.paused && !video.ended } })

  function run() {
    cancelAnimationFrame(clock)
    const step = () => {
      if (video.paused || video.ended) return
      time()
      clock = requestAnimationFrame(step)
    }
    clock = requestAnimationFrame(step)
  }

  /** A slider asks for more places than a video can go to: only the newest one counts. */
  function go() {
    if (wanted === null || video.readyState < 1 || video.seeking) return
    const to = wanted
    wanted = null
    if (Math.abs(video.currentTime - to) > SAME_S) video.currentTime = to
    else time()
  }

  function show() {
    if (shown || video.error || video.seeking || !video.videoWidth || video.readyState < 2) return
    shown = true
    tell({ Shows: { turn, width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0 } })
  }

  const on = {
    loadedmetadata() {
      // A file with sound alone has nothing to look at.
      if (!video.videoWidth) return tell({ Failed: { turn } })
      go()
      show()
    },
    loadeddata: show,
    canplay: show,
    seeked() {
      go()
      show()
      if (shown && !video.seeking) time()
    },
    play: run,
    playing: () => tell({ Waiting: { turn, waiting: false } }),
    waiting: () => !video.paused && tell({ Waiting: { turn, waiting: true } }),
    pause: time,
    ended: time,
    error() {
      if (video.error?.code !== MediaError.MEDIA_ERR_ABORTED && video.hasAttribute('src')) tell({ Failed: { turn } })
    },
  }
  for (const [name, handler] of Object.entries(on)) video.addEventListener(name, handler)

  const volume = value => {
    video.muted = value === 0
    if (value > 0) video.volume = value
  }

  async function capture({ id, film, path, version, width, height, still, more, middle }) {
    const out = { id, frame: '', crop: '', more: [] }
    const live = shown && loaded?.path === path && loaded.version === version ? video : null
    let own = null
    /** The video at `at`: the one on the screen when it stands there, else one of its own. */
    const at = async moment => {
      if (live && !live.seeking && Math.abs(live.currentTime - moment) <= NEAR_S) return live
      if (own === false) return null
      if (!own) {
        own = createVideo()
        own.muted = true
        own.src = videoOf(film, path, version, false)
        if (!await standAt(own, moment, OPEN_WITHIN_MS)) {
          forget(own)
          own = false
          return null
        }
        return own
      }
      return await standAt(own, moment, SEEK_WITHIN_MS) ? own : null
    }
    try {
      const source = await at(still.at)
      if (source) {
        // Both at once, before the video on the screen moves on.
        const pictures = [frameOf(source, width, height, still.items), middle.length ? partOf(source, middle) : '']
        ;[out.frame, out.crop] = await Promise.all(pictures)
      }
      for (const { t, at: moment, items } of more) {
        const other = await at(moment)
        if (other) out.more.push({ t, img: await frameOf(other, width, height, items) })
      }
    } catch (error) {
      console.warn(`A picture of the video is missing: ${error.message}`)
    }
    if (own) forget(own)
    tell({ Captured: out })
  }

  return {
    element: video,
    perform: {
      Load(order) {
        cancelAnimationFrame(clock)
        turn = order.turn
        loaded = order
        shown = false
        wanted = order.at
        volume(order.volume)
        video.src = videoOf(order.film, order.path, order.version, order.light)
        video.defaultPlaybackRate = video.playbackRate = order.rate
      },
      Unload() {
        cancelAnimationFrame(clock)
        loaded = null
        shown = false
        forget(video)
      },
      Play: () => video.play().catch(time),
      Pause: () => video.pause(),
      Seek({ to }) {
        wanted = to
        go()
      },
      Rate({ rate }) { video.defaultPlaybackRate = video.playbackRate = rate },
      Volume: order => volume(order.volume),
      Capture: capture,
    },
  }
}
