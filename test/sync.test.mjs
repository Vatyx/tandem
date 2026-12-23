import test from 'node:test'
import assert from 'node:assert/strict'
import { Timeline } from '../public/sync.mjs'

const frame = 1000 / 60
const offset = 3000 // sender and receiver clocks need not have the same origin
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5,
  `Expected ${expected}, got ${actual}`)

function state(x) {
  return {
    players: [
      { id: 'remote', x, y: 400 - x },
      { id: 'local', x: x + 100, y: 250 },
      { id: 'practice', x: x + 200, y: 350, bot: true },
    ],
    items: [
      { id: 'star', x: x + 5, y: 390 - x, owner: 'remote' },
      { id: 'ring', x: x + 90, y: 230, owner: 'local' },
      { id: 'block', x: x + 180, y: 250, owner: null },
    ],
  }
}

function pair() {
  const timeline = new Timeline()
  timeline.push(state(100), 0, offset)
  timeline.push(state(160), frame, offset + frame)
  return timeline
}

test('only remote cursors and the items they carry interpolate across clock offsets', () => {
  const timeline = pair()
  const live = state(160)
  live.players[0].name = 'Bex'
  const view = timeline.sample(offset + 1.5 * frame, live, 'local', new Map())
  near(view.players[0].x, 130)
  near(view.players[0].y, 270)
  near(view.items[0].x, 135)
  near(view.items[0].y, 260)
  assert.equal(view.players[0].name, 'Bex')
  assert.deepEqual(view.players.slice(1), live.players.slice(1))
  assert.deepEqual(view.items.slice(1), live.items.slice(1))
  assert.equal(live.players[0].x, 160)
  assert.equal(live.items[0].x, 165)
})

test('a recent contact keeps both the pushed cursor and its item current', () => {
  const timeline = pair()
  const live = state(160)
  const contacts = new Map([['remote', offset + 1.5 * frame]])
  const touching = timeline.sample(offset + 1.25 * frame, live, 'local', contacts)
  assert.deepEqual(touching, live)
  const later = timeline.sample(offset + 1.75 * frame, live, 'local', contacts)
  near(later.players[0].x, 145)
  near(later.items[0].x, 150)
})

test('stale frames and roster changes cannot bring a departed cursor back', () => {
  const timeline = pair()
  timeline.push(state(999), frame / 2, offset + frame * 1.1)
  const live = state(160)
  live.players[2] = { id: 'new', x: 625, y: 203 }
  live.players.reverse()
  live.items.reverse()
  const view = timeline.sample(offset + 1.5 * frame, live, 'local', new Map())
  assert.deepEqual(view.players.map(p => p.id), ['new', 'local', 'remote'])
  assert.deepEqual(view.players[0], live.players[0])
  near(view.players[2].x, 130)
  near(view.items[2].x, 135)
})

test('sampling holds the last confirmed pose during silence without extrapolating', () => {
  const timeline = pair()
  const live = state(160)
  const contacts = new Map()
  assert.deepEqual(timeline.sample(offset + 500, live, 'local', contacts), live)
  assert.deepEqual(timeline.sample(offset + 900, live, 'local', contacts), live)
  // A single update after an idle interval should take a short time to blend.
  const next = state(250)
  timeline.push(next, 1000, offset + 1000)
  const resumed = timeline.sample(offset + 1000, next, 'local', contacts)
  assert.ok(resumed.players[0].x > 160 && resumed.players[0].x <= 250)
  assert.deepEqual(timeline.sample(offset + 1100, next, 'local', contacts), next)
})

test('reset discards the pre-reset trajectory', () => {
  const timeline = pair()
  timeline.push(state(55), 2 * frame, offset + 2 * frame, true)
  const live = state(55)
  assert.deepEqual(timeline.sample(offset + 2 * frame, live, 'local', new Map()), live)
  timeline.push(state(85), 3 * frame, offset + 3 * frame)
  const view = timeline.sample(offset + 3.5 * frame, state(85), 'local', new Map())
  near(view.players[0].x, 70)
})

test('jitter increases the buffer, then steady arrivals let it recover', () => {
  const timeline = new Timeline()
  let tick = 0
  function advance(count, extraDelay) {
    for (let i = 0; i < count; i++) {
      const time = tick++ * frame
      timeline.push(state(100), time, offset + time + (i % 2 ? extraDelay : 0))
    }
  }
  advance(60, 0)
  const baseline = timeline.delay
  near(baseline, frame)
  advance(60, 12)
  const buffered = timeline.delay
  assert.ok(buffered > baseline + 8)
  near(timeline.offset, offset)
  advance(180, 0)
  assert.ok(timeline.delay < baseline + 1)
  assert.ok(timeline.delay >= frame)
})
