import { WIDTH, HEIGHT, RADIUS, CURSOR_HEIGHT, clearOfWalls } from './physics.mjs'
import { PLAYGROUND } from './game.mjs'
import { safeLevel } from './levels.mjs'
import { pieces } from './art.mjs'
import { wallArt, hazardArt, goalArt } from './walls.mjs'

const GRID = 20
const LIMIT = 48
// Eight players must be able to stand inside the exit simultaneously,
// with a small gap to spare even when hazards touch its outer edges.
const EXIT_CELL = RADIUS * 2 + 4
const fitsTeam = (w, h) => Math.floor(w / EXIT_CELL) * Math.floor(h / CURSOR_HEIGHT) >= 8
const DEFAULT_GOAL = { x: 1080, y: 240, w: 100, h: 200 }
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const copy = level => JSON.parse(JSON.stringify(level))
const overlaps = (a, b) => a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h

function placementError(level) {
  const { walls, hazards, goal, items } = level
  if (!fitsTeam(goal.w, goal.h)) return 'Enlarge the goal to fit eight players.'
  if ([...walls, ...hazards].some(rect => overlaps(rect, goal))) return 'Keep the goal clear of walls and hazards.'
  const blocked = items.find(it => !clearOfWalls(level, it.x, it.y, it.radius))
  if (blocked) return `Leave room around the ${blocked.id}.`
  return ''
}

// Whitelist geometry, use the game's own prop artwork and dimensions, then
// check the exact spawn algorithm used by the host before accepting a file.
export function normalizeLevel(value) {
  const invalid = () => { throw new Error('Choose a valid Tandem level file.') }
  if (!value || !Array.isArray(value.items) || value.items.length > PLAYGROUND.items.length) invalid()
  function rectangle(rect, min) {
    if (!rect) invalid()
    const { x, y, w, h } = rect
    if (![x,y,w,h].every(Number.isFinite) || x < 0 || y < 0 || w < min || h < min ||
        x+w > WIDTH || y+h > HEIGHT) invalid()
    return { x, y, w, h }
  }
  function group(rectangles) {
    if (!Array.isArray(rectangles) || rectangles.length > LIMIT) invalid()
    return rectangles.map(it => rectangle(it, GRID))
  }
  const ids = new Set()
  const items = value.items.map(it => {
    const original = PLAYGROUND.items.find(item => item.id === it?.id)
    if (!original || ids.has(it.id) || !Number.isFinite(it.x) || !Number.isFinite(it.y)) invalid()
    ids.add(it.id)
    return { ...original, x: it.x, y: it.y }
  })
  const level = {
    walls: group(value.walls),
    hazards: group(value.hazards),
    goal: rectangle(value.goal, 60),
    items,
  }
  const error = placementError(level)
  if (error) throw new Error(error)
  return safeLevel(level)
}

// Draw in either direction, including when the starting point is on an edge.
function span(start, end, min, limit) {
  const size = Math.max(min, Math.abs(start-end))
  return [clamp(end < start ? start-size : start, 0, limit-size), size]
}

const icons = {
  select: '<path d="M4 3 21 11 13 13 10 21Z" fill="#fff"/>',
  wall: '<rect x="2" y="6" width="20" height="12" rx="3" fill="#d5cdee"/><path d="m10 10-2 4m8-4-2 4"/>',
  hazard: '<path d="m2 19 4-13 6 11 5-13 5 15Z" fill="#ff837a"/>',
  goal: '<path d="M5 21V3m0 1q4-2 8 0t7 0v10q-3 2-7 0t-8 0Z" fill="#74e7b6"/>',
  snap: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18" stroke-width="1.6"/>',
  undo: '<path d="m8 4-5 5 5 5M3 9h12a5 5 0 0 1 0 10h-4"/>',
  redo: '<path d="m16 4 5 5-5 5m5-5H9a5 5 0 0 0 0 10h4"/>',
  delete: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  clear: '<path d="m3 13 10-10 8 8-9 10H9l-6-6Zm5-4 8 8m-4 4h9"/>',
  defaults: '<use href="#reset"/>',
  load: '<path d="M3 17V5a1 1 0 0 1 1-1h5l3 3h7v4M3 20l2-9h17l-2 9H3Z"/>',
  save: '<path d="M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5"/>',
  cancel: '<use href="#x"/>',
  play: '<path d="M6 4q0-2 2-1l13 8q2 1 0 2L8 21q-2 1-2-1Z" fill="currentColor" stroke-width="1"/>',
}
function button(id, label, hint = label, cls = '') {
  return `<button type="button" class="ed-${id} ${cls}" data-tool="${id}" aria-label="${label}" title="${hint}">
    <svg viewBox="0 0 24 24" aria-hidden="true">${icons[id]}</svg><span>${label}</span>
  </button>`
}

