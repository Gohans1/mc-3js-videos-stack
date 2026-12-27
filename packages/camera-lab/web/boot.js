import { start } from './host.js'
import { EV } from './abi.js'
import { PRESET_BY_ID, createCameraLabEngine, sampleVelocityCurve, serializeSkyManifest } from './engine.js'
import { createPortals } from './portals.js'
import { createBridge } from './bridge.js'

const EV_KEY_UP = 18
const RETRY_MS = 2000
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const surface = document.getElementById('surface')
const stage = document.getElementById('stage')
const reticle = document.getElementById('reticle')
const contextLost = document.getElementById('context-lost')
const errorEl = document.getElementById('error')
const toastEl = document.getElementById('toast')
const toastTitle = document.getElementById('toast-title')
const toastDesc = document.getElementById('toast-desc')
const shieldLeft = document.getElementById('shield-left')
const shieldTop = document.getElementById('shield-top')
const shieldBottom = document.getElementById('shield-bottom')
const shieldRight = document.getElementById('shield-right')

let app = null
let engine = null
let presets = null
let dances = null
let assets = null
let draining = false
let hashTimer = null
let pendingHash = null
let toastTimer = null
let telemetryTimer = null
let stateTimer = null
let lastState = null
let speedsKey = ''
let agentSeq = 0
let early = []
let controlFocused = false
const pendingAgents = new Map()
const pressed = new Set()
const toolController = new AbortController()

const portals = createPortals(document.getElementById('portals'), {
  urlAt(slot) {
    if (slot >= 0x30000) {
      const asset = assets?.assets[slot % 0x10000]
      return asset ? `/thumbs/assets/${asset.id}.webp` : ''
    }
    if (slot >= 0x20000) {
      const dance = dances?.dances[slot - 0x20000]
      return dance ? `/thumbs/dances/${dance.id}.webp` : ''
    }
    if (slot >= 0x10000) {
      const preset = presets?.presets[slot - 0x10000]
      return preset ? `/thumbs/camera/${preset.id}.webp` : ''
    }
    return ''
  },
  blurred: slot => slot >= 0x40000,
})

function report(error) {
  if (errorEl) {
    errorEl.hidden = false
    errorEl.textContent = error?.message ?? String(error)
  }
  console.error(error)
}

function withBuffer(length, use) {
  const { exports } = app.ui
  const pointer = exports.blood_alloc(length, 16) >>> 0
  if (!pointer) throw Error(`Wasm allocation failed (${length} bytes)`)
  try {
    return use(pointer)
  } finally {
    exports.blood_free(pointer, length)
  }
}

function push(inbound) {
  if (!app) return
  const bytes = encoder.encode(JSON.stringify(inbound))
  const accepted = withBuffer(bytes.length, pointer => {
    new Uint8Array(app.ui.exports.memory.buffer, pointer, bytes.length).set(bytes)
    return app.ui.exports.push_inbox(app.ui.handle, pointer, bytes.length)
  })
  if (!accepted) throw Error(`Blood rejected ${JSON.stringify(inbound).slice(0, 80)}`)
  app.send()
}

function readOutbox(capacity = 65536) {
  let needed = 0
  const effects = withBuffer(capacity, pointer => {
    needed = app.ui.exports.drain_outbox(app.ui.handle, pointer, capacity) >>> 0
    if (!needed || needed > capacity) return []
    return JSON.parse(decoder.decode(new Uint8Array(app.ui.exports.memory.buffer, pointer, needed)))
  })
  if (needed > capacity) return readOutbox(needed)
  return effects
}

async function drain() {
  if (draining || !app) return
  draining = true
  try {
    while (app) {
      const effects = readOutbox()
      if (!effects.length) break
      for (const effect of effects) await perform(effect)
    }
  } catch (error) {
    report(error)
  } finally {
    draining = false
  }
}

async function perform(effect) {
  if (typeof effect === 'string') return performKind(effect, {})
  for (const [kind, value] of Object.entries(effect)) await performKind(kind, value)
}

