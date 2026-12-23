import test from 'node:test'
import assert from 'node:assert/strict'
import { axisDelta } from '../public/movement.mjs'
import { RADIUS, createWorld, addPlayer, movePlayer, step } from '../public/physics.mjs'
import { play, unlock } from '../public/feedback.mjs'
import { Session } from '../public/session.mjs'
import { webcrypto } from 'node:crypto'

globalThis.crypto ??= webcrypto

test('moving away from an edge or a wall responds to the first pixel', () => {
  for (const sign of [1,-1]) {
    for (const excess of [1, 10, 240, 450]) {
      const previous = 500 + sign*excess
      assert.equal(axisDelta(previous-sign, previous, 500), -sign)
      assert.equal(axisDelta(previous, previous, 500), 0)
    }
  }
  const game = createWorld()
  game.walls=[{x:500, y:0, w:50, h:660}]
  const player = addPlayer(game,'a',400,300)
  let old = player.x
  function move(x) {
    movePlayer(game,'a',axisDelta(x,old,player.x),0)
    step(game)
    old = x
  }
  move(720)
  assert.equal(player.x,500 - RADIUS)
  move(719)
  assert.equal(player.x,500 - RADIUS - 1)
})

test('contact produces neither audio nor visual effects while other sounds still work', t => {
  let sounds=0
  const param = {setValueAtTime(){},exponentialRampToValueAtTime(){},linearRampToValueAtTime(){}}
  globalThis.document={hidden:false}
  globalThis.window={AudioContext:class {
    state='running'
    createGain(){return {connect(){},gain:param}}
    createOscillator(){sounds++; return {frequency:param,connect(node){return node},start(){},stop(){}}}
  }}
  t.after(()=>{ delete globalThis.document; delete globalThis.window })
  unlock()
  play({type:'bump',x:10,y:20,a:1,b:2},{players:[{id:1},{id:2}]})
  assert.equal(sounds,0)
  play({type:'grab'})
  assert.equal(sounds,1)
})

test('a host can reconnect after sleep without losing its local players or positions', t => {
  let handlers, retry
  t.mock.method(globalThis,'setTimeout',fn=> { retry=fn })
  const host = new Session(null,{}, {ready(){},notice(){},error(){},change(){}}, h=>{
    handlers=h
    return {close(){},send(){},broadcast(){}}
  })
  const original=host.room
  handlers.onReady('h1','h1')
  host.addLocal()
  host.input({type:'delta',dx:29,dy:-12})
  const x=host.me.x
  handlers.onError('offline')
  assert.equal(host.status,'offline')
  retry()
  handlers.onReady('h2','h2')
  assert.equal(host.status,'live')
  assert.equal(host.room,original)
  assert.equal(host.me.x,x)
  assert.equal(host.me.id,'h2')
  assert.equal(host.humans.length,2)
  host.close()
})
