import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLORS, HATS, PLAYGROUND, TIP, applyInput, cleanName, joinGame, leaveGame, startGame,
} from '../public/game.mjs'
import { WIDTH, HEIGHT, RADIUS } from '../public/physics.mjs'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5,
  `Expected ${expected}, got ${actual}`)
const position = p => [p.x, p.y]
const pointer = (type, { x, y }) => ({ type, x, y })
const bots = game => game.players.filter(p => p.bot)

// Put two cursor centers on a horizontal line and the first item at the
// second player's cursor tip to isolate head-on collisions.
const level = {
  spawns: [[140, 300], [240, 300], [800, 300]],
  items: [
    { id: 'coin', x: 240 + TIP.x, y: 300 + TIP.y, radius: 50 },
    { id: 'key', x: 510 + TIP.x, y: 300 + TIP.y, radius: 42 },
  ],
}

test('practice cursors can be pushed and yield their slots to guests', () => {
  const game = startGame('host', 'Ada', level)
  const [first, second] = bots(game)
  assert.equal(bots(game).length, 2)
  const events = applyInput(game, 'host', { type: 'delta', dx: 100, dy: 0 }, level)
  assert.ok(first.x > level.spawns[1][0])
  assert.deepEqual(position(second), level.spawns[2])
  assert.ok(events.some(e => e.type === 'bump' && e.b === first.id))

  const guest = joinGame(game, 'guest', 'Bex', level)
  assert.equal(bots(game).length, 0)
  assert.equal(guest.slot, 1)
  joinGame(game, 'other', 'Cam', level)
  leaveGame(game, 'guest', level)
  assert.equal(bots(game).length, 0)
  leaveGame(game, 'other', level)
  assert.equal(bots(game).length, 2)
})

test('only a solo host may toggle practice, and the setting survives visits', () => {
  const game = startGame('host')
  const disable = { type: 'practice', enabled: false }
  joinGame(game, 'guest')
  applyInput(game, 'guest', disable)
  applyInput(game, 'host', disable)
  assert.equal(game.practice, true)
  leaveGame(game, 'guest')
  applyInput(game, 'host', disable)
  assert.equal(game.players.length, 1)
  joinGame(game, 'guest')
  leaveGame(game, 'guest')
  assert.equal(game.players.length, 1)
  applyInput(game, 'host', { type: 'practice', enabled: true })
  assert.equal(bots(game).length, 2)
})

test('player slots are unique, capped, and reusable after leaving', () => {
  const game = startGame('host')
  for (let i = 1; i < COLORS.length; i++) joinGame(game, 'guest' + i)
  joinGame(game, 'guest1')
  joinGame(game, 'overflow')
  assert.equal(game.players.length, COLORS.length)
  assert.equal(new Set(game.players.map(p => p.slot)).size, COLORS.length)
  assert.ok(!game.players.some(p => p.id === 'overflow'))
  leaveGame(game, 'guest2')
  assert.equal(joinGame(game, 'replacement').slot, 2)
})

test('names keep Unicode letters, strip symbols, limit length and allow a fallback', () => {
  assert.equal(cleanName('   Jú✨no   北_2-   '), 'Júno 北_2-')
  assert.equal(cleanName('abcdefghijklmnop'), 'abcdefghijklmn')
  assert.equal(cleanName({ name: 'Ada' }), '')
  const game = startGame('host', '  Ada! ')
  const guest = joinGame(game, 'guest')
  const fallback = guest.name
  assert.ok(fallback.length > 0)
  applyInput(game, 'guest', { type: 'name', id: 'host', name: ' Bex!' })
  assert.equal(game.players[0].name, 'Ada')
  assert.equal(guest.name, 'Bex')
  applyInput(game, 'guest', { type: 'name', name: '  😎  ' })
  assert.equal(guest.name, fallback)
})

