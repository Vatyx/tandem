const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const frame = 1000 / 60

// Use each owner’s timestamps instead of arrival times for motion. The lowest recent
// arrival offset approximates the clock difference plus the best network path.
// Delay by one normal sample interval plus the measured tail of arrival jitter.
export class Timeline {
  frames = []
  offsets = []
  period = frame
  delay = frame
  cursor = -Infinity
  offset = 0

  push(state, time, arrival, reset = false) {
    if (reset) this.frames.length = 0
    const last = this.frames.at(-1)
    if (last && time < last.time) return
    const gap = last ? time - last.time : 0
    if (gap >= 8 && gap <= 45) this.period += .12 * (gap - this.period)
    this.offsets.push(arrival - time)
    if (this.offsets.length > 60) this.offsets.shift()
    const sorted = this.offsets.slice().sort((a,b) => a-b)
    this.offset = sorted[0]
    const jitter = sorted[Math.ceil(sorted.length * .95) - 1] - this.offset
    const target = clamp(this.period + jitter, frame, 75)
    this.delay += (target - this.delay) * (target > this.delay ? .45 : .06)
    this.frames.push({state, time})
    if (this.frames.length > 64) this.frames.shift()
  }

  sample(now, live, localId, contacts) {
    if (this.frames.length < 2) return live
    this.cursor = Math.max(this.cursor, now - this.offset - this.delay)
    while (this.frames.length > 1 && this.frames[1].time <= this.cursor) this.frames.shift()
    const [a,b] = this.frames
    if (!b) return live // no extrapolation after the last confirmed point
    const duration = clamp(b.time - a.time, 1, 45)
    const fraction = clamp(1 - (b.time - this.cursor) / duration, 0, 1)
    const immediate = id => id === localId || (contacts.get(id) || 0) > now
    const blend = (kind, item) => {
      const from = a.state[kind].find(p => p.id === item.id)
      const to = b.state[kind].find(p => p.id === item.id)
      if (!from || !to) return item
      return { ...item, x: from.x + (to.x - from.x) * fraction,
                       y: from.y + (to.y - from.y) * fraction }
    }
    return {
      ...live,
      players: live.players.map(p => p.bot || immediate(p.id) ? p : blend('players', p)),
      items: live.items.map(t => !t.owner || immediate(t.owner) ? t : blend('items', t)),
    }
  }
}

