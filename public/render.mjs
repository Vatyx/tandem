import { arrow, fist, pieces } from './art.mjs'
import { COLORS, TIP } from './game.mjs'
import { CURSOR_SCALE } from './physics.mjs'
import { drawBounds } from './bounds.mjs'
import { wallArt, hazardArt, goalArt } from './walls.mjs'

const $ = id => document.getElementById(id)
const group = () => document.createElementNS('http://www.w3.org/2000/svg','g')
const playerNodes = new Map()
const itemNodes = new Map()
function prune(nodes, data) {
  for (const [id,el] of nodes) if (!data.some(p => p.id === id)) {
    el.remove()
    nodes.delete(id)
  }
}
function drawPlayer(p, session) {
  let el = playerNodes.get(p.id)
  const active = session.active === p.id
  if (!el) {
    el = group()
    el.classList.add('pointer')
    playerNodes.set(p.id, el)
    $('players').append(el)
  }
  if (active && el !== $('players').lastElementChild) $('players').append(el)
  const color = COLORS[p.color] || COLORS[0]
  const holding = !!p.carry || session.game.items.some(t => t.owner === p.id)
  const key = [color, p.hat, active, holding].join('/')
  if (key !== el.key) {
    el.key = key
    el.innerHTML = (holding ? fist : arrow)(color, Number(p.hat))
  }
  const {x,y} = TIP
  // Preserve the hotspot when the window aspect ratio changes.
  el.setAttribute('transform', 'translate('+(p.x+x)+' '+(p.y+y)+') scale('+CURSOR_SCALE*factorX+' '+CURSOR_SCALE*factorY+') translate('+(-x/CURSOR_SCALE)+' '+(-y/CURSOR_SCALE)+')')
}
function drawItem(it, i) {
  let el = itemNodes.get(it.id)
  if (!el) {
    el = group()
    el.classList.add('prop')
    el.dataset.item = it.id
    el.innerHTML = pieces[it.id]
    itemNodes.set(it.id,el)
    $('objects').append(el)
  }
  const sibling = $('objects').children[i]
  if (sibling !== el) $('objects').insertBefore(el,sibling || null)
  el.setAttribute('transform','translate('+it.x+' '+it.y+') scale('+factorX+' '+factorY+') rotate('+it.angle+')')
}
let current, factorX, factorY
export function draw(session, now, debug) {
  const sx=window.innerWidth/1200, sy=window.innerHeight/660
  factorX=Math.min(sx,sy)/sx
  factorY=Math.min(sx,sy)/sy
  const {level} = session
  if (level !== current) {
    const place = (art, rect) => `<g transform="translate(${Number(rect.x)} ${Number(rect.y)})">${art(Number(rect.w),Number(rect.h))}</g>`
    $('walls').innerHTML = (level.goal ? place(goalArt,level.goal) : '') +
      (level.hazards || []).map(rect => place(hazardArt,rect)).join('') +
      level.walls.map(rect => place(wallArt,rect)).join('')
    current = level
  }
  const game = session.view(now)
  prune(playerNodes,game.players)
  prune(itemNodes,game.items)
  game.items.forEach(drawItem)
  for (const p of game.players) drawPlayer(p, session)
  drawBounds($('collisionBounds'), session.game, level, debug.bounds)
  $('coordinates').hidden=!debug.coordinates
  if (debug.coordinates) {
    const {x,y}=session.me
    $('coordinates').textContent='X '+x.toFixed(1)+'   Y '+y.toFixed(1)
  }
}
