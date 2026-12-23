import { COLORS } from './game.mjs'

let audio, master, sound = true
const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
const last = new Map()

// Called from a user gesture. The game stays playable if audio is unavailable.
export function unlock() {
  if (!sound || audio?.state === 'running') return
  try {
    if (!audio || audio.state === 'closed') {
      const Context = window.AudioContext || window.webkitAudioContext
      if (!Context) return
      audio = new Context()
      master = audio.createGain()
      master.connect(audio.destination)
    }
    if (audio.state !== 'running') audio.resume().catch(() => {})
  } catch { audio = null }
}

export function setSound(enabled) {
  sound = enabled
  if (audio) master.gain.setTargetAtTime(sound ? 1 : 0, audio.currentTime, .004)
}

function tone(from, to, duration, volume, delay = 0) {
  const start = audio.currentTime + delay
  const voice = audio.createOscillator()
  const envelope = audio.createGain()
  voice.frequency.setValueAtTime(from, start)
  voice.frequency.exponentialRampToValueAtTime(to, start + duration * .6)
  envelope.gain.setValueAtTime(0, start)
  envelope.gain.linearRampToValueAtTime(volume, start + .004)
  envelope.gain.exponentialRampToValueAtTime(.0001, start + duration)
  voice.connect(envelope).connect(master)
  voice.start(start)
  voice.stop(start + duration)
}

function recent(key, interval) {
  const now = performance.now()
  if (now - (last.get(key) ?? -Infinity) < interval) return true
  last.set(key, now)
  return false
}

function chime(type) {
  if (!sound || audio?.state !== 'running' || recent(type, 70)) return
  switch (type) {
    case 'ping':
      tone(735, 880, .26, .072)
      tone(1300, 1320, .14, .019)
      break
    case 'grab': tone(290, 590, .132, .091); break
    case 'drop': tone(350, 168, .17, .11); break
    case 'join':
    case 'reset':
      tone(515, 523, .26, .07)
      tone(775, 784, .32, .058, .082)
      break
    case 'leave': tone(440, 330, .21, .062); break
  }
}

function svg(parent, name, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  parent.append(node)
  return node
}

function pingMark(x, y, ping) {
  const layer = document.getElementById('effects')
  const anchor = svg(layer, 'g', { transform: `translate(${x} ${y})` })
  const art = svg(anchor, 'g')
  svg(art, 'circle', { r: 41, fill: ping, 'fill-opacity': .11, stroke: ping, 'stroke-width': 4.5 })
  svg(art, 'circle', { r: 5, fill: ping })
  // With reduced motion, show the same signal at its final size, then fade.
  const frames = reduced?.matches ? [{ opacity: 1 }, { opacity: 0 }] : [
    { transform: 'scale(.22)', opacity: 1 },
    { transform: 'scale(.82)', opacity: 1, offset: .36 },
    { transform: 'scale(1.33)', opacity: 0 },
  ]
  art.animate(frames, { duration: 480, easing: 'ease-out' }).onfinish = () => anchor.remove()
}

export function play(event, game) {
  if (document.hidden || !event) return
  const { type, x, y } = event
  if (type === 'ping') {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const player = game.players.find(p => p.id === event.id)
    if (!player || recent('ping' + player.slot, 90)) return
    pingMark(x, y, COLORS[player.color])
  } else if (!['join', 'leave', 'grab', 'drop', 'reset'].includes(type)) return
  chime(type)
}
