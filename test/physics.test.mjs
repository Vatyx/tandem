import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WIDTH, HEIGHT, RADIUS, CURSOR_SCALE, CURSOR_CORNER, CURSOR_HEIGHT, createWorld, addPlayer, removePlayer, movePlayer, step,
  clearOfWalls, moveAgainstWalls, cursorContact,
} from '../public/physics.mjs'

const diameter = RADIUS * 2
const near = (value, target) => assert.ok(Math.abs(value - target) < 1e-5, `${value} ≠ ${target}`)

function checkPositions({ players, walls }) {
  for (const p of players) {
    assert.ok(p.x >= RADIUS && p.x <= WIDTH - RADIUS)
    assert.ok(p.y >= RADIUS && p.y <= HEIGHT - RADIUS)
    for (const wall of walls) {
      const dx = Math.max(wall.x - p.x, p.x - wall.x - wall.w, 0)
      const dy = Math.max(wall.y - p.y, p.y - wall.y - wall.h, 0)
      assert.ok(Math.hypot(dx, dy) >= RADIUS - 1e-5)
    }
    for (const q of players) {
      if (p === q) continue
      assert.ok(Math.hypot(q.x - p.x, q.y - p.y) >= diameter - 1e-5)
    }
  }
}

test('joining the same spot preserves existing positions and unique IDs', () => {
  const w = createWorld()
  const first = addPlayer(w, 0, -1, 0)
  for (let i = 1; i < 8; i++) addPlayer(w, i, 0, 0)
  assert.equal(addPlayer(w, 0, 200, 300), first)
  assert.equal(w.players.length, 8)
  assert.equal(first.x, RADIUS)
  assert.equal(first.y, RADIUS)
  checkPositions(w)
  removePlayer(w, 0)
  removePlayer(w, 0)
  assert.equal(w.players.length, 7)
  assert.equal(addPlayer(w, 0, 0, 0).x, RADIUS)
  checkPositions(w)
})

test('mouse deltas accumulate once per tick irrespective of frame duration', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
    const w = createWorld()
    const p = addPlayer(w, 'a', 100, 100)
    movePlayer(w, 'a', 13, -10)
    movePlayer(w, 'a', -2, 14)
    step(w, dt)
    step(w, dt)
    near(p.x, 111)
    near(p.y, 104)
    assert.deepEqual(w.bumps, [])
  }
})

test('a flick pushes a stationary cursor, records one bump and leaves it there', () => {
  const w = createWorld()
  const a = addPlayer(w, 'a', 100, 200)
  const b = addPlayer(w, 'b', 400, 200)
  movePlayer(w, a.id, 900, 0)
  step(w, 1 / 60)
  near(a.x, 1000)
  near(b.x - a.x, diameter)
  near(a.y, 200)
  near(b.y, 200)
  assert.equal(w.bumps.length, 1)
  assert.equal(w.bumps[0].a, 'a')
  assert.equal(w.bumps[0].b, 'b')
  near(w.bumps[0].speed, 900 * 60)
  const restingX = b.x
  step(w)
  assert.deepEqual(w.bumps, [])
  movePlayer(w, a.id, -100, 0)
  step(w)
  near(b.x, restingX)
  near(b.x - a.x, diameter + 100)
  assert.deepEqual(w.bumps, [])
  checkPositions(w)
})

test('free pushes track every sample through a chain in either player order', () => {
  for (const sign of [-1, 1]) {
    const w = createWorld()
    const line = Array.from({ length: 8 }, (_, i) => addPlayer(w, i, 450 + i * diameter, 300))
    if (sign < 0) line.reverse()
    const start = line.map(p => p.x)
    let moved = 0
    for (const travel of [.25, .5, 1, 2, 12.25, 87, 1, 2, 1]) {
      moved += sign * travel
      movePlayer(w, line[0].id, sign * travel, 0)
      step(w)
      line.forEach((p, i) => near(p.x, start[i] + moved))
    }
    movePlayer(w, line[0].id, -sign, 0)
    step(w)
    near(line[0].x, start[0] + moved - sign)
    near(line[1].x, start[1] + moved)
    checkPositions(w)
  }
})

