import { fieldTarget } from './speech.js'

const COMMAND = /`\/[^`\n]*`/g
const MENU_KEYS = { ArrowDown: 'Down', ArrowUp: 'Up', Tab: 'Tab', Enter: 'Enter', Escape: 'Escape' }
const MENU_GAP = 4
const NOTE = 'note'
const KEPT_OVER_RELOAD = 'blood-studio/spoken-note'
const EDGE = 8

const make = (tag, className, props) => Object.assign(document.createElement(tag), { className, ...props })

export function createWords({ over, tell }) {
  const words = make('textarea', 'words', { spellcheck: true })
  const behind = make('div', 'words words-behind', { ariaHidden: 'true' })
  const menu = make('div', 'words-menu', { role: 'listbox', id: 'words-menu', ariaLabel: 'Commands' })
  let field = null
  let offer = { from: 0, at: 0, lines: [] }
  let composing = false
  let film = ''
  let target = null
  for (const element of [behind, words, menu]) {
    element.style.display = 'none'
    over.append(element)
  }

  function keyOfThisOpening({ isNew }) {
    const key = (!isNew && sessionStorage.getItem(KEPT_OVER_RELOAD)) || crypto.getRandomValues(new Uint32Array(4)).join('-')
    sessionStorage.setItem(KEPT_OVER_RELOAD, key)
    return key
  }

  function placeOf({ id, note }) {
    if (id !== NOTE) return id
    return note ? `edit/${note}` : keyOfThisOpening({ isNew: false })
  }

  function paint() {
    const text = words.value
    const parts = []
    let kept = 0
    for (const { 0: command, index } of text.matchAll(COMMAND)) {
      parts.push(text.slice(kept, index), make('mark', '', { textContent: command }))
      kept = index + command.length
    }
    behind.replaceChildren(...parts, `${text.slice(kept)}\n`)
    behind.style.overflowY = words.scrollHeight > words.clientHeight ? 'scroll' : 'hidden'
    behind.scrollTop = words.scrollTop
  }

  function rectOf(at) {
    const walker = document.createTreeWalker(behind, NodeFilter.SHOW_TEXT)
    let left = at
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (left < node.length) {
        const range = document.createRange()
        range.setStart(node, left)
        range.setEnd(node, left + 1)
        return range.getBoundingClientRect()
      }
      left -= node.length
    }
    return words.getBoundingClientRect()
  }

  function placeMenu() {
    const { lines, from } = offer
    const open = lines.length > 0 && words.style.display !== 'none' && field !== null
    menu.style.display = open ? '' : 'none'
    words.setAttribute('aria-expanded', String(open))
    if (!open) return
    const page = over.getBoundingClientRect()
    const letter = rectOf(from)
    const { offsetWidth: w, offsetHeight: h } = menu
    const x = Math.min(letter.left - page.left, page.width - w - EDGE)
    const below = letter.bottom - page.top + MENU_GAP
    const y = below + h <= page.height - EDGE ? below : letter.top - page.top - h - MENU_GAP
    menu.style.transform = `translate(${Math.max(x, EDGE)}px, ${Math.max(y, EDGE)}px)`
  }

  function showOffer(next) {
    offer = next
    menu.replaceChildren(...next.lines.map(({ label, what, is_default: isDefault }, i) => {
      const line = make('div', 'words-offer', { role: 'option', id: `words-offer-${i}`, ariaSelected: String(i === next.at) })
      line.append(make('b', '', { textContent: label }), make('span', '', { textContent: what }))
      if (isDefault) line.append(make('i', '', { textContent: 'default' }))
      line.addEventListener('click', () => tell({ Chose: { at: i } }))
      return line
    }))
    if (next.lines.length) words.setAttribute('aria-activedescendant', `words-offer-${next.at}`)
    else words.removeAttribute('aria-activedescendant')
    placeMenu()
    menu.children[next.at]?.scrollIntoView({ block: 'nearest' })
  }

  function tellCaret(typed) {
    if (!field || composing || document.activeElement !== words) return
    const { selectionStart: at, selectionEnd: end, value } = words
    const before = at === end ? value.slice(0, at) : ''
    if (before.includes('/') || offer.lines.length) tell({ Caret: { id: field.id, before, typed } })
  }

  function tellWords() {
    paint()
    if (field) tell({ Wrote: { id: field.id, text: words.value } })
  }

  function takeKeyboard() {
    if (!field?.focus || words.style.display === 'none') return
    field.focus = false
    words.focus({ preventScroll: true })
    words.setSelectionRange(words.value.length, words.value.length)
  }

  menu.addEventListener('pointerdown', event => {
    event.stopPropagation()
    event.preventDefault()
  })
  words.setAttribute('aria-controls', menu.id)
  words.setAttribute('aria-autocomplete', 'list')
  words.addEventListener('pointerdown', event => event.stopPropagation())
  words.addEventListener('scroll', () => { behind.scrollTop = words.scrollTop })
  words.addEventListener('compositionstart', () => { composing = true })
  words.addEventListener('compositionend', () => {
    composing = false
    tellCaret(true)
  })
  words.addEventListener('input', event => {
    tellWords()
    tellCaret(event.inputType === 'insertText')
  })
  document.addEventListener('selectionchange', () => tellCaret(false))
  words.addEventListener('blur', () => offer.lines.length && field && tell({ Caret: { id: field.id, before: '', typed: false } }))
  words.addEventListener('keydown', event => {
    if (event.isComposing || !field) return
    event.stopPropagation()
    const press = key => {
      event.preventDefault()
      tell({ Pressed: { id: field.id, key } })
    }
    const inMenu = offer.lines.length && !event.shiftKey && !event.ctrlKey && !event.metaKey && MENU_KEYS[event.key]
    if (inMenu) return press(inMenu)
    if (event.repeat && (event.key === 'Escape' || event.key === 'Enter')) return event.shiftKey || event.preventDefault()
    if (event.key === 'Escape') return press('Escape')
    if (event.key === 'Enter' && !event.shiftKey) return press('Enter')
  })

  return {
    target: () => target,
    enter(next) { film = next },
    perform: {
      Field(next) {
        if (field?.id === NOTE && next.id !== NOTE) keyOfThisOpening({ isNew: true })
        if (field?.id !== next.id) target = next.id ? fieldTarget(`${film}/${placeOf(next)}`, words) : null
        field = next.id ? next : null
        if (!field) return showOffer({ from: 0, at: 0, lines: [] })
        words.placeholder = next.hint
        words.setAttribute('aria-label', next.label)
        words.readOnly = !next.open
        if (next.fresh && words.value !== next.text) words.value = next.text
        paint()
        if (next.focus) field.focus = true
        takeKeyboard()
      },
      Type({ id, from, to, text, past }) {
        queueMicrotask(() => {
          if (field?.id !== id) return
          words.focus({ preventScroll: true })
          words.setSelectionRange(from, to)
          document.execCommand(text ? 'insertText' : 'delete', false, text)
          const at = from + text.length + past
          words.setSelectionRange(at, at)
          words.scrollTop = at === words.value.length ? words.scrollHeight : words.scrollTop
        })
      },
      Offer: showOffer,
    },
    show(place, surface) {
      place(behind, surface)
      place(words, surface)
      placeMenu()
      takeKeyboard()
    },
    hide() {
      words.style.display = 'none'
      behind.style.display = 'none'
      menu.style.display = 'none'
    },
  }
}