async function performKind(kind, value) {
  switch (kind) {
    case 'Engine':
      await applyCalls(value.calls)
      break
    case 'Copy':
      navigator.clipboard?.writeText(value.text)?.catch(() => {})
      break
    case 'Open':
      window.open(value.url, '_blank', 'noopener,noreferrer')
      break
    case 'Toast':
      showToast(value.title, value.description)
      break
    case 'Address':
      scheduleAddress(value.hash)
      break
    case 'SaveSidebar':
      try {
        localStorage.setItem('camera-lab.sidebarWidth', String(Math.round(value.width)))
        localStorage.setItem('camera-lab.sidebarCollapsed', value.collapsed ? '1' : '0')
      } catch {}
      break
    case 'StageRect':
      setStageRect(value)
      break
    case 'Tools':
      registerTools(value.defs)
      break
    case 'AgentReply': {
      const pending = pendingAgents.get(value.id)
      pendingAgents.delete(value.id)
      pending?.resolve(value.result)
      break
    }
    case 'AgentCapture':
      await captureAgent(value.id, value.opts)
      break
    case 'AgentFinish':
      await finishAgent(value.id)
      break
  }
}

function showToast(title, description) {
  if (!toastEl) return
  toastTitle.textContent = title ?? ''
  toastDesc.textContent = description ?? ''
  toastEl.style.display = 'flex'
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastTimer = null
    toastEl.style.display = 'none'
  }, 2400)
}

function scheduleAddress(hash) {
  pendingHash = hash
  if (hashTimer) clearTimeout(hashTimer)
  hashTimer = setTimeout(() => {
    hashTimer = null
    writeAddress()
  }, 120)
}

function writeAddress() {
  if (hashTimer) { clearTimeout(hashTimer); hashTimer = null }
  const next = pendingHash
  pendingHash = null
  if (next && location.hash !== next) history.replaceState(null, '', next)
}

function setStageRect({ x, y, w, h }) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  stage.style.left = `${x}px`
  stage.style.top = `${y}px`
  stage.style.width = `${w}px`
  stage.style.height = `${h}px`
  shieldLeft.style.cssText = `left:0;top:0;width:${x}px;height:${vh}px`
  shieldTop.style.cssText = `left:${x}px;top:0;width:${w}px;height:${y}px`
  shieldBottom.style.cssText = `left:${x}px;top:${y + h}px;width:${w}px;height:${Math.max(0, vh - y - h)}px`
  shieldRight.style.cssText = `left:${x + w}px;top:${y}px;width:${Math.max(0, vw - x - w)}px;height:${h}px`
}

async function applyCalls(calls) {
  if (!engine) {
    early.push(...calls)
    return
  }
  for (const call of calls) {
    if (typeof call === 'string') {
      applyUnit(call)
      continue
    }
    const [kind, arg] = Object.entries(call)[0]
    switch (kind) {
      case 'SetDomain': await engine.setDomain(arg.domain); break
      case 'SelectPreset': engine.selectPreset(arg.id); break
      case 'SelectDance': await engine.selectDance(arg.id); break
      case 'SelectAsset': await engine.selectAsset(arg.id); break
      case 'SetDanceAngle': engine.setDanceAngle(arg.angle); break
      case 'SetAssetAngle': engine.setAssetAngle(arg.angle); break
      case 'SetAssetCutaway': engine.setAssetCutaway(arg.cutaway); break
      case 'ResetStageView': engine.resetStageView(); break
      case 'SetParam': engine.setParam(arg.key, arg.value); break
      case 'ResetParams': engine.resetParams(); break
      case 'Seek': engine.seek(arg.t); break
      case 'SetPlaying': engine.setPlaying(arg.playing); break
      case 'SetLoop': engine.setLoop(arg.loop); break
      case 'SetPlaybackRate': engine.setPlaybackRate(arg.rate); break
      case 'SetViewMode': engine.setViewMode(arg.mode); break
      case 'SetCompare': {
        let id = null
        if (arg.id === 'Keep') id = engine.getState().compareId
        else if (arg.id === 'Clear') id = null
        else if (arg.id && typeof arg.id === 'object' && arg.id.Set) id = arg.id.Set.id
        engine.setCompare(arg.enabled, id)
        break
      }
      case 'SetGuides': engine.setGuides(arg.guides); break
      case 'SetTheme': {
        const root = document.documentElement
        root.dataset.themeSwitching = 'true'
        root.dataset.theme = 'dark'
        root.style.colorScheme = 'dark'
        const meta = document.querySelector('meta[name="theme-color"]')
        if (meta) meta.setAttribute('content', '#100F0F')
        requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.themeSwitching }))
        engine.setTheme(arg.theme)
        break
      }
      case 'SetSkyState': engine.setSkyState(arg.patch); break
      case 'SetSkyPreset': engine.setSkyPreset(arg.preset); break
      case 'SetSunAzimuth': engine.setSunAzimuth(arg.deg); break
      case 'SetSunElevation': engine.setSunElevation(arg.deg); break
      case 'SetExposure': engine.setExposure(arg.ev); break
      case 'ResetSky': engine.resetSky(); break
      case 'SetFlySpeed': engine.setFlySpeed(arg.mps); break
      case 'SetMoveMode': engine.setMoveMode(arg.mode); break
      case 'FlightPress': engine.flightPress(arg.code, arg.at); break
      case 'FlightRelease': engine.flightRelease(arg.code); break
      case 'FlightClear': engine.flightClear(); break
      case 'PrefetchDance': engine.prefetchDance(arg.id); break
      case 'PrefetchAsset': engine.prefetchAsset(arg.id); break
      case 'TapFocus': engine.tapFocus(arg.x, arg.y); break
    }
  }
  push({ Telemetry: { telemetry: engine.getTelemetry() } })
}

