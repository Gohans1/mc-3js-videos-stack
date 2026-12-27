import {
  DANCE_CATALOG,
  DEFAULT_DANCE_ID,
  serializeAssetsManifest,
  serializePresetsManifest,
  serializeSkyManifest,
} from './engine.js'

export function createBridge(engine, { callAgent }) {
  return {
    setDomain: domain => engine.setDomain(domain),
    listPresets: () => serializePresetsManifest(),
    listSkyPresets: () => serializeSkyManifest(),
    listDances: async () => ({
      version: 1,
      defaultDanceId: DEFAULT_DANCE_ID,
      count: DANCE_CATALOG.length,
      dances: DANCE_CATALOG,
    }),
    listAssets: async () => serializeAssetsManifest(),
    getState: () => engine.getState(),
    setShot: id => engine.selectPreset(id),
    setDance: id => engine.selectDance(id),
    setDanceAngle: angle => engine.setDanceAngle(angle),
    setAsset: id => engine.selectAsset(id),
    setAssetAngle: angle => engine.setAssetAngle(angle),
    setAssetCutaway: cutaway => engine.setAssetCutaway(cutaway),
    resetStageView: () => engine.resetStageView(),
    setParam: (key, value) => engine.setParam(key, value),
    seek: t01 => engine.seek(t01),
    setPlaying: playing => engine.setPlaying(playing),
    setLoop: loop => engine.setLoop(loop),
    setViewMode: mode => engine.setViewMode(mode),
    setCompare: (enabled, presetBId) => engine.setCompare(enabled, presetBId),
    setGuides: guides => engine.setGuides(guides),
    setTheme: _theme => {
      const root = document.documentElement
      root.dataset.themeSwitching = 'true'
      root.dataset.theme = 'dark'
      root.style.colorScheme = 'dark'
      const meta = document.querySelector('meta[name="theme-color"]')
      if (meta) meta.setAttribute('content', '#100F0F')
      requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.themeSwitching }))
      engine.setTheme('dark')
    },
    setSkyState: partial => engine.setSkyState(partial),
    setSkyPreset: preset => engine.setSkyPreset(preset),
    setSunAzimuth: deg => engine.setSunAzimuth(deg),
    setSunElevation: deg => engine.setSunElevation(deg),
    setExposure: ev => engine.setExposure(ev),
    resetSky: () => engine.resetSky(),
    tapFocus: (ndcX, ndcY) => engine.tapFocus(ndcX, ndcY),
    getTelemetry: () => engine.getTelemetry(),
    getDirectorPrompt: () => engine.getDirectorPrompt(),
    getStructuredSpec: () => engine.getStructuredSpec(),
    captureDataUrl: (mime, quality) => engine.captureDataUrl(mime, quality),
    captureFrame: opts => engine.captureFrame(opts),
    agent: { call: callAgent },
  }
}
