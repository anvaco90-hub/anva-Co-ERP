/** Snow (or petals) lying on the ground: one height per column. Moving it around never creates or loses any. */
const MAX_STEP = 1.6 // a steeper step between two columns slides down

/** Rolling drifts to start with, about `level` high. */
export function createPile(columns, level) {
  return Array.from({ length: columns }, (_, i) => level * (1 + 0.55 * Math.sin(i * 0.085 + 1) + 0.3 * Math.sin(i * 0.21)))
}

export function pileMass(pile) {
  return pile.reduce((sum, h) => sum + h, 0)
}

/** One step of sliding: call it every frame until the slopes are gentle. */
export function settlePile(pile) {
  for (let i = 0; i < pile.length - 1; i += 1) {
    const step = pile[i] - pile[i + 1]
    const extra = Math.abs(step) - MAX_STEP
    if (extra <= 0) continue
    const move = Math.sign(step) * extra * 0.25
    pile[i] -= move
    pile[i + 1] += move
  }
}

/** Scoop a round hole at (x, y), y measured up from the ground, all in columns. Returns what was taken out. */
export function digPile(pile, x, y, radius) {
  let taken = 0
  const from = Math.max(0, Math.ceil(x - radius))
  const to = Math.min(pile.length - 1, Math.floor(x + radius))
  for (let i = from; i <= to; i += 1) {
    const floor = Math.max(0, y - Math.sqrt(radius * radius - (i - x) ** 2))
    if (pile[i] <= floor) continue
    taken += pile[i] - floor
    pile[i] = floor
  }
  return taken
}