function applyUnit(name) {
  if (name === 'ResetStageView') engine.resetStageView()
  else if (name === 'ResetParams') engine.resetParams()
  else if (name === 'ResetSky') engine.resetSky()
  else if (name === 'FlightClear') engine.flightClear()
}

function callAgent(name, input) {
  return new Promise((resolve, reject) => {
    if (!engine) return reject(Error('Camera Lab engine is not mounted yet.'))
    const id = ++agentSeq
    pendingAgents.set(id, { resolve, reject })
    try {
      push({ AgentCall: { id, name, input: input ?? {} } })
    } catch (error) {
      pendingAgents.delete(id)
      reject(error)
    }
  })
}

async function finishAgent(id) {
  if (!engine) return
  const state = engine.getState()
  const telemetry = engine.getTelemetry()
  const prompt = engine.getDirectorPrompt()
  const spec = engine.getStructuredSpec()
  push({ AgentApplied: { id, state, telemetry, prompt, spec } })
}

async function captureAgent(id, opts) {
  if (!engine) return
  const shot = engine.captureFrame({
    mime: opts.mime ?? 'image/png',
    quality: opts.quality ?? 0.92,
    width: opts.width,
    height: opts.height,
  })
  push({
    AgentCaptureResult: {
      id,
      width: shot.width,
      height: shot.height,
      data_url: shot.dataUrl,
      telemetry: engine.getTelemetry(),
    },
  })
}

function registerTools(defs) {
  const mc = document.modelContext
  if (!mc?.registerTool) return
  const ready = Promise.all(defs.map(def => mc.registerTool({
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema,
    annotations: def.annotations,
    execute: input => callAgent(def.name, input),
  }, { signal: toolController.signal }))).catch(error => {
    if (!toolController.signal.aborted) console.warn('Camera Lab could not register WebMCP tools.', error)
  })
  mc.waitForToolsUntil?.(ready)
}

function sameExceptT(a, b) {
  if (!a || !b) return false
  if (a.domain !== b.domain || a.presetId !== b.presetId || a.compareEnabled !== b.compareEnabled || a.compareId !== b.compareId) return false
  if (a.playing !== b.playing || a.loop !== b.loop || a.playbackRate !== b.playbackRate) return false
  if (a.viewMode !== b.viewMode || a.theme !== b.theme || a.danceId !== b.danceId || a.danceAngle !== b.danceAngle) return false
  if (a.danceLoading !== b.danceLoading || a.assetId !== b.assetId || a.assetAngle !== b.assetAngle) return false
  if (a.assetCutaway !== b.assetCutaway || a.assetLoading !== b.assetLoading || a.flySpeed !== b.flySpeed || a.moveMode !== b.moveMode) return false
  if (a.skyPreset !== b.skyPreset || a.sunAzimuth !== b.sunAzimuth || a.sunElevation !== b.sunElevation || a.exposure !== b.exposure) return false
  if ((a.guides ?? []).join(',') !== (b.guides ?? []).join(',')) return false
  const pa = a.params ?? {}
  const pb = b.params ?? {}
  for (const key of ['fov', 'distance', 'height', 'roll', 'speed', 'focusDist', 'aperture', 'shake', 'intensity']) {
    if (pa[key] !== pb[key]) return false
  }
  return true
}

function pushState(state) {
  lastState = state
  push({ State: { state } })
  pushSpeeds(state)
}

function pushSpeeds(state) {
  const preset = PRESET_BY_ID[state.presetId]
  const shown = state.domain === 'camera' && preset && (preset.showSpeedCurve || preset.category === 'motion')
  const key = shown ? JSON.stringify([state.presetId, state.params]) : ''
  if (key === speedsKey) return
  speedsKey = key
  push({ Speeds: { points: shown ? sampleVelocityCurve(preset, state.params, 48).map(sample => sample.speedNorm) : [] } })
}

