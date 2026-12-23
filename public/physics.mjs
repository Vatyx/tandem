export const WIDTH = 1200
export const HEIGHT = 660
export const CURSOR_SCALE = 0.85
export const RADIUS = 20 * CURSOR_SCALE
export const CURSOR_HEIGHT = 50 * CURSOR_SCALE
export const CURSOR_CORNER = 3 * CURSOR_SCALE

const DIAMETER = 2 * RADIUS
// Two rounded rectangles touch at the sum of their individual corner radii.
const CORNER = 2 * CURSOR_CORNER
const TOLERANCE = 1e-6
const clamp = (v, low, high) => Math.max(low, Math.min(high, v))
const boundX = x => clamp(x, RADIUS, WIDTH - RADIUS)
const boundY = y => clamp(y, RADIUS, HEIGHT - RADIUS)

export function createWorld() {
  return { players: [], bumps: [], walls: [] }
}

export function clearOfWalls(world, x, y, radius = RADIUS) {
  if (!(x >= radius && x <= WIDTH - radius && y >= radius && y <= HEIGHT - radius)) return false
  for (const wall of world.walls || []) {
    const dx = x - clamp(x, wall.x, wall.x + wall.w)
    const dy = y - clamp(y, wall.y, wall.y + wall.h)
    if (dx * dx + dy * dy < radius * radius - TOLERANCE) return false
  }
  return true
}

// Sweep the center against the four offset faces and round corners of each
// wall. At the first hit, spend the remaining motion along the tangent.
function slide(walls, p, dx, dy, r) {
  for (let pass = 0; pass < 6; pass++) {
    const { x, y } = p
    const length = Math.hypot(dx, dy)
    if (length < 1e-9) break
    const ux = dx / length, uy = dy / length
    let travel = length, nx = 0, ny = 0
    function hit(distance, normalX, normalY) {
      if (distance < -TOLERANCE || distance >= travel) return
      travel = Math.max(0, distance)
      nx = normalX
      ny = normalY
    }
    function corner(cx, cy) {
      const along = (cx - x) * ux + (cy - y) * uy
      if (along <= 0) return
      const across = (cx - x) * uy - (cy - y) * ux
      const chord = r * r - across * across
      if (chord < 1e-9) return
      const distance = along - Math.sqrt(chord)
      hit(distance, (x + ux * distance - cx) / r, (y + uy * distance - cy) / r)
    }
    if (ux) hit(((ux < 0 ? r : WIDTH - r) - x) / ux, -Math.sign(ux), 0)
    if (uy) hit(((uy < 0 ? r : HEIGHT - r) - y) / uy, 0, -Math.sign(uy))
    for (const w of walls) {
      const right = w.x + w.w, bottom = w.y + w.h
      if (Math.max(x, x + dx) + r < w.x || Math.min(x, x + dx) - r > right ||
          Math.max(y, y + dy) + r < w.y || Math.min(y, y + dy) - r > bottom) continue
      if (ux) {
        const t = ((ux > 0 ? w.x - r : right + r) - x) / ux
        const atY = y + t * uy
        if (atY >= w.y && atY <= bottom) hit(t, -Math.sign(ux), 0)
      }
      if (uy) {
        const t = ((uy > 0 ? w.y - r : bottom + r) - y) / uy
        const atX = x + t * ux
        if (atX >= w.x && atX <= right) hit(t, 0, -Math.sign(uy))
      }
      corner(w.x, w.y)
      corner(right, w.y)
      corner(w.x, bottom)
      corner(right, bottom)
    }
    p.x = clamp(x + ux * travel, r, WIDTH - r)
    p.y = clamp(y + uy * travel, r, HEIGHT - r)
    if (travel === length) break
    const normal = ux * nx + uy * ny
    dx = (ux - normal * nx) * (length - travel)
    dy = (uy - normal * ny) * (length - travel)
  }
}

