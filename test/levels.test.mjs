import test from 'node:test'
import assert from 'node:assert/strict'
import { CAMPAIGN, safeLevel, danger, inGoal } from '../public/levels.mjs'
import { createWorld, addPlayer, movePlayer, step, clearOfWalls, RADIUS } from '../public/physics.mjs'

test('the exit checks cursor centers and danger checks the whole circle', () => {
  const zone = { x: 200, y: 200, w: 160, h: 80 }
  const map = { goal: zone, hazards: [zone] }
  assert.equal(inGoal(map, { x: 199, y: 201 }), false)
  assert.equal(inGoal(map, { x: 360, y: 280 }), true)
  assert.equal(danger(map, { x: 200 - RADIUS, y: 215 }), true)
  assert.equal(danger(map, { x: 200 - RADIUS - 1, y: 215 }), false)
  assert.equal(danger(map, { x: 200 - RADIUS * .6, y: 200 - RADIUS * .8 }), true)
  assert.equal(danger(map, { x: 200 - RADIUS * .75, y: 200 - RADIUS * .75 }), false)
  assert.equal(inGoal({}, { x: 160, y: 240 }), false)
  assert.equal(danger({}, { x: 160, y: 240 }), false)
})

function checkSpawns(level) {
  assert.equal(level.spawns.length, 8)
  for (const [i, [x, y]] of level.spawns.entries()) {
    assert.ok(y >= 75 + RADIUS && y <= 620 - RADIUS)
    assert.ok(clearOfWalls(level, x, y))
    assert.equal(danger(level, { x, y }), false)
    assert.equal(danger({ hazards: [level.goal] }, { x, y }), false)
    for (const [a, b] of level.spawns.slice(0, i)) {
      assert.ok(Math.hypot(x - a, y - b) >= 2 * RADIUS)
    }
  }
}

test('editor geometry gets fresh, deterministic spawn points clear of the new obstacles', () => {
  const level = {
    spawns: [[20, 20]],
    walls: [{ x: 0, y: 75, w: 150, h: 545 }],
    hazards: [{ x: 155, y: 75, w: 65, h: 250 }],
    goal: { x: 155, y: 325, w: 65, h: 295 },
    items: [{ x: 305, y: 285, radius: 50 }],
  }
  const result = safeLevel(level)
  assert.deepEqual(level.spawns, [[20, 20]])
  assert.deepEqual(result, safeLevel(level))
  checkSpawns(result)
  for (const [x, y] of result.spawns) {
    assert.ok(x > 240 && x < 500)
    assert.ok(Math.hypot(x - 305, y - 285) > 50 + RADIUS)
  }
  assert.throws(() => safeLevel({ hazards: [{ x: 0, y: 0, w: 1200, h: 660 }] }), /eight cursors/)
})

test('a narrow spawn strip allows room for every cursor stem', () => {
  const level = safeLevel({
    walls: [{ x: 2 * RADIUS, y: 0, w: 1100 - 2 * RADIUS, h: 660 }],
    goal: { x: 1100, y: 0, w: 100, h: 660 },
  })
  checkSpawns(level)
  const world = { ...createWorld(), walls: level.walls }
  for (const [i, [x, y]] of level.spawns.entries()) {
    const p = addPlayer(world, i, x, y)
    assert.deepEqual([p.x, p.y], [x, y])
  }
})

// Move all eight actual physics bodies through each course. Fill the back
// row first so later arrivals needn't dislodge anyone already at the exit.
const routes = [
  i => [[960, i % 2 ? 195 : 505]],
  () => [[460, 485], [710, 220], [960, 485]],
  () => [[400, 410], [600, 240], [800, 460], [960, 290]],
]
for (const [n, level] of CAMPAIGN.entries()) {
  test(level.name + ' has a safe route for eight simultaneous finishers', () => {
    checkSpawns(level)
    const world = { ...createWorld(), walls: level.walls }
    const queue = level.spawns.map(([x, y], i) => addPlayer(world, i, x, y))
    queue.sort((a, b) => b.x - a.x)
    for (const [index, player] of queue.entries()) {
      function move(x, y) {
        movePlayer(world, player.id, x - player.x, y - player.y)
        step(world, 1 / 60, () => {
          assert.ok(!danger(level, player))
          assert.ok(clearOfWalls(world, player.x, player.y))
        })
        assert.ok(Math.hypot(player.x - x, player.y - y) < .001)
        assert.equal(world.bumps.length, 0)
      }
      move(230, player.y)
      const finish = [index < 4 ? 1110 : 1020, 266 + (index % 4) * 56]
      for (const [x, y] of [...routes[n](index), finish]) {
        move(player.x, y)
        move(x, y)
      }
    }
    assert.ok(world.players.every(p => inGoal(level, p)))
  })
}