function scheduleTelemetry() {
  if (telemetryTimer) return
  telemetryTimer = setTimeout(() => {
    telemetryTimer = null
    if (engine) push({ Telemetry: { telemetry: engine.getTelemetry() } })
  }, 50)
}

function ndcFromLayout(localX, localY, cssWidth, cssHeight, layout, compareEnabled, viewMode) {
  if (cssWidth <= 0 || cssHeight <= 0 || layout.width <= 0 || layout.height <= 0) return null
  if (viewMode === 'director' && !compareEnabled) return null
  const px = (localX / cssWidth) * layout.width
  const pyFromBottom = ((cssHeight - localY) / cssHeight) * layout.height
  const r = layout.cameraA
  const hitCameraA = px >= r.x && px <= r.x + r.w && pyFromBottom >= r.y && pyFromBottom <= r.y + r.h
  if (!hitCameraA || r.w <= 0 || r.h <= 0) return null
  return {
    ndcX: ((px - r.x) / r.w) * 2 - 1,
    ndcY: ((pyFromBottom - r.y) / r.h) * 2 - 1,
  }
}

function showReticle(x, y) {
  if (!reticle) return
  reticle.style.left = `${x}px`
  reticle.style.top = `${y}px`
  reticle.classList.remove('show')
  void reticle.offsetWidth
  reticle.classList.add('show')
}

function bindStage() {
  let tapStart = null
  stage.addEventListener('pointerdown', event => {
    if (!engine || engine.getState().domain !== 'camera') return
    tapStart = { x: event.clientX, y: event.clientY, at: performance.now() }
  })
  stage.addEventListener('pointerup', event => {
    const start = tapStart
    tapStart = null
    if (!engine || engine.getState().domain !== 'camera' || !start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return
    if (performance.now() - start.at > 320) return
    const rect = stage.getBoundingClientRect()
    const localX = event.clientX - rect.left
    const localY = event.clientY - rect.top
    const state = engine.getState()
    const layout = engine.getTelemetry().layout
    const ndc = ndcFromLayout(localX, localY, rect.width, rect.height, layout, state.compareEnabled, state.viewMode)
    if (!ndc) return
    const hit = engine.tapFocus(ndc.ndcX, ndc.ndcY)
    if (hit !== null) showReticle(localX, localY)
  })
  stage.addEventListener('contextmenu', event => {
    if (engine && engine.getState().domain !== 'camera') event.preventDefault()
  })
  stage.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    if (contextLost) contextLost.hidden = false
  })
  stage.addEventListener('webglcontextrestored', () => {
    if (contextLost) contextLost.hidden = true
  })
}

const NAMED_KEYS = { ArrowLeft: 63234, ArrowRight: 63235, ArrowUp: 63232, ArrowDown: 63233, Home: 63273, End: 63275, Escape: 27, ' ': 32 }
const LETTERS = new Set('0123456vcgry['.split(''))
const FLIGHT = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'])

function isTextTarget(node) {
  if (!node) return false
  const tag = node.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable === true
}

function inAccess(node) {
  if (!node) return false
  const access = document.getElementById('access')
  const overlay = document.getElementById('access-overlay')
  return Boolean((access && access.contains(node)) || (overlay && overlay.contains(node)))
}

function keyCodeOf(event) {
  if (NAMED_KEYS[event.key] !== undefined) return NAMED_KEYS[event.key]
  return LETTERS.has(event.key.toLowerCase()) ? event.key.codePointAt(0) : undefined
}

function bindKeys() {
  addEventListener('keydown', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
    if (isTextTarget(event.target)) return
    if (inAccess(event.target) && event.code === 'Space') return
    if (!engine) return
    const state = engine.getState()
    if (state.domain !== 'camera' && FLIGHT.has(event.code)) {
      event.preventDefault()
      if (!event.repeat) engine.flightPress(event.code, performance.now() / 1000)
      return
    }
    const code = keyCodeOf(event)
    if (code === undefined) return
    event.preventDefault()
    pressed.add(event.code)
    app?.send(EV.key, event.shiftKey ? 2 : 0, code)
  }, { capture: true })
  addEventListener('keyup', event => {
    if (engine && engine.getState().domain !== 'camera' && FLIGHT.has(event.code)) {
      engine.flightRelease(event.code)
    }
    if (!pressed.has(event.code)) return
    pressed.delete(event.code)
    const code = keyCodeOf(event)
    if (code !== undefined) app?.send(EV_KEY_UP, event.shiftKey ? 2 : 0, code)
  }, { capture: true })
  for (const kind of ['focusin', 'focusout']) {
    addEventListener(kind, event => {
      const inside = inAccess(kind === 'focusin' ? event.target : event.relatedTarget)
      if (inside === controlFocused) return
      controlFocused = inside
      push({ ControlFocus: { inside } })
    })
  }
  addEventListener('blur', () => {
    engine?.flightClear()
    pressed.clear()
  })
}