// Used by both received pushes and dragged items. This moves only p, leaving
// other players and any queued local input untouched.
export function moveAgainstWalls(world, p, dx, dy, radius = RADIUS) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !(radius > 0)) return p
  if (!world.walls?.length) {
    p.x = clamp(p.x + dx, radius, WIDTH - radius)
    p.y = clamp(p.y + dy, radius, HEIGHT - radius)
    return p
  }
  // Reapply the intended direction as a long drag rounds a corner.
  const slices = Math.min(512, Math.ceil(Math.hypot(dx, dy) / (radius / 2)))
  for (let i = 0; i < slices; i++) {
    const { x, y } = p
    slide(world.walls, p, dx / slices, dy / slices, radius)
    if (p.x === x && p.y === y) break
  }
  return p
}

export function addPlayer(world, id, x = WIDTH / 2, y = HEIGHT / 2) {
  const existing = world.players.find(p => p.id === id)
  if (existing) return existing

  x = boundX(Number.isFinite(x) ? x : WIDTH / 2)
  y = boundY(Number.isFinite(y) ? y : HEIGHT / 2)
  const free = (a, b) => clearOfWalls(world, a, b) && world.players.every(p =>
    !cursorContact(a - p.x, b - p.y))
  const player = { id, x, y, dx: 0, dy: 0 }

  // Joining or reconnecting shouldn't displace anyone already in the room.
  if (!free(x, y)) {
    const xs = new Set([x, RADIUS, WIDTH - RADIUS])
    const ys = new Set([y, RADIUS, HEIGHT - RADIUS])
    // Include exact face offsets so even a one-cursor-wide passage works.
    for (const w of world.walls || []) {
      xs.add(w.x - RADIUS).add(w.x + w.w + RADIUS)
      ys.add(w.y - RADIUS).add(w.y + w.h + RADIUS)
    }
    for (const p of world.players) {
      xs.add(p.x - DIAMETER).add(p.x + DIAMETER)
      ys.add(p.y - CURSOR_HEIGHT).add(p.y + CURSOR_HEIGHT)
    }
    let best = Infinity
    for (const a of xs) {
      for (const b of ys) {
        const distance = (x - a) ** 2 + (y - b) ** 2
        if (distance < best && free(a, b)) {
          best = distance
          player.x = a
          player.y = b
        }
      }
    }
    if (best === Infinity) return null
  }
  world.players.push(player)
  return player
}

export function removePlayer(world, id) {
  const i = world.players.findIndex(p => p.id === id)
  if (i !== -1) world.players.splice(i, 1)
}

// A delta represents distance already travelled by the mouse, independent of dt.
// Bound the work a single peer can request during a tick.
export function movePlayer(world, id, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
  const p = world.players.find(p => p.id === id)
  if (!p) return
  p.dx = clamp(p.dx + dx, -2 * WIDTH, 2 * WIDTH)
  p.dy = clamp(p.dy + dy, -2 * HEIGHT, 2 * HEIGHT)
}

// A cursor against a wall can still slide along it. Only disable a component
// if the contact would move that component farther out of bounds.
function movable(position, direction, limit) {
  return direction < 0 ? position > RADIUS : position < limit - RADIUS
}

// The arrow is taller than it is wide. Rounded rectangular contacts give the
// stem a supporting edge. A round collider rolls off even at a 2px offset.
// The cursor's wall probe stays circular so it still glides around corners.
export function cursorContact(dx, dy) {
  const x = Math.abs(dx), y = Math.abs(dy)
  const px = DIAMETER - x, py = CURSOR_HEIGHT - y
  if (px <= TOLERANCE || py <= TOLERANCE) return
  const sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1
  if (px < CORNER && py < CORNER) {
    const rx = CORNER - px, ry = CORNER - py
    const d = Math.hypot(rx, ry)
    if (d >= CORNER - TOLERANCE) return
    return { nx: sx * rx/d, ny: sy * ry/d, depth: CORNER - d }
  }
  return px < py ? { nx:sx, ny:0, depth:px } : { nx:0, ny:sy, depth:py }
}

