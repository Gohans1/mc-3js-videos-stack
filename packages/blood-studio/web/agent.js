const SHOWN_WITHIN_MS = 60_000
const ANSWERS_WITHIN_MS = 20_000

const text = description => ({ type: 'string', description })
const number = description => ({ type: 'number', description })
const flag = description => ({ type: 'boolean', description })
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

/**
 * What an agent needs to drive the page: find an item, open it, set its view and look at it. A
 * browser with WebMCP lists these as tools; any other script calls them as functions.
 */
export function connectAgent({ viewer, readJson, goTo, modelContext }) {
  /** Sends `act` and answers with the first event `wanted` knows. */
  function hear(wanted, act, within) {
    return new Promise((resolve, reject) => {
      const stop = viewer.listen(event => {
        const answer = wanted(event)
        if (!answer) return
        done()
        if (answer.error) reject(Error(answer.error))
        else resolve(answer)
      })
      const late = setTimeout(() => {
        done()
        reject(Error(`The viewer gave no answer in ${within / 1000} s. A page in the background does not draw.`))
      }, within)
      const done = () => {
        clearTimeout(late)
        stop()
      }
      act()
    })
  }

  const command = (value, wanted) => hear(
    event => (event.type === 'warning' && event.uid === '' ? { error: event.reason } : wanted(event)),
    () => viewer.send(value),
    ANSWERS_WITHIN_MS,
  )
  const settled = event => event.type === 'state' && event.state && { view: event.state }

  const tools = {
    find_items: {
      description: 'Search every asset, person, motion, camera move, sound, look and film of the repo. Answers uid, title, kind and path of each match, and the total.',
      input: object({
        words: text('words in the uid, title, tags or description; every word must match'),
        path: text('only under this folder of the sidebar, e.g. Props/Office'),
        offset: number('skip this many matches'),
        limit: number('at most this many, 30 unless given'),
      }),
      readOnly: true,
      async run({ words = '', path = '', offset = 0, limit = 30 }) {
        const { total, items } = await readJson(`api/items?${new URLSearchParams({ q: words, path, offset, limit })}`)
        return { total, items: items.map(({ uid, title, kind, path, about }) => ({ uid, title, kind, path, about })) }
      },
    },
    show_item: {
      description: 'Open an item on the page. Answers its record, the text to paste into a film task, and what the view can be set to.',
      input: object({ uid: text('the uid find_items gives') }, ['uid']),
      async run({ uid }) {
        const detail = await readJson(`api/item?${new URLSearchParams({ uid })}`).catch(error => {
          throw error.cause === 404 ? Error(`There is no item “${uid}”. find_items gives the uids.`) : error
        })
        const shown = viewer.view()?.uid === uid ? { view: viewer.view() } : await hear(
          event => (event.uid === uid && event.type === 'still' && { view: null })
            || (event.uid === uid && event.type === 'error' && { error: event.reason })
            || (event.state?.uid === uid && { view: event.state }),
          () => goTo(uid),
          SHOWN_WITHIN_MS,
        )
        return { ...shown, record: detail.record, copy: detail.copy, inside: detail.inside, part_of: detail.part_of }
      },
    },
    set_view: {
      description: 'Change how the open item is shown: its controls (lens, sky, sun, guides and so on, as show_item lists them), angle and time. Answers the view as it is then, with the shot as text and JSON where the item has them.',
      input: object({
        controls: { type: 'object', description: 'control id to its new value', additionalProperties: true },
        angle: text('id of one of the angles'),
        time: number('seconds from the start'),
        playing: flag('run or hold'),
        loop: flag('start again at the end'),
        rate: number('speed, 1 is normal'),
        reset: flag('go back to how the item opens, before the other changes'),
      }),
      async run({ controls = {}, angle, time, playing, loop, rate, reset }) {
        const commands = [
          reset && { type: 'reset' },
          ...Object.entries(controls).map(([id, value]) => ({ type: 'set', id, value })),
          angle !== undefined && { type: 'angle', id: angle },
          loop !== undefined && { type: 'loop', loop },
          rate !== undefined && { type: 'rate', rate },
          playing !== undefined && { type: playing ? 'play' : 'pause' },
          time !== undefined && { type: 'seek', time },
        ].filter(Boolean)
        for (const each of commands) await command(each, settled)
        return { view: viewer.view() }
      },
    },
    capture_view: {
      description: 'The open item as a PNG data URL, exactly as it is set now.',
      input: object({}),
      readOnly: true,
      run: () => command({ type: 'capture', request: 'agent' }, event => event.type === 'captured' && event.request === 'agent'
        && { uid: event.uid, width: event.width, height: event.height, dataUrl: event.dataUrl }),
    },
  }

  for (const [name, { description, input, readOnly = false, run }] of Object.entries(tools)) {
    modelContext?.registerTool({
      name,
      description,
      inputSchema: input,
      annotations: { readOnlyHint: readOnly },
      execute: run,
    })
  }
  return Object.fromEntries(Object.entries(tools).map(([name, { run }]) => [name, (input = {}) => run(input)]))
}
