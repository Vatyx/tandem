import { WIDTH, HEIGHT, RADIUS, clearOfWalls, cursorContact } from './physics.mjs'

const rect = (x, y, w, h) => ({ x, y, w, h })
const formation = [
  [180, 350], [70, 230], [70, 470], [180, 180],
  [180, 520], [70, 350], [180, 265], [180, 435],
]

function touches(area, x, y, radius) {
  const dx = Math.max(area.x - x, 0, x - area.x - area.w)
  const dy = Math.max(area.y - y, 0, y - area.y - area.h)
  return dx * dx + dy * dy <= radius * radius
}

export function inGoal(level, p) {
  return !!level.goal && touches(level.goal, p.x, p.y, 0)
}

export function danger(level, p) {
  return !!level.hazards?.some(area => touches(area, p.x, p.y, RADIUS))
}

// Saved levels don't need spawn coordinates. Use the familiar starting
// formation where possible, then search from left to right around new geometry.
export function safeLevel(level) {
  const excluded = [...(level.hazards || [])]
  if (level.goal) excluded.push(level.goal)
  const spawns = []
  function place(x, y, spacing, margin) {
    const radius = RADIUS + margin
    if (!clearOfWalls(level, x, y, radius)) return
    if (excluded.some(area => touches(area, x, y, radius))) return
    if (level.items?.some(it => (x - it.x) ** 2 + (y - it.y) ** 2 <= (radius + it.radius) ** 2)) return
    if (spawns.some(([a, b]) => (x - a) ** 2 + (y - b) ** 2 < spacing ** 2 ||
      cursorContact(x - a, y - b))) return
    spawns.push([x, y])
  }
  for (const [x, y] of formation) place(x, y, 80, 12)
  // Spread players out in open areas. Retry at cursor spacing for tight maps.
  for (const [spacing, margin, stride] of [[80, 12, 20], [2 * RADIUS, 0, 5]]) {
    if (spawns.length === 8) break
    if (!margin) spawns.length = 0
    for (let x = RADIUS + 2 * margin; x <= WIDTH - RADIUS && spawns.length < 8; x += stride) {
      for (let y = 75 + RADIUS + 3 * margin; y <= HEIGHT - 40 - RADIUS - margin && spawns.length < 8; y += stride) {
        place(x, y, spacing, margin)
      }
    }
  }
  if (spawns.length < 8) throw new Error('Leave room for eight cursors outside the walls, red zones and exit.')
  return { ...level, spawns }
}

// The upper and lower rails on the later courses meet the left edge, so
// players can never skip a gate by following the outside of the playfield.
function course(name, walls, hazards) {
  return safeLevel({ name, items: [], walls, hazards, goal: rect(950, 240, 216, 220) })
}

export const CAMPAIGN = [
  course('Pick a Side', [
    rect(404, 86, 392, 34), rect(404, 580, 392, 34),
    rect(308, 292, 44, 116), rect(848, 292, 44, 116),
  ], [
    rect(486, 264, 228, 172),
  ]),
  course('Switchback', [
    rect(0, 84, 920, 32), rect(0, 584, 920, 32),
  ], [
    rect(294, 116, 86, 278), rect(544, 306, 86, 278), rect(794, 116, 86, 278),
  ]),
  course('Needlework', [
    rect(0, 84, 928, 32), rect(0, 584, 928, 32),
    rect(270, 116, 58, 239), rect(470, 295, 58, 289),
    rect(670, 116, 58, 289), rect(870, 345, 58, 239),
  ], [
    rect(270, 465, 58, 119), rect(470, 116, 58, 69),
    rect(670, 515, 58, 69), rect(870, 116, 58, 119),
  ]),
]