function solveContacts(world, motion, speeds) {
  const { players } = world
  const n = players.length
  // Revisiting contacts propagates pushes through a row of cursors, including
  // pressure back from a pinned end. Most steps finish in one or two passes.
  const passes = Math.min(640, 12 * n * n)
  for (let pass = 0; pass < passes; pass++) {
    let changed = false
    for (let i = 0; i < n; i++) {
      const a = players[i], u = motion[i]
      for (let j = i + 1; j < n; j++) {
        const b = players[j], v = motion[j]
        const dx = b.x - a.x, dy = b.y - a.y
        const hit = cursorContact(dx, dy)
        if (!hit) continue
        let { nx, ny, depth } = hit
        // Don't transfer force through a thin wall separating two cursors.
        if (Math.abs(dy) >= DIAMETER && world.walls?.some(w =>
          w.y >= Math.min(a.y,b.y) && w.y+w.h <= Math.max(a.y,b.y) &&
          Math.min(a.x,b.x) >= w.x && Math.max(a.x,b.x) <= w.x+w.w)) continue
        // At a boundary a glancing strike should still let the players slide
        // past one another, even when the first contact was on a flat face.
        const pinned = (nx && (!movable(a.x,-nx,WIDTH) || !movable(b.x,nx,WIDTH))) ||
                       (ny && (!movable(a.y,-ny,HEIGHT) || !movable(b.y,ny,HEIGHT)))
        if (pinned && Math.abs(dx) > CORNER && Math.abs(dy) > CORNER) {
          const length = Math.hypot(dx,dy)
          nx = dx/length
          ny = dy/length
        }

        // Keep the fastest approach per pair, including indirect pushes.
        const approach = ((a.x - u.x) - (b.x - v.x)) * nx
                       + ((a.y - u.y) - (b.y - v.y)) * ny
        const pair = i * n + j
        if (approach > speeds[pair]) speeds[pair] = approach

        // Preserve the input position when the resting cursor can take
        // the entire push. Each link in a free chain gets one turn as a
        // receiver per slice. Pressure coming back from a blocked end or
        // an opposing input still goes through the weighted solver below.
        if (!pinned && u.moving !== v.moving && approach > 0) {
          const target = u.moving ? b : a
          const distance = u.moving ? depth : -depth
          const x = target.x, y = target.y
          moveAgainstWalls(world, target, nx * distance, ny * distance)
          if (!cursorContact(b.x - a.x, b.y - a.y)) {
            u.moving = v.moving = true
            changed = true
            continue
          }
          target.x = x
          target.y = y
        }

        const ax = movable(a.x, -nx, WIDTH) ? u.weight : 0
        const ay = movable(a.y, -ny, HEIGHT) ? u.weight : 0
        const bx = movable(b.x, nx, WIDTH) ? v.weight : 0
        const by = movable(b.y, ny, HEIGHT) ? v.weight : 0
        const correction = depth / ((ax + bx) * nx * nx + (ay + by) * ny * ny)
        moveAgainstWalls(world, a, -ax * nx * correction, -ay * ny * correction)
        moveAgainstWalls(world, b, bx * nx * correction, by * ny * correction)
        changed = true
      }
    }
    if (!changed) break
  }
}

export function step(world, dt = 1 / 60, onMove) {
  const { players, bumps } = world
  bumps.length = 0
  if (!(dt > 0) || !Number.isFinite(dt)) return

  // Short simultaneous moves prevent a fast flick from skipping another cursor.
  let longest = 0
  for (const p of players) longest = Math.max(longest, Math.hypot(p.dx, p.dy))
  if (!longest) return
  const slices = Math.ceil(longest / (RADIUS / 3))
  const motion = players.map(p => {
    // The weight is only needed for contested or obstructed contacts.
    const weight = p.dx || p.dy ? 0.5 : 1
    const m = { x: p.x, y: p.y, dx: p.dx / slices, dy: p.dy / slices, weight }
    p.dx = p.dy = 0
    return m
  })
  const n = players.length
  const speeds = new Float64Array(n * n)
  for (let s = 0; s < slices; s++) {
    for (let i = 0; i < n; i++) {
      const p = players[i], m = motion[i]
      m.x = p.x
      m.y = p.y
      m.moving = !!(m.dx || m.dy)
      moveAgainstWalls(world, p, m.dx, m.dy)
    }
    solveContacts(world, motion, speeds)
    onMove?.(world)
    if (players.every((p, i) => Math.abs(p.x - motion[i].x) < TOLERANCE &&
                                 Math.abs(p.y - motion[i].y) < TOLERANCE)) break
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const speed = speeds[i * n + j] * slices / dt
      if (speed > 0) bumps.push({ a: players[i].id, b: players[j].id, speed })
    }
  }
}