function mount(board) {
  const top = document.createElement('div')
  top.className = 'ed-header'
  top.innerHTML = `
    <div class="ed-title"><strong>Level editor</strong><span class="ed-hint"></span></div>
    <div class="ed-files">
      ${button('load', 'Load', 'Open a level file')}
      ${button('save', 'Save', 'Download a level file')}
      <input type="file" accept=".json,application/json" hidden>
    </div>
    ${button('cancel', 'Cancel', 'Discard changes')}
    ${button('play', 'Play level', 'Use this level', 'primary')}`
  document.querySelector('main header').append(top)
  const bar = document.createElement('div')
  bar.className = 'ed-tools'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', 'Level tools')
  bar.innerHTML = `
    <div class="ed-draw">
      ${button('select', 'Select', 'Move and resize (V)')}
      ${button('wall', 'Wall', 'Draw a solid wall (W)')}
      ${button('hazard', 'Hazard', 'Draw a hazard (H)')}
      ${button('goal', 'Goal', 'Move or redraw the finish area (G)')}
    </div>
    <div class="ed-actions">
      ${button('snap', 'Snap', 'Snap to a 20 px grid')}
      ${button('undo', 'Undo')}
      ${button('redo', 'Redo')}
      ${button('delete', 'Delete', 'Delete the selected wall or hazard')}
    </div>
    <span class="ed-key"><b>1</b> Player starts</span>
    <div class="ed-reset">
      ${button('clear', 'Clear', 'Clear walls and hazards')}
      ${button('defaults', 'Reset', 'Restore the default level')}
    </div>`
  document.querySelector('main').append(bar)
  const layer = document.createElementNS(board.namespaceURI, 'g')
  layer.id = 'ed-layer'
  layer.innerHTML = `<defs>
      <pattern id="ed-grid" width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M20 0H0V20" fill="none" stroke="#e2def1" stroke-width="1.6"/>
      </pattern>
      <pattern id="ed-major" width="100" height="100" patternUnits="userSpaceOnUse">
        <rect width="100" height="100" fill="url(#ed-grid)"/>
        <path d="M100 0H0V100" fill="none" stroke="#d2cae8" stroke-width="2"/>
      </pattern>
    </defs>
    <rect class="ed-grid" width="1200" height="660" fill="url(#ed-major)"/>
    <g class="ed-starts"></g>
    <g class="ed-shapes"></g>
    <g class="ed-selection"></g>`
  board.append(layer)
  return { top, bar, layer }
}

const help = {
  wall: 'Drag on the grid to draw a wall.',
  hazard: 'Drag to draw a danger zone.',
  goal: 'Drag to redraw the finish area.',
  select: 'Drag shapes to move them.',
}

function draft(source) {
  return {
    walls: (source.walls || []).map(({ x, y, w, h }) => ({ x, y, w, h })),
    hazards: (source.hazards || []).map(({ x, y, w, h }) => ({ x, y, w, h })),
    goal: { ...(source.goal || DEFAULT_GOAL) },
    items: source.items.map(({ id, x, y, radius, angle }) => ({ id, x, y, radius, angle })),
  }
}