test('movement uses the sending peer and ignores unknown senders', () => {
  const game = startGame('host')
  const host = game.players[0]
  const guest = joinGame(game, 'guest')
  const input = { type: 'delta', id: 'host', dx: 12, dy: -6, seq: 7 }
  const before = structuredClone(game)
  assert.deepEqual(applyInput(game, 'stranger', input), [])
  assert.deepEqual(game, before)
  applyInput(game, 'guest', input)
  assert.deepEqual(host, before.players[0])
  near(guest.x, before.players[1].x + 12)
  near(guest.y, before.players[1].y - 6)
  assert.equal(guest.seq, 7)
})

test('style changes are limited to known colors and hats on the sender', () => {
  const game = startGame('host')
  const guest = joinGame(game, 'guest', 'Bex')
  const hostBefore = { ...game.players[0] }
  applyInput(game, guest.id, { type: 'style', id: 'host', color: 3, hat: 2 })
  assert.deepEqual(game.players[0], hostBefore)
  assert.equal(guest.color, 3)
  assert.equal(guest.hat, 2)
  assert.equal(guest.name, 'Bex')
  const saved = { ...guest }
  applyInput(game, guest.id, { type: 'style', color: COLORS.length, hat: HATS.length })
  applyInput(game, guest.id, { type: 'style', color: -1, hat: '4' })
  assert.deepEqual(guest, saved)
})

test('a cursor push carries the held item and emits the contact point', () => {
  const game = startGame('host', 'Ada', level)
  const host = game.players[0]
  const guest = joinGame(game, 'guest', 'Bex', level)
  const coin = game.items[0]
  assert.deepEqual(applyInput(game, 'guest', pointer('down', coin), level),
    [{ type: 'grab', id: 'guest', item: 'coin' }])
  const [hit] = applyInput(game, 'host', { type: 'delta', dx: 160, dy: 0 }, level)
  assert.equal(hit.type, 'bump')
  assert.deepEqual([hit.a, hit.b], ['host', 'guest'])
  near(hit.x, (host.x + guest.x) / 2)
  near(hit.y, guest.y)
  near(guest.x - host.x, 2 * RADIUS)
  assert.ok(guest.x > level.spawns[1][0])
  assert.equal(coin.owner, 'guest')
  near(coin.x, guest.x + TIP.x)
  near(coin.y, guest.y + TIP.y)

  const resting = guest.x
  applyInput(game, 'host', { type: 'delta', dx: -60, dy: 0 }, level)
  near(guest.x, resting)
  applyInput(game, 'guest', { ...pointer('move', level.items[0]), distance: 1 }, level)
  assert.ok(guest.x < resting && guest.x > resting - 2)
})

test('two cursors cannot claim one item or release it for each other', () => {
  const game = startGame('host', 'Ada', level)
  joinGame(game, 'guest', 'Bex', level)
  const [coin, key] = game.items
  applyInput(game, 'guest', pointer('down', coin), level)
  // This point is inside the coin, just beyond the other cursor's contact radius.
  const aim = { x: coin.x - 45, y: coin.y }
  assert.deepEqual(applyInput(game, 'host', pointer('down', aim), level), [])
  applyInput(game, 'host', { ...pointer('up', aim), id: 'guest' }, level)
  assert.equal(coin.owner, 'guest')
  applyInput(game, 'guest', pointer('down', key), level)
  assert.equal(key.owner, null)
  assert.equal(coin.owner, 'guest')
  const released = applyInput(game, 'guest', pointer('up', coin), level)
  assert.deepEqual(released, [{ type: 'drop', id: 'guest', item: 'coin' }])
  assert.equal(coin.owner, null)
  applyInput(game, 'host', pointer('down', coin), level)
  assert.equal(coin.owner, 'host')
})

