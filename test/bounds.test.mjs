import test from 'node:test'
import assert from 'node:assert/strict'
import { drawBounds } from '../public/bounds.mjs'
import { startGame, PLAYGROUND, TIP } from '../public/game.mjs'
import { RADIUS, CURSOR_CORNER, CURSOR_HEIGHT } from '../public/physics.mjs'

class Node {
  children = []
  attrs = {}
  ownerDocument = { createElementNS: () => new Node() }
  append(node) { this.children.push(node); node.parent = this }
  setAttribute(name, value) { this.attrs[name] = String(value) }
  replaceChildren() { this.children = [] }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1) }
}

test('bounds reflect the actual physics shapes and click point', () => {
  const group = new Node()
  const game = startGame('a')
  const level = { ...PLAYGROUND, hazards:[{x:61,y:70,w:120,h:42}], goal:{x:850,y:55,w:210,h:255} }
  const before = structuredClone(game)
  drawBounds(group, game, level, true)
  const layer = group.children[0]
  assert.equal(layer.attrs['pointer-events'], 'none')
  const [, wall, , hazard, goal, toys, people] = layer.children
  for (const [node, rect] of [[wall,game.walls[0]], [hazard,level.hazards[0]], [goal,level.goal]]) {
    assert.deepEqual(['x','y','width','height'].map(k => +node.attrs[k]), [rect.x, rect.y, rect.w, rect.h])
    assert.equal(node.attrs['vector-effect'], 'non-scaling-stroke')
  }
  assert.deepEqual(toys.children.map(n => +n.attrs.r), game.items.map(it => it.radius))
  assert.equal(people.children.length, game.players.length)
  const [box, circle, center, tip] = people.children[0].children
  assert.equal(+box.attrs.rx, CURSOR_CORNER)
  assert.equal(+box.attrs.width, 2*RADIUS)
  assert.equal(+box.attrs.height, CURSOR_HEIGHT)
  assert.equal(+circle.attrs.r, RADIUS)
  assert.ok(+center.attrs.r > 0)
  assert.deepEqual([+tip.attrs.cx, +tip.attrs.cy], [TIP.x, TIP.y])
  assert.deepEqual(game, before)
})

test('bounds follow motion, membership and level changes and disappear when disabled', () => {
  const group = new Node()
  const game = startGame('a')
  drawBounds(group, game, PLAYGROUND, false)
  assert.equal(group.children.length, 0)
  drawBounds(group, game, PLAYGROUND, true)
  const layer = group.children[0]
  const people = layer.children.at(-1)
  const first = people.children[0]
  game.players[0].x = 400
  game.players.pop()
  game.items.reverse()
  drawBounds(group, game, PLAYGROUND, true)
  assert.equal(people.children.length, game.players.length)
  assert.equal(people.children[0], first)
  assert.equal(first.attrs.transform, `translate(400 ${game.players[0].y})`)
  assert.deepEqual(layer.children.at(-2).children.map(n => +n.attrs.r), game.items.map(it => it.radius))
  drawBounds(group, game, { ...PLAYGROUND }, true)
  assert.notEqual(group.children[0], layer)
  drawBounds(group, game, PLAYGROUND, false)
  assert.equal(group.children.length, 0)
})
