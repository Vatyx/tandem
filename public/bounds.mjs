import { TIP } from './game.mjs'
import { WIDTH, HEIGHT, RADIUS, CURSOR_HEIGHT, CURSOR_CORNER } from './physics.mjs'

const blue = '#0068df', orange = '#d74a00', violet = '#8520dc'
const layers = new WeakMap()

function add(parent, tag, attributes = {}) {
  const node = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag)
  if (tag !== 'g') node.setAttribute('vector-effect', 'non-scaling-stroke')
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  parent.append(node)
  return node
}

function area(layer, { x, y, w, h }, stroke) {
  add(layer, 'rect', { x, y, width:w, height:h, stroke })
}

function cursor(layer) {
  const node = add(layer, 'g')
  add(node, 'rect', {
    x:-RADIUS, y:-CURSOR_HEIGHT/2, width:RADIUS*2, height:CURSOR_HEIGHT,
    rx:CURSOR_CORNER, stroke:blue,
  })
  add(node, 'circle', { r:RADIUS, stroke:orange, 'stroke-dasharray':'5 3' })
  add(node, 'circle', { r:3, fill:blue, stroke:'white', 'stroke-width':1.2 })
  add(node, 'circle', { cx:TIP.x, cy:TIP.y, r:3, fill:violet, stroke:'white', 'stroke-width':1.2 })
  return node
}

// The shapes within each layer are interchangeable. Reuse them as players
// enter or leave and toys change order when picked up.
function position(layer, nodes, bodies, make) {
  while (nodes.length > bodies.length) nodes.pop().node.remove()
  bodies.forEach(({ x, y, radius }, i) => {
    const entry = nodes[i] ??= { node:make(layer) }
    if (entry.x !== x || entry.y !== y) {
      entry.node.setAttribute('transform', `translate(${x} ${y})`)
      entry.x = x
      entry.y = y
    }
    if (radius !== undefined && entry.radius !== radius) {
      entry.node.setAttribute('r', radius)
      entry.radius = radius
    }
  })
}

function toy(layer) {
  return add(layer, 'circle', { stroke:violet })
}

// Use the actual collision world here, even if a remote sprite is interpolated.
export function drawBounds(group, game, level, enabled) {
  let state = layers.get(group)
  if (!enabled) {
    if (layers.delete(group)) group.replaceChildren()
    return
  }
  if (!state || state.level !== level || state.walls !== game.walls) {
    group.replaceChildren()
    const layer = add(group, 'g', {
      'pointer-events':'none', 'aria-hidden':'true', fill:'none', 'stroke-width':2,
    })
    area(layer, { x:0, y:0, w:WIDTH, h:HEIGHT }, blue)
    for (const wall of game.walls) area(layer, wall, blue)
    for (const hazard of level.hazards || []) area(layer, hazard, '#bc004b')
    if (level.goal) area(layer, level.goal, '#007454')
    state = { level, walls:game.walls, toys:add(layer,'g'), people:add(layer,'g'), items:[], players:[] }
    layers.set(group, state)
  }
  position(state.toys, state.items, game.items, toy)
  position(state.people, state.players, game.players, cursor)
}