export function openEditor({ game, onPlay, onCancel, notice }) {
  if (document.body.classList.contains('editing')) return
  const board = document.getElementById('board')
  const label = board.getAttribute('aria-label')
  board.setAttribute('aria-label', 'Level editor. Drag to draw shapes or move pieces. Drag a corner to resize.')
  document.body.classList.add('editing')
  const { top, bar, layer } = mount(board)
  const buttons = Object.fromEntries([...top.querySelectorAll('button'), ...bar.querySelectorAll('button')]
    .map(button => [button.dataset.tool, button]))
  const input = top.querySelector('input')
  const hint = top.querySelector('.ed-hint')
  const grid = layer.querySelector('.ed-grid')
  const starts = layer.querySelector('.ed-starts')
  const shapes = layer.querySelector('.ed-shapes')
  const outline = layer.querySelector('.ed-selection')
  const stop = new AbortController()
  const watch = (el, type, listener) => el.addEventListener(type, listener, { signal: stop.signal })

  let level = draft(game), tool = 'wall', snap = true, selected = null, drag = null
  const undo = [], redo = []
  const round = n => snap ? GRID * Math.round(n / GRID) : Math.round(n)
  const canDelete = () => selected && !selected.id && selected !== level.goal
  const scale = () => WIDTH / board.getBoundingClientRect().width
  const cursor = value => { board.style.cursor = value === 'crosshair' || value === 'default' ? 'var(--pointer)' : value }
  function point(e) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse())
    return { x: clamp(p.x, 0, WIDTH), y: clamp(p.y, 0, HEIGHT) }
  }
  function corners() {
    if (!selected || selected.id) return []
    const { x, y, w, h } = selected
    return [
      { x, y, dir: 'nw' }, { x: x+w, y, dir: 'ne' },
      { x, y: y+h, dir: 'sw' }, { x: x+w, y: y+h, dir: 'se' },
    ]
  }
  function handle(p) {
    const handles = corners()
    if (!handles.length) return
    const reach = Math.min(14 * scale(), Math.min(selected.w, selected.h) * .48)
    return handles.find(c => Math.hypot(c.x-p.x, c.y-p.y) <= reach)
  }
  function hit(p) {
    const all = [level.goal, ...level.hazards, ...level.walls, ...level.items]
    return all.reverse().find(it => it.id ? Math.hypot(p.x-it.x, p.y-it.y) <= it.radius :
      p.x >= it.x && p.y >= it.y && p.x <= it.x+it.w && p.y <= it.y+it.h)
  }

  // Keep the static artwork in place during pointer moves. Only the active
  // rectangle needs new SVG geometry while its width or height changes.
  const nodes = new Map()
  function draw(it, art) {
    let node = nodes.get(it)
    if (!node) {
      node = document.createElementNS(board.namespaceURI, 'g')
      nodes.set(it, node)
      shapes.append(node)
      if (it.id) {
        node.classList.add('ed-prop')
        node.innerHTML = `<g transform="rotate(${it.angle})">${pieces[it.id]}</g>`
      }
    }
    if (!it.id && node.dataset.size !== it.w+'x'+it.h) {
      node.innerHTML = art(it.w, it.h)
      node.dataset.size = it.w+'x'+it.h
    }
    node.setAttribute('transform', `translate(${it.x} ${it.y})`)
  }
  function render() {
    if (!drag || nodes.size === 0) {
      nodes.clear()
      shapes.replaceChildren()
      draw(level.goal, goalArt)
      for (const it of level.hazards) draw(it, hazardArt)
      for (const it of level.walls) draw(it, wallArt)
      for (const it of level.items) draw(it)
    } else if (selected) {
      draw(selected, selected === level.goal ? goalArt : level.hazards.includes(selected) ? hazardArt : wallArt)
    }
    for (const name of Object.keys(help)) buttons[name].setAttribute('aria-pressed', tool === name)
    buttons.snap.setAttribute('aria-pressed', snap)
    grid.style.display = snap ? '' : 'none'
    buttons.undo.disabled = !undo.length
    buttons.redo.disabled = !redo.length
    buttons.clear.disabled = !level.walls.length && !level.hazards.length
    buttons.delete.disabled = !canDelete()
    let problem = placementError(level)
    if (!drag) {
      starts.replaceChildren()
      try {
        starts.innerHTML = safeLevel(level).spawns.map(([x,y], index) =>
          `<g transform="translate(${x} ${y})"><circle r="${RADIUS}"/><text y="6">${index+1}</text></g>`).join('')
      } catch (error) { problem ||= error.message }
    }
    hint.textContent = problem || help[tool]
    hint.classList.toggle('ed-error', Boolean(problem))
    outline.classList.toggle('ed-error', Boolean(problem))
    if (!selected) {
      outline.replaceChildren()
      return
    }
    const { x, y, w, h, id, radius } = selected
    if (id) {
      outline.innerHTML = `<circle cx="${x}" cy="${y}" r="${radius+5}"/>`
      if (!problem) hint.textContent = 'Drag the piece to reposition it.'
    } else {
      if (!problem) hint.textContent = `${Math.round(w)} × ${Math.round(h)} · Drag a corner to resize.`
      const size = Math.min(11 * scale(), w * .45, h * .45)
      outline.innerHTML = `<rect x="${x-3}" y="${y-3}" width="${w+6}" height="${h+6}" rx="7"/>` +
        corners().map(c => `<rect class="ed-handle" x="${c.x-size/2}" y="${c.y-size/2}" width="${size}" height="${size}" rx="2"/>`).join('')
    }
  }

  function change(before) {
    if (JSON.stringify(before) !== JSON.stringify(level)) {
      undo.push(before)
      if (undo.length > 60) undo.shift()
      redo.length = 0
    }
    render()
  }
  function replace(next) {
    const before = level
    selected = null
    level = next
    change(before)
  }
  function history(from, to) {
    if (!from.length) return
    selected = null
    to.push(level)
    level = from.pop()
    render()
  }

  function begin(e) {
    if (e.button !== 0 || drag) return
    e.preventDefault()
    const p = point(e)
    const corner = handle(p)
    if (!corner) selected = hit(p) || null
    if (!selected && tool === 'select') return render()
    const before = copy(level)
    const drawing = !selected
    if (drawing) {
      const list = tool === 'wall' ? level.walls : level.hazards
      if (tool !== 'goal' && list.length >= LIMIT) return notice(`Use up to ${LIMIT} ${tool}s per level.`)
      const w = tool === 'goal' ? 100 : 120, h = tool === 'goal' ? 200 : 40
      selected = { x: clamp(round(p.x-w/2), 0, WIDTH-w), y: clamp(round(p.y-h/2), 0, HEIGHT-h), w, h }
      if (tool === 'goal') level.goal = selected
      else list.push(selected)
      nodes.clear()
    }
    drag = { id: e.pointerId, start: p, original: { ...selected }, drawing, corner, before }
    board.setPointerCapture(e.pointerId)
    cursor(corner ? corner.dir+'-resize' : drawing ? 'crosshair' : 'grabbing')
    render()
  }

  function move(e) {
    const p = point(e)
    if (!drag) {
      const corner = handle(p)
      cursor(corner ? corner.dir+'-resize' : hit(p) ? 'grab' : tool === 'select' ? 'default' : 'crosshair')
      return
    }
    if (drag.id !== e.pointerId) return
    const { start, original, corner, drawing } = drag
    const dx = p.x-start.x, dy = p.y-start.y
    if (!drag.moved && Math.hypot(dx, dy) < 3 * scale()) return
    drag.moved = true
    if (drawing || corner) {
      const ax = drawing ? round(start.x) : original.x + (corner.dir.includes('w') ? original.w : 0)
      const ay = drawing ? round(start.y) : original.y + (corner.dir.includes('n') ? original.h : 0)
      const width = Math.abs(round(p.x)-ax), height = Math.abs(round(p.y)-ay)
      let minW = GRID, minH = GRID
      if (selected === level.goal) {
        minW = minH = 60
        if (!fitsTeam(width, height)) {
          const minimum = width > height*1.3 ? [180, 100] : height > width*1.3 ? [100, 200] : [160, 160]
          minW = minimum[0]
          minH = minimum[1]
        }
      }
      const [x,w] = span(ax, round(p.x), minW, WIDTH)
      const [y,h] = span(ay, round(p.y), minH, HEIGHT)
      Object.assign(selected, { x,y,w,h })
    } else {
      const r = selected.radius || 0
      selected.x = clamp(round(original.x+dx), r, WIDTH-(selected.w || r))
      selected.y = clamp(round(original.y+dy), r, HEIGHT-(selected.h || r))
    }
    render()
  }
  function end(e, discard = false) {
    if (!drag || drag.id !== e.pointerId) return
    if (!discard) move(e)
    const before = drag.before
    drag = null
    if (board.hasPointerCapture(e.pointerId)) board.releasePointerCapture(e.pointerId)
    const problem = placementError(level)
    if (discard || problem) {
      level = before
      selected = null
      if (!discard) notice(problem)
    }
    cursor(tool === 'select' ? 'default' : 'crosshair')
    change(before)
  }

  function close(result) {
    if (stop.signal.aborted) return
    stop.abort()
    if (drag && board.hasPointerCapture(drag.id)) board.releasePointerCapture(drag.id)
    layer.remove()
    top.remove()
    bar.remove()
    cursor('')
    board.setAttribute('aria-label', label)
    document.body.classList.remove('editing')
    if (result) onPlay(result)
    else onCancel()
  }
  function save(result) {
    const data = new Blob([JSON.stringify(draft(result), null, 2)], { type: 'application/json' })
    const link = document.createElement('a')
    link.download = 'tandem-level.json'
    link.href = URL.createObjectURL(data)
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 1500)
  }
  function run(name) {
    if (drag || !name || buttons[name]?.disabled) return
    if (Object.hasOwn(help, name)) {
      tool = name
      selected = null
      cursor(tool === 'select' ? 'default' : 'crosshair')
    } else if (name === 'snap') snap = !snap
    else if (name === 'cancel') return close()
    else if (name === 'undo') return history(undo, redo)
    else if (name === 'redo') return history(redo, undo)
    else if (name === 'load') return input.click()
    else if (name === 'clear') return replace({ ...copy(level), walls: [], hazards: [] })
    else if (name === 'defaults') return replace(draft(PLAYGROUND))
    else if (name === 'delete' && canDelete()) {
      const before = copy(level)
      const list = level.walls.includes(selected) ? level.walls : level.hazards
      list.splice(list.indexOf(selected), 1)
      selected = null
      return change(before)
    } else if (name === 'save' || name === 'play') {
      let validated
      try { validated = normalizeLevel(level) }
      catch (error) { return notice(error.message) }
      return name === 'save' ? save(validated) : close(validated)
    }
    render()
  }
  watch(input, 'change', async () => {
    const file = input.files[0]
    if (!file) return
    input.value = ''
    if (file.size > 128 * 1024) return notice('Choose a level file smaller than 128 KB.')
    try {
      const text = await file.text()
      if (stop.signal.aborted) return
      replace(draft(normalizeLevel(JSON.parse(text))))
      notice('Level loaded.')
    } catch (error) {
      notice(error instanceof SyntaxError ? 'Choose a valid Tandem level file.' : error.message)
    }
  })
  watch(document, 'keydown', e => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (drag) return end({ pointerId: drag.id }, true)
      if (selected) { selected = null; render() }
      else close()
      return
    }
    const key = e.key.toLowerCase()
    const name = e.metaKey || e.ctrlKey ?
      ({ z: e.shiftKey ? 'redo' : 'undo', y: 'redo', s: 'save' })[key] :
      ({ v: 'select', w: 'wall', h: 'hazard', g: 'goal', delete: 'delete', backspace: 'delete' })[key]
    if (!name || e.altKey) return
    e.preventDefault()
    if (!e.repeat) run(name)
  })
  for (const el of [top, bar]) watch(el, 'click', e => run(e.target.closest('button')?.dataset.tool))
  watch(board, 'pointerdown', begin)
  watch(board, 'pointermove', move)
  watch(board, 'pointerup', e => end(e))
  watch(board, 'pointercancel', e => end(e, true))
  watch(board, 'lostpointercapture', e => end(e, true))
  watch(window, 'resize', render)
  cursor('crosshair')
  render()
  return () => close()
}
