import { WIDTH, HEIGHT, RADIUS, CURSOR_HEIGHT, CURSOR_SCALE, createWorld, addPlayer, removePlayer, movePlayer, moveAgainstWalls, step } from './physics.mjs'

// A level uses logical coordinates. The renderer can scale the entire playfield
// uniformly without changing collision distances or the position of an item.
export const PLAYGROUND = {
  spawns: [[582, 316], [366, 387], [790, 253], [580, 490],
           [526, 154], [824, 423], [370, 232], [670, 187]],
  walls: [
    {x: 510, y: 84, w: 180, h: 36},
    {x: 510, y: 544, w: 180, h: 36},
  ],
  items: [
    { id: 'star',  x: 232, y: 176, radius: 53, angle: -13 },
    { id: 'heart', x: 966, y: 168, radius: 49, angle: 12 },
    { id: 'block', x: 225, y: 497, radius: 53, angle: -9 },
    { id: 'ring',  x: 956, y: 488, radius: 53, angle: 14 },
  ],
}
export const TIP = { x: -19 * CURSOR_SCALE, y: -23 * CURSOR_SCALE }
export const COLORS = ['#7358e6', '#f56557', '#18af89', '#3484e6',
  '#e8a321', '#e855ae', '#83b532', '#f0843c']
export const HATS = ['None', 'Crown', 'Beanie', 'Top hat', 'Sprout', 'Party hat']
const NAMES = ['Mochi', 'Pip', 'Bean', 'Skye', 'Honey', 'Peony', 'Kiwi', 'Mango']
const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
const at = (list, id) => list.find(item => item.id === id)
const freshItems = level => level.items.map(it => ({...it, owner: null}))

export function cleanName(name) {
  if (typeof name !== 'string') return ''
  return [...name.replace(/[^\p{L}\p{M}\p{N}_ -]+/gu, '').replace(/ +/g, ' ').trim()].slice(0, 14).join('')
}

export function startGame(host, name, level = PLAYGROUND) {
  const game = { ...createWorld(), host, practice: true, walls: level.walls || [], items: freshItems(level) }
  joinGame(game, host, name, level)
  practice(game, true, level)
  return game
}

export function joinGame(game, id, name = '', level = PLAYGROUND) {
  if (game.players.some(p => p.id === id)) return
  if (id !== game.host) practice(game, false, level)
  const slot = COLORS.findIndex((_, i) => !game.players.some(p => p.slot === i))
  if (slot < 0) return
  const p = addPlayer(game, id, ...level.spawns[slot])
  return Object.assign(p, { slot, color: slot, hat: 0, name: cleanName(name) || NAMES[slot], seq: 0, bot: false })
}

function practice(game, enabled, level) {
  for (const slot of [1, 2]) {
    const id = 'bot' + slot
    if (!enabled) {
      freeCursor(game, id)
      removePlayer(game, id)
    }
    else if (!at(game.players, id)) {
      const p = addPlayer(game, id, ...level.spawns[slot])
      Object.assign(p, { slot, color: slot, hat: slot === 1 ? 2 : 4, name: NAMES[slot], seq: 0, bot: true })
    }
  }
}

export function leaveGame(game, id, level = PLAYGROUND) {
  freeCursor(game, id)
  removePlayer(game, id)
  for (const it of game.items) if (it.owner === id) it.owner = null
  if (game.players.length === 1 && game.practice) practice(game, true, level)
}

export function freeCursor(game, id) {
  for (const other of game.players) if (other.carry === id) other.carry = null
}

// A pointer can't enter another player's solid body. Let a hand reach a
// few units past the touching edges, but never through a wall.
function reachable(game, p, other, slack) {
  const dx = other.x - p.x, dy = other.y - p.y
  if (Math.abs(dx) > 2*RADIUS + slack || Math.abs(dy) > CURSOR_HEIGHT + slack) return false
  for (const w of game.walls) {
    let from = 0, to = 1
    for (const [d, lo, hi] of [[dx,w.x-p.x,w.x+w.w-p.x],[dy,w.y-p.y,w.y+w.h-p.y]]) {
      if (!d) {
        if (lo>0 || hi<0) { from=2; break }
      } else {
        from = Math.max(from, Math.min(lo/d,hi/d))
        to = Math.min(to, Math.max(lo/d,hi/d))
      }
    }
    if (from<=to) return false
  }
  return true
}