function readStoredSky() {
  try {
    const raw = localStorage.getItem('camera-lab.sky')
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const manifest = serializeSkyManifest()
    const preset = manifest.presets.find(p => p.id === parsed.skyPreset)
    const base = preset ?? manifest.presets.find(p => p.id === manifest.defaultPreset) ?? manifest.presets[0]
    if (!base) return null
    return {
      skyPreset: base.id,
      sunAzimuth: Number.isFinite(parsed.sunAzimuth) ? parsed.sunAzimuth : base.sunAzimuth,
      sunElevation: Number.isFinite(parsed.sunElevation) ? parsed.sunElevation : base.sunElevation,
      exposure: Number.isFinite(parsed.exposure) ? parsed.exposure : base.exposure,
    }
  } catch {
    return null
  }
}

function readSidebarWidth() {
  try {
    const raw = Number(localStorage.getItem('camera-lab.sidebarWidth'))
    return Number.isFinite(raw) && raw > 0 ? raw : 480
  } catch {
    return 480
  }
}

function readSidebarCollapsed() {
  try {
    return localStorage.getItem('camera-lab.sidebarCollapsed') === '1'
  } catch {
    return false
  }
}

const LETTERS_KNOWN = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '·…×°●–—’→−'

/** The width of each letter at size 1 in the four faces of render.js, in the order Letters names them. */
function measureLetters() {
  const ink = document.createElement('canvas').getContext('2d')
  const sans = 'Inter,"Segoe UI",system-ui,sans-serif'
  const fonts = [`400 100px ${sans}`, `500 100px ${sans}`, `600 100px ${sans}`, '400 100px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace']
  return {
    known: LETTERS_KNOWN,
    faces: fonts.map(font => {
      ink.font = font
      return Array.from(LETTERS_KNOWN, letter => ink.measureText(letter).width / 100)
    }),
  }
}

async function readJson(path) {
  const response = await fetch(path)
  if (!response.ok) throw Error(`${path} answered ${response.status}`)
  return response.json()
}

async function main() {
  const root = document.documentElement
  root.dataset.theme = 'dark'
  root.style.colorScheme = 'dark'
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', '#100F0F')
  const manifests = Promise.all(['/presets.json', '/dances.json', '/assets.json'].map(readJson))
  app = await start({
    onFrame(frame) {
      portals.sync(frame)
      queueMicrotask(() => { drain().catch(report) })
    },
  })
  push({ Fonts: { letters: measureLetters() } })
  ;[presets, dances, assets] = await manifests
  push({
    Boot: {
      presets,
      dances,
      assets,
      hash: location.hash,
      stored_sky: readStoredSky(),
      sidebar_width: readSidebarWidth(),
      sidebar_collapsed: readSidebarCollapsed(),
    },
  })
  // The library is on the screen before the stage takes the graphics card for its first picture.
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)))

  engine = createCameraLabEngine(stage, {})
  bindStage()
  bindKeys()
  window.__cameraLab = createBridge(engine, { callAgent })
  engine.subscribeState(state => {
    if (!lastState || !sameExceptT(lastState, state)) {
      if (stateTimer) { clearTimeout(stateTimer); stateTimer = null }
      pushState(state)
    } else {
      lastState = state
      if (!stateTimer) {
        stateTimer = setTimeout(() => {
          stateTimer = null
          if (lastState) pushState(lastState)
        }, 100)
      }
    }
  })
  engine.subscribeFrame(() => scheduleTelemetry())
  await applyCalls(early.splice(0))
  pushState(engine.getState())

  addEventListener('hashchange', () => {
    push({ Hash: { raw: location.hash } })
  })
  addEventListener('pointerup', writeAddress, { passive: true })
  addEventListener('pagehide', () => {
    toolController.abort()
    writeAddress()
  })
  document.documentElement.dataset.ready = 'true'
}

main().catch(report)
