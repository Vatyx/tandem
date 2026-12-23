import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { Session } from '../public/session.mjs'
import { CAMPAIGN, danger, safeLevel } from '../public/levels.mjs'
import { RADIUS } from '../public/physics.mjs'

// Node 18 does not expose the browser crypto global by default.
globalThis.crypto ??= webcrypto

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5,
  `Expected ${expected}, got ${actual}`)
const player = (s, id) => s.game.players.find(p => p.id === id)
const star = s => s.game.items.find(item => item.id === 'star')
const delta = (s, dx, dy) => s.input({ type: 'delta', dx, dy })
const moveTo = (s, x, y) => delta(s, x - s.me.x, y - s.me.y)
const ready = s => s.input({ type: 'ready', ready: true })

// Model ordered WebRTC data channels. Serialize at send time, then deliver on
// demand so inputs can race with a pose, acknowledgement or round transition.
function room(t) {
  const peers = new Map(), sessions = [], queue = []
  let number = 0
  function transport(callbacks) {
    const id = callbacks.role === 'host' ? 'host' : 'guest' + ++number
    peers.set(id, callbacks)
    queue.push(() => callbacks.onReady(id, 'host'))
    if (id !== 'host') queue.push(() => {
      peers.get('host').onPeer(id)
      callbacks.onPeer('host')
    })
    function send(to, message) {
      if (!peers.has(to)) return false
      const wire = JSON.stringify(message)
      queue.push(() => peers.get(to)?.onData(id, JSON.parse(wire)))
      return true
    }
    function broadcast(message) {
      for (const to of peers.keys()) {
        if (to !== id && (to === 'host' || id === 'host')) send(to, message)
      }
    }
    function close() {
      if (peers.delete(id) && id !== 'host') queue.push(() => peers.get('host')?.onLeave(id))
    }
    return { send, broadcast, close }
  }
  function flush() {
    let count = 0
    while (queue.length) {
      assert.ok(count++ < 500, 'Unbounded relay loop')
      queue.shift()()
    }
  }
  function open(code, name) {
    const hooks = {
      ready() {}, change() {}, notice: assert.fail, error: assert.fail,
    }
    const s = new Session(code, { name }, hooks, transport)
    sessions.push(s)
    flush()
    assert.equal(s.status, 'live')
    return s
  }
  const timers = new Set()
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    const timer = { callback, ms }
    timers.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id))
  function advanceRound() {
    assert.equal(timers.size, 1)
    const [timer] = timers
    assert.ok(timer.ms > 0)
    timers.delete(timer)
    timer.callback()
    flush()
  }
  t.after(() => sessions.forEach(s => s.close()))
  const host = open(null, 'Ada')
  const join = (name = 'Bex') => open(host.room, name)
  const guest = join()
  function start() {
    ready(host)
    ready(guest)
    flush()
    assert.equal(host.phase, 'playing')
    assert.equal(guest.phase, 'playing')
  }
  return { host, guest, join, flush, start, advanceRound }
}

test('two ready votes start one shared round and reset discards in-flight input', t => {
  const { host, guest, flush } = room(t)
  assert.deepEqual(host.humans.map(p => p.name), ['Ada', 'Bex'])
  ready(host)
  flush()
  assert.equal(host.phase, 'lobby')
  assert.equal(player(guest, host.id).ready, true)
  ready(guest)
  flush()
  for (const s of [host, guest]) {
    assert.equal(s.phase, 'playing')
    assert.equal(s.level.name, CAMPAIGN[0].name)
    assert.ok(s.humans.every(p => !p.ready && !p.dead && !p.finished))
  }
  const epoch = host.epoch
  delta(guest, 42, 0)
  host.input({ type: 'reset' })
  flush()
  for (const s of [host, guest]) {
    assert.equal(s.epoch, epoch + 1)
    near(player(s, guest.id).x, s.level.spawns[1][0])
  }
})

