import { expect, test } from 'bun:test'
import { connectAgent } from './agent.js'

function page(answer) {
  const listeners = new Set()
  const sent = []
  let view = null
  const say = event => {
    if (event.type === 'state') view = event.state
    const now = [...listeners]
    for (const hear of now) hear(event)
  }
  const viewer = {
    view: () => view,
    send: command => {
      sent.push(command)
      answer(command, say)
    },
    listen: hear => {
      listeners.add(hear)
      return () => listeners.delete(hear)
    },
  }
  const registered = []
  const tools = connectAgent({
    viewer,
    readJson: async () => ({ record: { uid: 'prop:a' }, copy: 'A', inside: [], part_of: [] }),
    goTo: uid => answer({ type: 'go', uid }, say),
    modelContext: { registerTool: tool => registered.push(tool.name) },
  })
  return { tools, sent, registered, listeners }
}

test('an item is open when the viewer says so, and a still picture has no view', async () => {
  const drawn = page((command, say) => say({ type: 'state', state: { uid: command.uid } }))
  expect((await drawn.tools.show_item({ uid: 'prop:a' })).view).toEqual({ uid: 'prop:a' })
  const still = page((command, say) => say({ type: 'still', uid: command.uid }))
  expect((await still.tools.show_item({ uid: 'prop:a' })).view).toBeNull()
  expect(drawn.listeners.size + still.listeners.size).toBe(0)
  expect(drawn.registered).toEqual(['find_items', 'show_item', 'set_view', 'capture_view'])
})

test('changes go one after the other, the time last', async () => {
  const { tools, sent } = page((command, say) => say({ type: 'state', state: { uid: 'prop:a', last: command.type } }))
  const { view } = await tools.set_view({ time: 0, playing: false, controls: { sky: 'night' }, reset: true })
  expect(sent.map(command => command.type)).toEqual(['reset', 'set', 'pause', 'seek'])
  expect(view.last).toBe('seek')
})

test('what the viewer refuses is an error', async () => {
  const { tools } = page((command, say) => say({ type: 'warning', uid: '', reason: 'nothing is shown' }))
  await expect(tools.capture_view()).rejects.toThrow('nothing is shown')
  await expect(tools.set_view({ angle: 'top' })).rejects.toThrow('nothing is shown')
})
