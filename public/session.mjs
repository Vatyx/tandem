import { connect } from './peers.mjs'
import { applyInput, startGame, joinGame, leaveGame, syncItems, freeCursor, PLAYGROUND } from './game.mjs'
import { moveAgainstWalls } from './physics.mjs'
import { Timeline } from './sync.mjs'
import { CAMPAIGN, inGoal, danger } from './levels.mjs'

function code() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), n => alphabet[n % alphabet.length]).join('')
}
const find = (list, id) => list.find(p => p.id === id)

// Each app owns its local cursors. The host coordinates membership and
// round transitions and forwards the other owners' messages unchanged.
export class Session {
  timelines = new Map()
  contacts = new Map()
  pending = new Map()
  itemActions = new Map()
  epoch = 0
  phase = 'lobby'
  level = PLAYGROUND
  index = 0
  reason = ''
  locals = []
  constructor(room, style, hooks, transport = connect) {
    this.transport = transport
    this.room = room || code()
    this.isHost = !room
    this.style = style
    this.hooks = hooks
    this.status = 'connecting'
    this.connect()
  }
  connect() {
    this.net = this.transport({
      room: this.room, role: this.isHost ? 'host' : 'guest',
      onReady: (id, host) => {
        if (this.isHost && this.game) {
          const oldId = this.id
          find(this.game.players, oldId).id = id
          freeCursor(this.game, oldId)
          for (const item of this.game.items) if (item.owner === oldId) item.owner = id
          if (this.active === oldId) this.active = id
          this.locals[0] = this.id = this.host = this.game.host = id
          this.status = 'live'
          this.retry = 0
          this.hooks.notice('Lobby reconnected · ' + this.room)
          this.hooks.change([])
          return
        }
        this.active = this.id = id
        this.locals = [id]
        this.host = host
        if (this.isHost) this.newGame()
      },
      onPeer: id => {
        if (!this.isHost) return
        const p = joinGame(this.game, id, '', this.level)
        if (!p) return this.net.send(id,{type:'full'})
        this.net.send(id, {type:'welcome', game:this.game, ...this.round()})
        this.net.broadcast({type:'join', id})
        this.hooks.change([{type:'join', id}])
      },
      onLeave: id => {
        if (!this.isHost) return
        this.net.broadcast({type:'leave', id})
        this.leave(id)
      },
      onData: (id, msg) => {
        if (this.isHost) {
          if (msg.type !== 'cursor') return
          this.net.broadcast({...msg, id})
          this.receiveCursor(id, msg)
        } else this.receiveRoom(msg)
      },
      onError: (reason, peer) => {
        if (this.isHost && peer && reason === 'failed') return this.hooks.notice('A player couldn’t connect.')
        if (this.isHost && reason === 'taken') {
          this.room = code()
          this.connect()
          return
        }
        this.status = 'offline'
        if (this.isHost && !this.game) {
          this.active = this.id = this.host = 'local'
          this.locals = [this.id]
          this.newGame(false)
        }
        if (this.isHost && reason === 'offline') {
          this.retry = (this.retry || 0) + 1
          this.reconnectTimer = setTimeout(() => this.connect(), Math.min(15000, 1000 * 2 ** Math.min(this.retry,4)))
          if (this.retry > 1) return
        }
        this.hooks.error(reason)
      }
    })
  }
  newGame(online = true) {
    this.game = startGame(this.id, this.style.name, this.level)
    applyInput(this.game, this.id, {type:'style', ...this.style}, this.level)
    if (online) this.status = 'live'
    this.hooks.ready()
    this.hooks.change([])
  }
  get me() { return find(this.game.players, this.active) }
  get humans() { return this.game.players.filter(p => !p.bot) }
  get courses() { return this.custom ? [this.custom] : CAMPAIGN }
  addLocal() {
    if (!this.isHost || this.humans.length >= 8) return
    const id = 'local-' + code()
    const p = joinGame(this.game, id, '', this.level)
    this.locals.push(id)
    this.net.broadcast({type:'join',id})
    this.send(id)
    this.hooks.change([{type:'join',id}])
    return p
  }
  removeLocal(id) {
    if (id === this.id || !this.locals.includes(id)) return
    this.locals = this.locals.filter(i => i !== id)
    if (this.active === id) this.active = this.id
    this.net.broadcast({type:'leave',id})
    this.leave(id)
  }
  leave(id) {
    const p = find(this.game.players, id)
    if (!p) return
    leaveGame(this.game, id, this.level)
    this.timelines.delete(id)
    this.pending.delete(id)
    this.contacts.delete(id)
    for (const { confirmed } of this.itemActions.values()) {
      if (confirmed.owner === id) confirmed.owner = null
    }
    this.hooks.change([{type:'leave', name:p.name}])
    this.checkRound()
  }
  receiveRoom(msg) {
    if (msg.type === 'full') {
      this.close()
      this.hooks.error('full')
    } else if (msg.type === 'welcome' && !this.game) {
      this.readRound(msg)
      this.game = msg.game
      this.status = 'live'
      this.hooks.ready()
      this.input({type:'style', ...this.style})
    } else if (this.game) {
      switch (msg.type) {
        case 'join':
          if (msg.id !== this.id) {
            joinGame(this.game, msg.id, '', this.level)
            this.hooks.change([{type:'join', id:msg.id}])
          }
          break
        case 'leave': this.leave(msg.id); break
        case 'round': this.readRound(msg); break
        case 'cursor': this.receiveCursor(msg.id, msg); break
      }
    }
  }
  round() {
    const {epoch,phase,index,level,custom,reason} = this
    return {epoch,phase,index,level,custom,reason}
  }
  readRound(msg) {
    const changed = msg.epoch !== this.epoch
    for (const key of ['epoch','phase','index','level','custom','reason']) this[key] = msg[key]
    if (!this.game) return
    if (changed) this.resetScene()
    this.hooks.change([{type:'round'}])
  }
  resetScene() {
    this.timelines.clear()
    this.contacts.clear()
    this.pending.clear()
    this.itemActions.clear()
    const lobby = this.phase === 'lobby'
    if (!lobby && this.game.players.some(p => p.bot)) this.restoreBots = true
    if (this.humans.length === 1) {
      applyInput(this.game, this.host, {type:'practice', enabled:lobby && !!this.restoreBots}, PLAYGROUND)
    } else this.game.practice = lobby && !!this.restoreBots
    applyInput(this.game, this.host, {type:'reset'}, this.level)
    for (const p of this.game.players) {
      p.ready = false
      p.dead = false
      p.finished = false
    }
  }
  // A new epoch discards late packets from the previous level or attempt.
  start(phase, index = 0) {
    if (!this.isHost) return
    clearTimeout(this.timer)
    if (this.phase === 'lobby') this.restoreBots = this.game.practice
    this.phase = phase
    this.reason = ''
    this.index = index
    this.level = phase === 'lobby' ? PLAYGROUND : this.courses[index]
    this.epoch++
    this.resetScene()
    this.net.broadcast({type:'round', ...this.round()})
    this.hooks.change([{type:'reset'}])
  }
  selectCourse(level) {
    if (!this.isHost) return
    this.custom = level
    this.start('lobby')
  }
  checkRound() {
    if (!this.isHost || !this.game) return
    const all = this.humans
    if (this.phase === 'lobby') {
      if (all.length && all.every(p => p.ready)) this.start('playing')
      return
    }
    if (this.phase !== 'playing') return
    const lost = all.find(p => p.dead)
    if (!lost && !all.every(p => p.finished)) return
    this.phase = lost ? 'failed' : 'passed'
    this.reason = lost ? lost.name + ' touched a red zone.' : 'Everyone reached the exit!'
    this.net.broadcast({type:'round', ...this.round()})
    this.hooks.change([{type:'round'}])
    this.timer = setTimeout(() => {
      if (lost) this.start('playing', this.index)
      else if (this.index + 1 < this.courses.length) this.start('playing', this.index + 1)
      else {
        this.phase = 'complete'
        this.net.broadcast({type:'round', ...this.round()})
        this.hooks.change([{type:'round'}])
      }
    }, 2200)
  }
  progress(player) {
    if (this.phase !== 'playing' || player.bot) return
    player.dead ||= danger(this.level,player)
    player.finished = inGoal(this.level,player)
  }
  input(cmd, id = this.active) {
    if (!this.game || (!this.isHost && this.status !== 'live')) return
    if (!['lobby','playing'].includes(this.phase) && cmd.type !== 'style') return
    if (cmd.type === 'reset') return this.start(this.phase, this.index)
    const p = find(this.game.players, id)
    if (!p || (!p.bot && !this.locals.includes(id))) return
    if (cmd.type === 'ready') p.ready = !!cmd.ready
    const before = this.game.players.map(({id,x,y}) => ({id,x,y}))
    const events = applyInput(this.game, id, cmd, this.level, () => {
      for (const player of this.game.players) {
        if (this.locals.includes(player.id)) this.progress(player)
      }
    })
    const pushes = []
    // Locally simulated debug cursors have the same movement and ownership
    // rules. Only a remote owner needs a displacement message for a push.
    for (const other of this.game.players) {
      if (other.id === id || other.bot) continue
      const old = find(before, other.id)
      if (!old || (other.x === old.x && other.y === old.y)) continue
      if (this.locals.includes(other.id)) {
        this.send(other.id)
        continue
      }
      const push = {id:other.id, dx:other.x-old.x, dy:other.y-old.y, seq:p.seq + 1}
      pushes.push(push)
      const pending = this.pending.get(other.id) || []
      pending.push({...push, source:id})
      this.pending.set(other.id, pending)
      this.contacts.set(other.id, performance.now() + 110)
    }
    if (!p.bot) this.send(p.id, events, pushes)
    this.hooks.change(events)
    this.checkRound()
  }
  send(id, events = [], pushes = [], ack) {
    const p = find(this.game.players, id)
    if (!p || (this.isHost && this.humans.length === this.locals.length)) return
    p.seq++
    const action = events.find(e => e.type === 'grab' || e.type === 'drop')
    if (action && !this.isHost) {
      // While an action is in flight, preserve the local drag and process
      // competing grabs in relay order on a separate copy of the item.
      const confirmed = this.itemActions.get(action.item)?.confirmed ||
        { owner: action.type === 'drop' ? id : null }
      this.itemActions.set(action.item, {seq:p.seq, confirmed})
    }
    const item = this.game.items.find(it => it.owner === id || it.id === action?.item)
    const msg = {
      type:'cursor', epoch:this.epoch, id, time:performance.now(),
      x:p.x, y:p.y, color:p.color, name:p.name, hat:p.hat, seq:p.seq,
      ready:p.ready, dead:p.dead, finished:p.finished, carry:p.carry || null, pushes, events, ack, item,
    }
    if (this.isHost) this.net.broadcast(msg)
    else this.net.send(this.host, msg)
  }
  receiveCursor(id, msg) {
    if (msg.epoch !== this.epoch) return
    const p = find(this.game.players, id)
    if (!p) return
    const now = performance.now()
    const own = this.locals.includes(id)
    if (msg.item) {
      const it = find(this.game.items, msg.item.id)
      const action = this.itemActions.get(msg.item.id)
      const confirmed = action?.confirmed || it
      const grab = msg.events.some(e => e.type === 'grab')
      if (it && (!own || action) && (grab || confirmed.owner === id)) {
        for (const key of ['owner','offsetX','offsetY','x','y']) confirmed[key] = msg.item[key]
        if (grab) {
          this.game.items.splice(this.game.items.indexOf(it),1)
          this.game.items.push(it)
        }
      }
      // Reconcile at the last local action, including a drop sent before its
      // grab returned. Keep newer mouse positions when the grab succeeded.
      if (it && own && action && action.seq === msg.seq) {
        if (confirmed.owner !== id) Object.assign(it, confirmed)
        this.itemActions.delete(it.id)
      }
    }
    if (own) return
    for (const key of ['x','y','color','name','hat','seq','ready','dead','finished','carry']) p[key] = msg[key]
    if (msg.events.some(event=>event.type==='escape')) freeCursor(this.game,id)
    if (p.carry && this.game.players.some(q=>q.id===p.carry && q.carry===id)) {
      freeCursor(this.game,id)
      p.carry=null
    }
    // Predict contact during transit. An old pose cannot undo a push until
    // the other owner has applied it and sent their new position.
    let pending = this.pending.get(id)
    if (pending) {
      // Sequence numbers belong to individual cursors. The source may
      // already have been removed when the pushed owner replies.
      if (msg.ack) pending = pending.filter(push => push.source !== msg.ack.id || push.seq > msg.ack.seq)
      for (const push of pending) moveAgainstWalls(this.game, p, push.dx, push.dy)
      if (pending.length) this.pending.set(id, pending)
      else this.pending.delete(id)
    }
    for (const local of this.locals) {
      const hit = find(msg.pushes, local)
      if (!hit) continue
      const player = find(this.game.players, local)
      const steps = Math.max(1, Math.min(256, Math.ceil(Math.hypot(hit.dx,hit.dy)/8)))
      for (let n=0; n<steps; n++) {
        moveAgainstWalls(this.game, player, hit.dx/steps, hit.dy/steps)
        this.progress(player)
      }
      this.contacts.set(id, now + 110)
      syncItems(this.game)
      this.send(local, [], [], {id, seq:hit.seq})
    }
    let track = this.timelines.get(id)
    if (!track) this.timelines.set(id, track = new Timeline())
    track.push({players:[{...p}], items:this.game.items.filter(it => it.owner === id).map(it => ({...it}))}, msg.time, now)
    this.hooks.change(msg.events)
    this.checkRound()
  }
  view(now) {
    const view = { ...this.game, players:[...this.game.players], items:[...this.game.items] }
    for (const [id, track] of this.timelines) {
      const idx = view.players.findIndex(p => p.id === id)
      if (idx < 0) continue
      const sample = track.sample(now, view, this.active, this.contacts)
      view.players[idx] = sample.players[idx]
      view.items = sample.items
    }
    return view
  }
  close() {
    clearTimeout(this.timer)
    clearTimeout(this.reconnectTimer)
    this.net.close()
  }
}
