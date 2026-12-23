// A motion sample always starts at the player's last resolved position. If the
// physical mouse ran ahead during a push or a wall collision, absorb the excess
// on the way back instead of forcing the player to retrace it before moving.
export function axisDelta(physical, previous, resolved) {
  const travel = physical - previous
  if (!travel) return 0
  const offset = previous - resolved
  if (Math.abs(offset) < 0.001) return travel
  if (Math.sign(travel) !== Math.sign(offset)) {
    if (Math.abs(offset) >= Math.abs(travel)) return travel
    return travel + Math.sign(offset) * Math.min(Math.abs(travel)*.25,Math.abs(offset))
  }
  return travel + Math.sign(travel)*Math.min(Math.abs(offset), Math.abs(travel)*.35)
}