test('debug cursors switch locally, replicate, and release their slot on removal', t => {
  const { host, guest, flush } = room(t)
  assert.equal(guest.addLocal(), undefined)
  const mainX = host.me.x
  const extra = host.addLocal()
  flush()
  const startX = extra.x
  host.active = extra.id
  delta(host, 30, 0)
  flush()
  near(host.me.x, startX + 30)
  near(player(guest, extra.id).x, startX + 30)
  near(player(guest, host.id).x, mainX)
  host.removeLocal(extra.id)
  flush()
  assert.equal(host.active, host.id)
  assert.equal(player(guest, extra.id), undefined)
  assert.equal(host.addLocal().slot, extra.slot)
})

test('removing a debug cursor while its push is in flight cannot double the push', t => {
  const { host, guest, flush } = room(t)
  const extra = host.addLocal()
  host.active = extra.id
  moveTo(host, guest.me.x, guest.me.y - 100)
  flush()
  delta(host, 0, 130)
  const predictedY = player(host, guest.id).y
  assert.ok(predictedY > guest.me.y)
  host.removeLocal(extra.id)
  flush()
  assert.equal(host.pending.size, 0)
  near(guest.me.y, predictedY)
  near(player(host, guest.id).y, predictedY)
})

test('a guest immediately pushes the host and an observer sees the acknowledged pose', t => {
  const { host, guest, join, flush } = room(t)
  const observer = join('Cam')
  moveTo(guest, guest.me.x, host.me.y)
  flush()
  const initial = host.me.x
  delta(guest, 300, 0)
  const pushed = player(guest, host.id).x
  assert.ok(pushed > initial)
  near(host.me.x, initial)
  assert.ok(guest.pending.has(host.id))
  flush()
  assert.equal(guest.pending.size, 0)
  for (const s of [host, guest, observer]) {
    near(player(s, host.id).x, pushed)
    near(player(s, guest.id).x, pushed - 2 * RADIUS)
  }
  // The reverse push and an older guest pose cross in flight.
  delta(guest, -3, 0)
  delta(host, -60, 0)
  const predicted = player(host, guest.id).x
  flush()
  assert.equal(host.pending.size, 0)
  for (const s of [host, guest, observer]) near(player(s, guest.id).x, predicted - 3)
})

for (const [from, to, escape] of [
  ['host', 'guest', false],
  ['guest', 'host', false],
  ['other', 'guest', false],
  ['other', 'guest', true],
]) {
  const action = escape ? 'the grabbed player escapes' : 'the carrier releases'
  test(`cursor drag from ${from} to ${to} replicates until ${action}`, t => {
    const { host, guest, join, flush } = room(t)
    const peers = { host, guest, other: join('Cam') }
    const carrier = peers[from], grabbed = peers[to]
    const x = 406, y = 325, left = x - 2 * RADIUS
    // Approach from above, away from toys and the uninvolved player's spawn.
    moveTo(carrier, carrier.me.x, 210)
    moveTo(carrier, x, 210)
    flush()
    moveTo(grabbed, left, y)
    flush()
    moveTo(carrier, x, y)
    flush()
    function verify(carrierX, grabbedX, holding) {
      for (const s of Object.values(peers)) {
        const a = player(s, carrier.id), b = player(s, grabbed.id)
        near(a.x, carrierX)
        near(b.x, grabbedX)
        near(a.y, y)
        near(b.y, y)
        assert.equal(a.carry ?? null, holding ? grabbed.id : null)
      }
    }
    verify(x, left, false)
    carrier.input({ type: 'down' })
    assert.equal(carrier.me.carry, grabbed.id)
    flush()
    verify(x, left, true)
    // Pull away in two samples before receiving either acknowledgement.
    delta(carrier, 24, 0)
    delta(carrier, 40, 0)
    flush()
    verify(x + 64, left + 64, true)
    if (escape) grabbed.input({ type: 'escape' })
    else carrier.input({ type: 'up' })
    flush()
    verify(x + 64, left + 64, false)
    delta(carrier, 25, 0)
    flush()
    verify(x + 89, left + 64, false)
  })
}