test('holding a push against an obstacle stores no movement on release', () => {
  const w = createWorld()
  w.walls.push({ x: 500, y: 0, w: 50, h: HEIGHT })
  const b = addPlayer(w, 'b', 500 - RADIUS - 15, 300)
  const a = addPlayer(w, 'a', b.x - diameter, 300)
  for (const px of [20, 10, 200, 400, 0]) {
    movePlayer(w, a.id, px, 0)
    step(w)
    near(a.x, 500 - RADIUS - diameter)
    near(b.x, 500 - RADIUS)
  }
  movePlayer(w, a.id, -1, 0)
  step(w)
  near(a.x, 500 - RADIUS - diameter - 1)
  near(b.x, 500 - RADIUS)
})

test('opposing fast inputs meet halfway without swapping sides', () => {
  const w = createWorld()
  const a = addPlayer(w, 'a', 600, 60)
  const b = addPlayer(w, 'b', 600, HEIGHT - 60)
  movePlayer(w, b.id, 0, -600)
  movePlayer(w, a.id, 0, 600)
  step(w)
  near(a.y, HEIGHT / 2 - CURSOR_HEIGHT / 2)
  near(b.y, HEIGHT / 2 + CURSOR_HEIGHT / 2)
  checkPositions(w)
})

test('an upward push stays under the stem even when the pointer tip is off center', () => {
  for (const offset of [-12, 0, 2, 19, 27, 33]) {
    for (const steps of [1, 60]) {
      const w = createWorld()
      const top = addPlayer(w, 'top', 600, 300)
      const bottom = addPlayer(w, 'bottom', 600 + offset * CURSOR_SCALE, 480)
      for (let i=0; i<steps; i++) {
        movePlayer(w, bottom.id, 0, -300/steps)
        step(w)
      }
      near(bottom.y, 180)
      near(top.x, 600)
      near(bottom.y - top.y, CURSOR_HEIGHT)
      checkPositions(w)
    }
  }
})

test('the debug corner radius matches rounded cursor contacts', () => {
  const corner = 2 * CURSOR_CORNER
  const inset = corner * (1 - 1 / Math.SQRT2)
  for (const sign of [-1, 1]) {
    const dx = sign * (diameter - inset)
    assert.equal(cursorContact(dx, CURSOR_HEIGHT - inset), undefined)
    assert.ok(cursorContact(dx, CURSOR_HEIGHT - inset - .01))
  }
})

test('a push travels through a line and stops against a wall', () => {
  const w = createWorld()
  const line = Array.from({ length: 8 }, (_, i) =>
    addPlayer(w, i, WIDTH - RADIUS - 50 - (7 - i) * diameter, 200))
  movePlayer(w, 0, 100, 0)
  step(w)
  assert.equal(w.bumps.length, line.length - 1)
  assert.ok(line.at(-1).x > WIDTH - RADIUS - 50)
  checkPositions(w)
  movePlayer(w, 0, 800, 0)
  step(w)
  near(line.at(-1).x, WIDTH - RADIUS)
  near(line[0].x, WIDTH - RADIUS - 7 * diameter)
  checkPositions(w)
})

test('a glancing push lets a cursor slide along a wall', () => {
  const w = createWorld()
  const a = addPlayer(w, 'a', WIDTH - RADIUS - 50, 100)
  const b = addPlayer(w, 'b', WIDTH - RADIUS, 115)
  movePlayer(w, a.id, 100, 0)
  step(w)
  assert.ok(b.y > 115)
  assert.ok(a.y < 100)
  near(b.x, WIDTH - RADIUS)
  checkPositions(w)
})

test('unknown, non-finite and extreme inputs cannot corrupt the room', () => {
  const w = createWorld()
  const p = addPlayer(w, 'a')
  movePlayer(w, 'absent', 100, 0)
  movePlayer(w, 'a', 5, NaN)
  movePlayer(w, 'a', Infinity, 5)
  step(w)
  near(p.x, WIDTH / 2)
  near(p.y, HEIGHT / 2)
  movePlayer(w, 'a', Number.MAX_VALUE, -Number.MAX_VALUE)
  step(w)
  near(p.x, WIDTH - RADIUS)
  near(p.y, RADIUS)
  checkPositions(w)
})

test('crowded spawns find clear ground outside interior walls', () => {
  const w = createWorld()
  w.walls.push({ x: 480, y: 240, w: 240, h: 180 })
  assert.equal(clearOfWalls(w, 480 - RADIUS, 300), true)
  assert.equal(clearOfWalls(w, 480 - RADIUS + 1, 300), false)
  assert.equal(clearOfWalls(w, 465, 225), true)
  assert.equal(clearOfWalls(w, 465, 225, 30), false)
  assert.equal(clearOfWalls(w, 0, 0), false)
  for (let i = 0; i < 8; i++) assert.ok(addPlayer(w, i, 600, 330))
  checkPositions(w)
})