function grabTarget(game, p) {
  const taken = new Set(game.players.map(q=>q.carry))
  if (taken.has(p.id)) return
  const distance = q => Math.hypot(q.x-p.x-TIP.x,q.y-p.y-TIP.y)
  return game.players.filter(q => q!==p && !q.carry && !taken.has(q.id) && reachable(game,p,q,9))
    .sort((a,b)=>distance(a)-distance(b))[0]
}

export function syncItems(game) {
  for (const it of game.items) {
    if (!it.owner) continue
    const p = at(game.players, it.owner)
    moveAgainstWalls(game, it, p.x + it.offsetX - it.x, p.y + it.offsetY - it.y, it.radius)
  }
}

// Only called for local controls, practice partners and level changes.
// The network carries the resulting cursor positions, never raw mouse input.
export function applyInput(game, id, input, level = PLAYGROUND, onMove) {
  const p = at(game.players, id)
  if (!p || !input) return []
  const events = []
  if (Number.isSafeInteger(input.seq) && input.seq > p.seq) p.seq = input.seq
  if (input.type === 'name' || input.type === 'style') {
    if (typeof input.name === 'string') p.name = cleanName(input.name) || NAMES[p.slot]
    if (Number.isInteger(input.color) && COLORS[input.color]) p.color = input.color
    if (Number.isInteger(input.hat) && HATS[input.hat]) p.hat = input.hat
  } else if (input.type === 'reset' && id === game.host) {
    game.items = freshItems(level)
    game.walls = level.walls || []
    const previous = game.players
    game.players = []
    for (const player of previous) {
      const spot = addPlayer(game, player.id, ...level.spawns[player.slot])
      Object.assign(player, spot)
      player.carry = null
      game.players[game.players.length - 1] = player
    }
    events.push({ type: 'reset' })
  } else if (input.type === 'escape') {
    freeCursor(game,id)
    events.push({type:'escape',id})
  } else if (input.type === 'practice' && id === game.host && game.players.filter(p => !p.bot).length === 1) {
    game.practice = !!input.enabled
    practice(game, game.practice, level)
  } else if (['move', 'down', 'up', 'delta'].includes(input.type)) {
    // Convert pointer samples to one-shot movement. No target remains active
    // after a sample, so another player can push a resting cursor away.
    if (input.type === 'delta') {
      movePlayer(game, id, input.dx, input.dy)
    } else if (Number.isFinite(input.x) && Number.isFinite(input.y)) {
      const dx = clamp(input.x - TIP.x, RADIUS, WIDTH - RADIUS) - p.x
      const dy = clamp(input.y - TIP.y, RADIUS, HEIGHT - RADIUS) - p.y
      // After being pushed, recover pointer alignment gradually while moving.
      const budget = input.type === 'move' && Number.isFinite(input.distance) ?
        Math.max(1, input.distance * 1.6) : Infinity
      const scale = Math.min(1, budget / (Math.hypot(dx, dy) || 1))
      movePlayer(game, id, dx * scale, dy * scale)
    }
    // Move both bodies in the same physics substeps. Each still collides
    // with walls, hazards, and the rest of the team independently.
    const partner = p.carry && at(game.players,p.carry)
    if (partner && reachable(game,p,partner,18)) movePlayer(game,partner.id,p.dx,p.dy)
    else if (p.carry) p.carry=null
    step(game, 1/60, onMove)
    if (p.carry && !reachable(game,p,partner,18)) p.carry=null
    syncItems(game)
    for (const hit of game.bumps) {
      if (hit.speed < 65) continue
      const a = at(game.players, hit.a), b = at(game.players, hit.b)
      events.push({ type: 'bump', a: a.id, b: b.id, x: (a.x + b.x)/2, y: (a.y + b.y)/2 })
    }

    const held = game.items.find(it => it.owner === id)
    const x = p.x + TIP.x, y = p.y + TIP.y
    if (input.type === 'down' && !held && !p.carry) {
      const it = [...game.items].reverse().find(it => Math.hypot(it.x - x, it.y - y) <= it.radius)
      if (it && !it.owner) {
        it.owner = id
        it.offsetX = it.x - p.x
        it.offsetY = it.y - p.y
        game.items.splice(game.items.indexOf(it), 1)
        game.items.push(it)
        events.push({ type: 'grab', id, item: it.id })
      } else if (!it) {
        const other = grabTarget(game,p)
        if (other) {
          p.carry = other.id
          events.push({type:'lift', id, target:other.id})
        } else events.push({ type: 'ping', id, x, y })
      }
    }
    if (input.type === 'up') p.carry=null
    if (input.type === 'up' && held) {
      held.owner = null
      events.push({ type: 'drop', id, item: held.id })
    }
  }
  return events
}