test('dragging preserves the grab offset, respects edges and drops on disconnect', () => {
  const game = startGame('host')
  const guest = joinGame(game, 'guest')
  const star = game.items[0]
  applyInput(game, 'guest', { type: 'down', x: star.x + 15, y: star.y - 5 })
  assert.equal(star.owner, guest.id)
  applyInput(game, 'guest', { type: 'move', x: 190, y: 160 })
  near(star.x, 175)
  near(star.y, 165)
  applyInput(game, 'guest', { type: 'move', x: -100, y: HEIGHT + 100 })
  near(star.x, star.radius)
  near(star.y, HEIGHT - star.radius)
  const last = position(star)
  leaveGame(game, guest.id)
  assert.equal(star.owner, null)
  assert.deepEqual(position(star), last)
  assert.deepEqual(applyInput(game, guest.id, pointer('down', star)), [])
  assert.equal(star.owner, null)
})

test('an empty click pings the cursor tip and stays inside the playfield', () => {
  const game = startGame('host')
  const [ping] = applyInput(game, 'host', { type: 'down', x: WIDTH + 50, y: 320 })
  assert.equal(ping.type, 'ping')
  assert.equal(ping.id, 'host')
  near(ping.x, WIDTH - RADIUS + TIP.x)
  near(ping.y, 320)
  assert.ok(game.items.every(it => it.owner === null))
})

test('only a host reset restores all spawns, item order and ownership', () => {
  const game = startGame('host', 'Ada')
  const initial = structuredClone(game.items)
  joinGame(game, 'guest', 'Bex')
  applyInput(game, 'guest', pointer('down', game.items[0]))
  applyInput(game, 'host', { type: 'delta', dx: -90, dy: 20 })
  assert.equal(game.items.at(-1).owner, 'guest')
  const before = structuredClone(game)
  assert.deepEqual(applyInput(game, 'guest', { type: 'reset', id: 'host' }), [])
  assert.deepEqual(game, before)
  assert.deepEqual(applyInput(game, 'host', { type: 'reset' }), [{ type: 'reset' }])
  assert.deepEqual(game.items, initial)
  assert.deepEqual(game.players.map(p => p.name), ['Ada', 'Bex'])
  for (const p of game.players) assert.deepEqual(position(p), PLAYGROUND.spawns[p.slot])
})

test('grab and drag a bot in any direction, release immediately and reset cleanly', () => {
  const scene = {items:[],walls:[],spawns:[[400,300],[400,345],[925,400]]}
  const game = startGame('host','Host',scene)
  const [host, bot] = game.players
  const act = cmd=>applyInput(game,'host',cmd,scene)
  act({type:'down'})
  assert.equal(host.carry,bot.id)
  for(const [dx,dy] of [[125,-25],[30,40],[-155,-15]]) {
    const [x,y] = position(bot)
    act({type:'delta',dx,dy})
    near(bot.x,x+dx)
    near(bot.y,y+dy)
  }
  act({type:'up'})
  assert.equal(host.carry,null)
  act({type:'down'})
  act({type:'reset'})
  assert.equal(host.carry,null)
  act({type:'down'})
  act({type:'practice',enabled:false})
  assert.equal(host.carry,null)
})

test('a hand cannot grab through a thin wall or pull a cursor through one', () => {
  const scene = {items:[],walls:[{x:400,y:200,w:2,h:200}],spawns:[[383,300],[419,300],[925,400]]}
  const game = startGame('host','Host',scene)
  const [host,bot]=game.players
  const act = cmd=>applyInput(game,'host',cmd,scene)
  act({type:'down'})
  assert.ok(!host.carry)
  Object.assign(host,{x:360,y:174})
  Object.assign(bot,{x:360,y:218})
  act({type:'down'})
  assert.equal(host.carry,bot.id)
  act({type:'delta',dx:200,dy:0})
  assert.equal(host.carry,null)
  near(bot.x,400-RADIUS)
  near(host.x,560)
  act({type:'delta',dx:-1,dy:0})
  near(host.x,559)
})
