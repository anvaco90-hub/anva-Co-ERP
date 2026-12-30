import { useEffect, useRef } from 'react'
import { createPile, digPile, pileMass, settlePile } from '../../lib/snowPile'

const CELL = 10 // px between the dots of the pile
const RADIUS = 4.5 // pointer size, in cells
const START_LEVEL = 5
const MAX_LEVEL = 9 // above this average the pile melts as fast as it grows
const MAX_LOOSE = 400

/**
 * Snow or petals that fall, pile up at the bottom, and scatter when the pointer sweeps through them.
 * The canvas never takes clicks, so the things behind the pile still work.
 */
export default function SnowPile({ colors, count, petals = false }) {
  const ref = useRef(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas.getContext('2d')
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let width = 0
    let height = 0
    let pile = []
    let falling = []
    let loose = []
    let pointer = null
    let frame = 0
    let last = performance.now()

    const newFlake = (y) => ({
      x: Math.random() * width,
      y,
      vx: 0,
      vy: 35 + Math.random() * 45,
      size: petals ? 4 + Math.random() * 2.5 : 1.4 + Math.random() * 2,
      spin: Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
    })
    const columnAt = (x) => Math.min(pile.length - 1, Math.max(0, Math.floor(x / CELL)))
    const surfaceAt = (x) => height - pile[columnAt(x)] * CELL

    function resize() {
      const ratio = window.devicePixelRatio || 1
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = width * ratio
      canvas.height = height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      pile = createPile(Math.max(1, Math.ceil(width / CELL)), Math.min(START_LEVEL, height / CELL / 8))
      loose = []
      falling = still ? [] : Array.from({ length: Math.round((count * width) / 1100) }, () => newFlake(Math.random() * height))
      draw()
    }

    /** Take a scoop out of the pile and throw it along (vx, vy). */
    function scatter(x, y, vx, vy) {
      const taken = digPile(pile, x / CELL - 0.5, (height - y) / CELL, RADIUS)
      if (taken <= 0) return
      const n = Math.min(16, Math.ceil(taken), MAX_LOOSE - loose.length)
      if (n <= 0) {
        pile[columnAt(x)] += taken
        return
      }
      for (let i = 0; i < n; i += 1) {
        loose.push({
          ...newFlake(y - Math.random() * 20),
          x: x + (Math.random() - 0.5) * RADIUS * CELL * 1.6,
          vx: vx * (0.3 + Math.random() * 0.4) + (Math.random() - 0.5) * 160,
          vy: vy * 0.3 - 90 - Math.random() * 190,
          mass: taken / n,
        })
      }
    }

    function step(dt, time) {
      falling.forEach((f, i) => {
        if (pointer) {
          const dx = f.x - pointer.x
          const dy = f.y - pointer.y
          const distance = Math.hypot(dx, dy)
          if (distance < 80) f.vx += (dx / (distance || 1)) * 420 * dt + pointer.vx * 0.6 * dt
        }
        f.vx *= 1 - 1.5 * dt
        f.x = (f.x + (f.vx + Math.sin(time / 900 + f.spin) * 16) * dt + width) % width
        f.y += f.vy * dt
        if (f.y >= surfaceAt(f.x)) {
          pile[columnAt(f.x)] += 0.5
          falling[i] = newFlake(-10)
        }
      })
      loose = loose.filter((p) => {
        p.vy += 620 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if (p.x < 0 || p.x > width) {
          p.x = Math.min(width, Math.max(0, p.x))
          p.vx *= -0.5
        }
        if (p.vy < 0 || p.y < surfaceAt(p.x)) return true
        pile[columnAt(p.x)] += p.mass
        return false
      })
      settlePile(pile)
      settlePile(pile)
      if (pileMass(pile) > MAX_LEVEL * pile.length) pile = pile.map((h) => h * 0.998)
    }

    function drawGrain(f) {
      ctx.fillStyle = f.color
      ctx.beginPath()
      if (petals) ctx.ellipse(f.x, f.y, f.size, f.size * 0.6, f.spin + f.y / 60, 0, Math.PI * 2)
      else ctx.arc(f.x, f.y, f.size, 0, Math.PI * 2)
      ctx.fill()
    }

    function draw() {
      ctx.clearRect(0, 0, width, height)
      // soft body, so the dots read as one drift over the busy picture
      ctx.fillStyle = colors[0]
      ctx.globalAlpha = 0.32
      ctx.beginPath()
      ctx.moveTo(0, height)
      pile.forEach((h, c) => ctx.lineTo((c + 0.5) * CELL, height - h * CELL))
      ctx.lineTo(width, height - pile[pile.length - 1] * CELL)
      ctx.lineTo(width, height)
      ctx.fill()
      // dots: big on the surface, smaller below
      ctx.globalAlpha = 0.95
      colors.forEach((color, k) => {
        ctx.fillStyle = color
        ctx.beginPath()
        pile.forEach((h, c) => {
          const rows = Math.floor(h)
          for (let row = 0; row < rows; row += 1) {
            if ((c * 7 + row * 3) % colors.length !== k) continue
            const x = (c + 0.5) * CELL
            const y = height - (row + 0.5) * CELL
            const r = Math.max(1.5, 3.4 - (rows - 1 - row) * 0.35)
            ctx.moveTo(x + r, y)
            ctx.arc(x, y, r, 0, Math.PI * 2)
          }
        })
        ctx.fill()
      })
      falling.forEach(drawGrain)
      loose.forEach(drawGrain)
      ctx.globalAlpha = 1
    }

    function loop(time) {
      const dt = Math.min(0.05, (time - last) / 1000) // a hidden tab must not come back as one huge step
      last = time
      step(dt, time)
      if (pointer) {
        pointer.vx *= 0.85
        pointer.vy *= 0.85
      }
      draw()
      frame = requestAnimationFrame(loop)
    }

    const toCanvas = (e) => {
      const box = canvas.getBoundingClientRect()
      return { x: e.clientX - box.left, y: e.clientY - box.top }
    }
    const inside = ({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height
    function onMove(e) {
      const at = toCanvas(e)
      if (!inside(at)) {
        pointer = null
        return
      }
      const now = performance.now()
      const from = pointer ?? { ...at, time: now - 16 }
      const seconds = Math.max(0.008, (now - from.time) / 1000)
      const limit = (v) => Math.max(-900, Math.min(900, v))
      pointer = { ...at, time: now, vx: limit((at.x - from.x) / seconds), vy: limit((at.y - from.y) / seconds) }
      // a fast sweep skips pixels: dig along the whole way
      const steps = Math.ceil(Math.hypot(at.x - from.x, at.y - from.y) / (CELL * 2)) || 1
      for (let i = 1; i <= steps; i += 1) {
        scatter(from.x + ((at.x - from.x) * i) / steps, from.y + ((at.y - from.y) * i) / steps, pointer.vx, pointer.vy)
      }
    }
    function onDown(e) {
      const at = toCanvas(e)
      // only on the scene itself, not on the season buttons over it
      if (inside(at) && !e.target.closest('button')) scatter(at.x, at.y + CELL * 2, 0, -700)
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    if (!still) {
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerdown', onDown)
      frame = requestAnimationFrame(loop)
    }
    return () => {
      observer.disconnect()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      cancelAnimationFrame(frame)
    }
  }, [colors, count, petals])

  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />
}