test('quick grab and drop echoes cannot restore ownership, disconnect drops a held item', t => {
  const { host, guest, join, flush } = room(t)
  const observer = join('Cam')
  const { x, y } = star(guest)
  guest.input({ type: 'down', x, y })
  assert.equal(star(guest).owner, guest.id)
  guest.input({ type: 'up', x, y })
  flush()
  for (const s of [host, guest, observer]) assert.equal(star(s).owner, null)
  guest.input({ type: 'down', x, y })
  delta(guest, -22, 8)
  flush()
  for (const s of [host, guest, observer]) {
    assert.equal(star(s).owner, guest.id)
    near(star(s).x, x - 22)
    near(star(s).y, y + 8)
  }
  guest.close()
  flush()
  for (const s of [host, observer]) {
    assert.equal(star(s).owner, null)
    assert.equal(player(s, guest.id), undefined)
  }
})

test('competing grabs settle in relay order even if a player releases before the echo', t => {
  const { host, guest, join, flush } = room(t)
  const other = join('Cam')
  const { x, y } = star(guest)
  const grabBoth = () => {
    guest.input({ type: 'down', x: x - 30, y })
    other.input({ type: 'down', x: x + 30, y })
    assert.equal(star(guest).owner, guest.id)
    assert.equal(star(other).owner, other.id)
  }
  grabBoth()
  other.input({ type: 'up', x: x + 30, y })
  flush()
  for (const s of [host, guest, other]) assert.equal(star(s).owner, null)
  grabBoth()
  guest.input({ type: 'up', x: x - 30, y })
  delta(other, 20, 0)
  flush()
  for (const s of [host, guest, other]) {
    assert.equal(star(s).owner, other.id)
    near(star(s).x, x + 20)
  }
})

test('a fast hazard crossing fails the team and restarts the same level', t => {
  const { host, guest, flush, start, advanceRound } = room(t)
  start()
  const epoch = host.epoch
  moveTo(guest, 430, 210)
  moveTo(guest, 430, 350)
  moveTo(guest, 790, 350)
  assert.equal(danger(guest.level, guest.me), false)
  assert.equal(guest.me.dead, true)
  flush()
  for (const s of [host, guest]) {
    assert.equal(s.phase, 'failed')
    assert.ok(s.reason.includes(guest.me.name))
    const stopped = s.me.x
    delta(s, 20, 0)
    near(s.me.x, stopped)
  }
  advanceRound()
  for (const s of [host, guest]) {
    assert.equal(s.phase, 'playing')
    assert.equal(s.epoch, epoch + 1)
    assert.equal(s.index, 0)
    assert.ok(s.humans.every(p => !p.dead && !p.finished))
    near(s.me.x, s.level.spawns[s.me.slot][0])
  }
})

test('everyone must reach the exit before advancing to the next course', t => {
  const { host, guest, flush, start, advanceRound } = room(t)
  start()
  moveTo(host, 180, 480)
  moveTo(host, 1030, 480)
  moveTo(host, 1030, 400)
  flush()
  assert.equal(player(guest, host.id).finished, true)
  assert.equal(host.phase, 'playing')
  moveTo(guest, 70, 210)
  moveTo(guest, 1030, 210)
  moveTo(guest, 1030, 280)
  flush()
  assert.equal(host.phase, 'passed')
  assert.equal(guest.phase, 'passed')
  advanceRound()
  for (const s of [host, guest]) {
    assert.equal(s.phase, 'playing')
    assert.equal(s.level.name, CAMPAIGN[1].name)
    assert.ok(s.humans.every(p => !p.finished))
  }
})

test('a shared single-level course ends in complete on both peers', t => {
  const { host, guest, start, flush, advanceRound } = room(t)
  host.selectCourse(safeLevel({
    name: 'Straightaway', walls: [], items: [], hazards: [],
    goal: { x: 500, y: 180, w: 300, h: 220 },
  }))
  flush()
  start()
  assert.equal(guest.level.name, 'Straightaway')
  moveTo(host, 650, 350)
  moveTo(guest, 650, 230)
  flush()
  assert.equal(host.phase, 'passed')
  advanceRound()
  assert.equal(host.phase, 'complete')
  assert.equal(guest.phase, 'complete')
})