test('spawning in a tight passage uses the exact wall offsets', () => {
  const w = createWorld()
  w.walls.push(
    { x: 0, y: 0, w: 600 - RADIUS, h: HEIGHT },
    { x: 600 + RADIUS, y: 0, w: 600 - RADIUS, h: HEIGHT },
  )
  const a = addPlayer(w, 'a', 100, 100)
  const b = addPlayer(w, 'b', 100, 100)
  near(a.x, 600)
  near(b.x, 600)
  checkPositions(w)
})

test('fast diagonal movement slides along either side of a thin wall', () => {
  const w = createWorld()
  w.walls.push({ x: 600, y: 0, w: 1, h: HEIGHT })
  const a = addPlayer(w, 'a', 50, 150)
  const b = addPlayer(w, 'b', WIDTH - 50, HEIGHT - 150)
  movePlayer(w, a.id, 1500, 200)
  movePlayer(w, b.id, -1500, -200)
  step(w)
  near(a.x, 600 - RADIUS)
  near(a.y, 350)
  near(b.x, 601 + RADIUS)
  near(b.y, HEIGHT - 350)
  assert.deepEqual(w.bumps, [])
  checkPositions(w)
})

test('a chain push into an interior corner stops without squeezing through', () => {
  const w = createWorld()
  w.walls.push(
    { x: 600, y: 100, w: 10, h: 300 },
    { x: 250, y: 400, w: 360, h: 10 },
  )
  const line = Array.from({ length: 5 }, (_, i) =>
    addPlayer(w, i, 330 + i * diameter, 400 - RADIUS))
  movePlayer(w, 0, 1100, 0)
  step(w)
  near(line.at(-1).x, 600 - RADIUS)
  near(line[0].x, 600 - RADIUS - 4 * diameter)
  movePlayer(w, line.at(-1).id, 400, 400)
  step(w)
  near(line.at(-1).x, 600 - RADIUS)
  near(line.at(-1).y, 400 - RADIUS)
  checkPositions(w)
})

test('isolated movement sweeps a round corner and preserves pending mouse deltas', () => {
  const w = createWorld()
  w.walls.push({ x: 300, y: 300, w: 100, h: 100 })
  const a = addPlayer(w, 'a', 100, 100)
  const b = addPlayer(w, 'b', 200, 200)
  movePlayer(w, a.id, -5, -6)
  assert.equal(moveAgainstWalls(w, a, 600, 600), a)
  near(a.x, 300 - RADIUS / Math.SQRT2)
  near(a.y, 300 - RADIUS / Math.SQRT2)
  assert.deepEqual([a.dx, a.dy], [-5, -6])
  assert.deepEqual([b.x, b.y], [200, 200])
  checkPositions(w)
})

test('a carried item only passes through a gap wide enough for its radius', () => {
  const w = createWorld()
  w.walls.push({ x: 500, y: 90, w: 2, h: HEIGHT - 90 })
  const item = { x: 150, y: 50 }
  moveAgainstWalls(w, item, 900, 0, 50)
  near(item.x, 500 - Math.sqrt(50 ** 2 - 40 ** 2))
  near(item.y, 50)
  assert.ok(clearOfWalls(w, item.x, item.y, 50))
  const cursor = addPlayer(w, 'a', 150, 50)
  moveAgainstWalls(w, cursor, 900, 0)
  near(cursor.x, 1050)
  near(cursor.y, 50)
})

test('onMove sees intermediate positions after wall and cursor contacts resolve', () => {
  const w = createWorld()
  w.walls.push({ x: 750, y: 240, w: 10, h: 100 })
  const a = addPlayer(w, 'a', 100, 300)
  const b = addPlayer(w, 'b', 550, 300)
  movePlayer(w, a.id, 1000, 0)
  let crossed = false
  step(w, 1 / 60, current => {
    assert.equal(current, w)
    checkPositions(current)
    if (Math.abs(a.x - 333) <= RADIUS) crossed = true
  })
  assert.ok(crossed)
  near(b.x, 750 - RADIUS)
  near(a.x, b.x - diameter)
})
