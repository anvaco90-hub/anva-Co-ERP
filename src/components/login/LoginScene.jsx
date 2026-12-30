import { useEffect, useRef, useState } from 'react'
import { getDayPart, getSkyProgress, hourFromDrag } from '../../lib/loginScene'
import SnowPile from './SnowPile'
import './LoginScene.css'

const SKY = {
  morning: ['#7FD0D2', '#FBE6C6'],
  day: ['#6CCBCB', '#B4E9E3'],
  evening: ['#4F7FA3', '#F9BE93'],
  night: ['#0D2A45', '#1E5A6E'],
}
// rim = lit edge of a hill, hill, deep = near hill, tree = crown, shade = its dark side
const LAND = {
  xmas: { rim: '#FFFFFF', hill: '#D9EFF2', deep: '#BADDE3', tree: '#2F8F7B', shade: '#1F7266' },
  cool: { rim: '#B2E56C', hill: '#82C158', deep: '#66A94C', tree: '#F4A9C4', shade: '#DE84A8' },
  summer: { rim: '#E9E27A', hill: '#BFC75B', deep: '#A0AC4C', tree: '#FBCB45', shade: '#E5A92B' },
  songkran: { rim: '#E9E27A', hill: '#BFC75B', deep: '#A0AC4C', tree: '#FBCB45', shade: '#E5A92B' },
  rainy: { rim: '#97E07A', hill: '#5DB462', deep: '#459A56', tree: '#3E9450', shade: '#2C7A44' },
}
// what falls and piles up at the bottom; the rainy season has rain instead
const PILE = {
  xmas: { colors: ['#FFFFFF'], count: 130 },
  cool: { colors: ['#F7B6CE', '#F294B8', '#FFD9E6'], count: 34, petals: true },
  summer: { colors: ['#FBCB45', '#F5B02E', '#FFE48F'], count: 34, petals: true },
}
PILE.songkran = PILE.summer
const BULBS = ['#F87171', '#FBCB45', '#4ADE80', '#60C8F5']
const STARS = Array.from({ length: 40 }, (_, i) => [(i * 331) % 1200, (i * 97) % 300, 1 + (i % 3) * 0.6])
const PANELS = Array.from({ length: 12 }, (_, i) => [128 + (i % 4) * 68 - Math.floor(i / 4) * 16, 574 + Math.floor(i / 4) * 31])
const FLOORS = 5
const FLOOR_H = 30
const MOUNTAINS = 'M-60 560C20 520 60 400 140 400C190 400 210 455 260 450C330 440 370 290 450 290C520 290 560 420 620 415C690 410 720 170 800 170C880 170 910 400 975 400C1015 400 1040 310 1090 310C1150 310 1190 430 1260 460V680H-60Z'
const BACK_HILL = 'M-60 620C40 545 150 545 240 560C330 575 350 505 430 505C510 505 540 575 620 566C700 556 740 520 820 530C910 541 950 590 1030 580C1110 570 1180 560 1260 590V700H-60Z'
const CLOUD = 'M0 0C8-22 22-46 40-44C56-42 62-26 74-30C92-36 100-84 124-84C146-84 150-44 170-42C186-40 196-52 212-48C236-42 244-14 290-12C300-11 306-6 310 0Z'

const HOUSE_WINDOWS = 'M11 0V-18H21V0ZM40-24H50V-10H40ZM60-24H70V-10H60Z'
const FLOOR_WINDOWS = 'M10 11H22V23H10ZM31 11H43V23H31ZM52 11H64V23H52ZM84 11H92V23H84ZM98 11H106V23H98Z'
const HOUSES = {
  hill: { x: 770, y: 546, scale: 0.86 },
  farm: { x: 440, y: 648, scale: 1.05 },
  shore: { x: 730, y: 652, scale: 1.1 },
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Restart the one-shot CSS animation of the clicked thing. */
function play(e) {
  const el = e.currentTarget
  el.classList.remove('is-played')
  el.getBoundingClientRect() // reflow, so the same class starts the animation again
  el.classList.add('is-played')
}

function Rain() {
  return Array.from({ length: 70 }, (_, i) => (
    <span
      key={i}
      className="ls-rain"
      style={{ left: `${(i * 61.8) % 104}%`, animationDelay: `${-((i * 1.37) % 9)}s`, animationDuration: `${0.6 + (i % 5) * 0.08}s` }}
    />
  ))
}

function Cloud({ x, y, scale, duration, snow }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <g className="ls-cloud" style={{ animationDuration: `${duration}s` }}>
        <g className="ls-hit ls-cloud-hit" onClick={play}>
          {Array.from({ length: 14 }, (_, i) => (
            <g key={i} transform={`translate(${28 + i * 19} 6)`}>
              <rect className="ls-drop" style={{ animationDelay: `${(i % 5) * 0.13}s` }} width={snow ? 8 : 4} height={snow ? 8 : 20} rx="4" fill="#fff" />
            </g>
          ))}
          <path d={CLOUD} fill="url(#ls-cloud)" />
        </g>
      </g>
    </g>
  )
}

function Turbine({ x, y, height, duration }) {
  return (
    <g className="ls-hit" transform={`translate(${x} ${y})`} onClick={play}>
      <rect x="-26" y={-height - 26} width="52" height={height + 26} fill="transparent" />
      <path d={`M-3 0L-1.5 ${-height}H1.5L3 0Z`} fill="#F4FCFD" />
      <g transform={`translate(0 ${-height}) scale(${height / 100})`}>
        <g className="ls-boost">
          <g className="ls-blades" style={{ animationDuration: `${duration}s` }}>
            {[0, 120, 240].map((a) => <path key={a} d="M-2 0Q-6-20 0-46Q4-20 2 0Z" fill="#fff" transform={`rotate(${a})`} />)}
          </g>
        </g>
        <circle r="4" fill="#CFEFF5" />
      </g>
    </g>
  )
}

function Tree({ x, y, scale, land, pine }) {
  return (
    <g className="ls-hit" transform={`translate(${x} ${y}) scale(${scale})`} onClick={play}>
      {[-14, 4, 16].map((bx, i) => (
        <g key={bx} transform={`translate(${bx} -52)`}>
          <path className="ls-bird" style={{ animationDelay: `${i * 0.12}s` }} d="M-9-4Q-4-9 0-2Q4-9 9-4Q4-5 0 2Q-4-5-9-4Z" fill="#17505E" />
        </g>
      ))}
      <g className="ls-tree">
        <rect x="-2" y="-14" width="4" height="16" fill="#7A6455" />
        {pine ? (
          <>
            <path d="M0-74L18-44H11L23-20H-23L-11-44H-18Z" fill={land.tree} />
            <path d="M0-74L18-44H11L23-20H4Z" fill={land.shade} />
            <path d="M0-74L9-59Q4-54 0-59Q-5-53-9-59Z" fill="#fff" />
            {[[-8, -34], [6, -46], [10, -27]].map(([cx, cy], i) => <circle key={cx} className="ls-bulb" style={{ animationDelay: `${i * 0.4}s` }} cx={cx} cy={cy} r="3" fill={BULBS[i]} />)}
          </>
        ) : (
          <>
            <path d="M0-74C16-68 22-38 17-22C13-9-13-9-17-22C-22-38-16-68 0-74Z" fill={land.tree} />
            <path d="M0-74C16-68 22-38 17-22C14-13 4-11-2-13C10-24 10-50 0-74Z" fill={land.shade} />
          </>
        )}
      </g>
      {[-12, 0, 12].map((lx, i) => (
        <g key={lx} transform={`translate(${lx} -36)`}>
          <ellipse className="ls-leaf" style={{ animationDelay: `${i * 0.15}s` }} rx="4" ry="2.6" fill={pine ? '#fff' : land.tree} />
        </g>
      ))}
    </g>
  )
}

function House({ x, y, scale, lit, onClick }) {
  const glass = lit ? '#FFD95A' : '#2F9FB5'
  return (
    <g className="ls-hit" transform={`translate(${x} ${y}) scale(${scale})`} onClick={onClick}>
      <path d="M0 0V-34L16-54L32-34V0Z" fill="#fff" />
      <path d="M32 0V-34H78V0Z" fill="#B9EAF6" />
      <path d="M16-54H62L78-34H32Z" fill="#1F67A8" />
      <path d="M28-54L44-34M40-54L56-34M51-54L67-34M24-44H70" stroke="#7CC5EE" strokeWidth="1.2" />
      <path className="ls-window" d={HOUSE_WINDOWS} fill={glass} />
    </g>
  )
}

/** Each click on the site adds a floor; the top floor gets a solar roof and fireworks, the next click starts over. */
function BuildingSite({ floors, touched, onBuild, busy, windowsLit }) {
  const done = floors === FLOORS
  const top = 628 - floors * FLOOR_H
  return (
    <g
      className="ls-hit"
      onClick={() => onBuild(done ? 1 : floors + 1)}
    >
      <rect x="850" y="380" width="230" height="250" fill="transparent" />
      {Array.from({ length: floors }, (_, i) => (
        <g key={i} transform={`translate(868 ${628 - (i + 1) * FLOOR_H})`}>
          <g className={touched && i === floors - 1 ? 'ls-floor' : undefined}>
            <rect width="74" height={FLOOR_H} fill="#fff" />
            <rect x="74" width="40" height={FLOOR_H} fill="#B9EAF6" />
            <rect width="114" height="4" fill="#8FCBD8" />
            <path className="ls-window" d={FLOOR_WINDOWS} fill={windowsLit ? '#FFD95A' : '#2F9FB5'} />
          </g>
        </g>
      ))}
      {done
        ? <path d={`M876 ${top}l10-14h38l-10 14zM924 ${top}l10-14h38l-10 14z`} fill="#1F67A8" stroke="#7CC5EE" strokeWidth="1.5" />
        : <path key={floors} className={touched ? 'ls-floor' : undefined} d={`M872 ${top}v-12M905 ${top}v-12M938 ${top}v-12M976 ${top}v-12`} stroke="#A99C92" strokeWidth="4" />}
      <path d="M1014 630V398M1030 630V398M1014 630L1030 606L1014 582L1030 558L1014 534L1030 510L1014 486L1030 462L1014 438L1030 414L1014 398" stroke="#F6B93B" strokeWidth="3.5" fill="none" />
      <path d="M858 398H1076M858 410H1076M1022 372L880 398M1022 372L1070 398M1022 372V398M870 410l12-12 12 12 12-12 12 12 12-12 12 12 12-12 12 12 12-12 12 12 12-12" stroke="#F6B93B" strokeWidth="3" fill="none" />
      <rect x="1052" y="398" width="24" height="24" fill="#4B6B78" />
      <rect x="1012" y="410" width="20" height="18" rx="2" fill="#2F9FB5" />
      <g clipPath="url(#ls-below-jib)">
        <g transform="translate(925 0)">
          <g key={floors} className={busy ? 'ls-load is-busy' : touched ? 'ls-load is-drop' : 'ls-load'} style={{ '--drop': `${top}px` }}>
            <path d="M0-400V-28M0-28L-30-10M0-28L30-10" stroke="#4B6B78" strokeWidth="2.5" />
            <rect x="-36" y="-10" width="72" height="10" rx="1.5" fill="#1F67A8" stroke="#D7F3FA" strokeWidth="2" />
          </g>
        </g>
      </g>
      {done && [[860, 330, 0], [960, 270, 0.35], [1060, 340, 0.7]].map(([x, y, delay], b) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          {Array.from({ length: 12 }, (_, i) => (
            <g key={i} transform={`rotate(${i * 30})`}><circle className="ls-spark" style={{ animationDelay: `${0.9 + delay}s` }} r="5" fill={BULBS[(i + b) % 4]} /></g>
          ))}
        </g>
      ))}
    </g>
  )
}

function Balloon({ xmas }) {
  const color = xmas ? '#EF6461' : '#F9C24E'
  return (
    <g transform="translate(270 250)">
      <g className="ls-balloon">
        <g className="ls-hit" onClick={play}>
          <g className="ls-balloon-jump">
            <path d="M-34-18A34 36 0 1 1 34-18C34 6 12 24 10 34H-10C-12 24-34 6-34-18Z" fill="#FFF6DD" />
            <path d="M-34-18A34 36 0 0 1-14-51C-26-20-14 14-7 34H-10C-12 24-34 6-34-18ZM34-18A34 36 0 0 0 14-51C26-20 14 14 7 34H10C12 24 34 6 34-18ZM-6-54H6C12-20 6 14 3 34H-3C-6 14-12-20-6-54Z" fill={color} />
            <path d="M-8 36L-6 48M8 36L6 48" stroke="#17505E" strokeWidth="1.5" />
            <path d="M-9 48H9L7 62H-7Z" fill="#1F7F8E" />
            <path className="ls-flame" d="M0 30Q7 40 0 46Q-7 40 0 30Z" fill="#FF8A3D" />
          </g>
        </g>
      </g>
    </g>
  )
}

function Truck() {
  return (
    <g transform="translate(0 666)">
      <g className="ls-truck">
        <g className="ls-hit" onClick={play}>
          <g className="ls-honk">
            <rect x="44" y="-78" width="54" height="25" rx="12" fill="#fff" />
            <path d="M58-55l-4 12 14-12z" fill="#fff" />
            <text x="71" y="-60" textAnchor="middle" fontSize="15" fontWeight="700" fill="#17505E">ปี๊น!</text>
          </g>
          <g className="ls-hop">
            <rect x="-40" y="-16" width="86" height="8" fill="#17505E" />
            <path d="M22-36H40L48-22V-10H22Z" fill="#F6B93B" />
            <path d="M30-32H38L43-22H30Z" fill="#D7F3FA" />
            <path d="M-38-20L-26-42L10-38L16-18Z" fill="#fff" />
            <path d="M-20-41L-8-19M0-39L8-18" stroke="#F6B93B" strokeWidth="5" />
            {[-26, -8, 34].map((x) => <g key={x}><circle cx={x} cy="-7" r="7.5" fill="#17323C" /><circle cx={x} cy="-7" r="3" fill="#CFEFF5" /></g>)}
          </g>
        </g>
      </g>
    </g>
  )
}

function Boat() {
  return (
    <g transform="translate(0 772)">
      <g className="ls-boat">
        <g className="ls-hit" onClick={play}>
          <g className="ls-boat-spin">
            <path d="M4-86C22-58 30-30 32-10H4Z" fill="#fff" />
            <path d="M-2-74V-10H-34C-24-26-10-48-2-74Z" fill="#D3F0F6" />
            <path d="M-42-6H42L30 8H-30Z" fill="#17606E" />
            <path d="M-42-6H42L39-2H-39Z" fill="#F6B93B" />
          </g>
        </g>
      </g>
    </g>
  )
}

/** Fish and rings where the water was clicked. */
function Splash({ x, y }) {
  return (
    <g transform={`translate(${x} ${y})`} pointerEvents="none">
      {[0, 0.18].map((delay) => <ellipse key={delay} className="ls-ring" style={{ animationDelay: `${delay}s` }} rx="46" ry="11" fill="none" stroke="#fff" strokeWidth="3" />)}
      <g className="ls-fish">
        <path d="M-20 0Q-4-13 14 0Q-4 13-20 0ZM10 0L26-9V9Z" fill="#FF9A5A" />
        <circle cx="-11" cy="-2" r="2" fill="#17323C" />
      </g>
    </g>
  )
}

/**
 * Interactive solar and construction landscape beside the login form. A toy, hidden from screen readers:
 * nothing here is needed to log in.
 * mood: idle | email | password | peek | busy | error. typed: email length, lights that many panels.
 */
export default function LoginScene({ season, hour, mood, typed, onHourChange }) {
  const ref = useRef(null)
  const svgRef = useRef(null)
  const drag = useRef(null)
  const splashId = useRef(0)
  const [splashes, setSplashes] = useState([])
  const [switched, setSwitched] = useState({})
  const [site, setSite] = useState({ floors: 2, touched: false })

  const part = getDayPart(hour)
  const night = part === 'night'
  const p = getSkyProgress(hour)
  const body = { x: 90 + p * 1020, y: 440 - Math.sin(Math.PI * p) * 320 }
  const land = LAND[season]
  const xmas = season === 'xmas'
  const outage = mood === 'error'
  const lit = mood === 'busy' ? PANELS.length : typed
  const houseLit = (id) => !outage && (night || lit > 0) !== !!switched[id]
  const toggle = (id) => () => setSwitched((s) => ({ ...s, [id]: !s[id] }))

  useEffect(() => {
    if (reducedMotion()) return undefined
    const onMove = (e) => {
      ref.current?.style.setProperty('--mx', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3))
      ref.current?.style.setProperty('--my', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3))
    }
    window.addEventListener('mousemove', onMove)
    return () => window.removeEventListener('mousemove', onMove)
  }, [])

  const toSvg = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svgRef.current.getScreenCTM().inverse())
  const dragTo = (e, released) => {
    if (!drag.current) return
    onHourChange(hourFromDrag((toSvg(e).x - drag.current.offset - 90) / 1020, drag.current.night, released))
    if (released) drag.current = null
  }
  const splash = (e) => {
    const { x, y } = toSvg(e)
    splashId.current += 1
    setSplashes((list) => [...list.slice(-5), { id: splashId.current, x, y }])
  }

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`login-scene absolute inset-0 select-none overflow-hidden ${outage ? 'is-outage' : ''}`}
      onMouseDown={(e) => e.preventDefault()} // playing with the scene keeps the focus in the form
    >
      <svg ref={svgRef} viewBox="0 0 1200 850" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="ls-sky" x1="0" y1="0" x2="0" y2="1">
            <stop className="ls-sky-stop" offset="0" style={{ stopColor: SKY[part][0] }} />
            <stop className="ls-sky-stop" offset="0.62" style={{ stopColor: SKY[part][1] }} />
          </linearGradient>
          <linearGradient id="ls-mountain" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#22C3CB" />
            <stop offset="1" stopColor="#1A93A5" />
          </linearGradient>
          <linearGradient id="ls-cloud" x1="0" y1="0" x2="0" y2="1">
            <stop className="ls-sky-stop" offset="0.25" style={{ stopColor: night ? '#8FB3C6' : '#fff' }} />
            <stop className="ls-sky-stop" offset="1" style={{ stopColor: night ? '#4F7C96' : season === 'rainy' ? '#A9CBD6' : '#D3F1FB' }} />
          </linearGradient>
          <linearGradient id="ls-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#A6ECE6" />
            <stop offset="1" stopColor="#6BD0D0" />
          </linearGradient>
          <pattern id="ls-crop" width="13" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
            <rect width="13" height="13" fill={xmas ? '#F3FAFB' : '#FBC85A'} />
            <rect width="5" height="13" fill={xmas ? '#D9EFF2' : '#F3AE3D'} />
          </pattern>
          <clipPath id="ls-peaks"><path d={MOUNTAINS} /></clipPath>
          <clipPath id="ls-below-jib"><rect x="840" y="410" width="260" height="230" /></clipPath>
        </defs>

        <rect width="1200" height="850" fill="url(#ls-sky)" />
        <g className="ls-stars" style={{ opacity: night ? 1 : 0 }}>
          {STARS.map(([x, y, r], i) => <circle key={i} className="ls-star" style={{ animationDelay: `${-(i % 7) * 0.6}s` }} cx={x} cy={y} r={r} fill="#fff" />)}
        </g>
        {season === 'songkran' && !night && ['#F87171', '#FBCB45', '#4ADE80', '#60C8F5'].map((c, i) => <path key={c} d={`M${330 + i * 14} 560A${300 - i * 14} ${330 - i * 14} 0 0 1 ${930 - i * 14} 560`} stroke={c} strokeWidth="14" fill="none" opacity="0.45" />)}

        {/* sun or moon; its drag handle is the ls-sun circle after the balloon */}
        <g
          transform={`translate(${body.x} ${body.y})`}
        >
          <circle r="86" fill={night ? '#CDE9F0' : '#FFF1B8'} opacity={night ? 0.12 : 0.35} />
          <circle r="64" fill={night ? '#CDE9F0' : '#FFF1B8'} opacity={night ? 0.14 : 0.45} />
          {night ? (
            <>
              <circle r="42" fill="#F6F1D8" />
              <circle cx="-13" cy="-10" r="8" fill="#DDD8BC" />
              <circle cx="14" cy="8" r="11" fill="#DDD8BC" />
              <circle cx="-8" cy="20" r="5" fill="#DDD8BC" />
            </>
          ) : <circle r={season === 'summer' || season === 'songkran' ? 54 : 44} fill={part === 'evening' ? '#FF9D5C' : '#FFD35C'} />}
        </g>

        <g className="ls-far">
          <Cloud x={90} y={165} scale={0.62} duration={46} snow={xmas} />
          <Cloud x={480} y={130} scale={0.8} duration={60} snow={xmas} />
          <Cloud x={900} y={215} scale={0.7} duration={52} snow={xmas} />
          {/* a cloud covers the sun while the password is typed, and moves aside when it is shown */}
          <g transform={`translate(${body.x} ${body.y + 52})`} pointerEvents="none">
            <g className={`ls-cover is-${mood}`}><path d={CLOUD} transform="translate(-211 0) scale(1.7)" fill="url(#ls-cloud)" /></g>
          </g>
        </g>

        <g className="ls-far" pointerEvents="none">
          <path d={MOUNTAINS} fill="url(#ls-mountain)" />
          <g clipPath="url(#ls-peaks)">
            {[[140, 400, 0.68, 0.24], [450, 290, 0.95, 0.56], [800, 170, 1, 1], [1090, 310, 1, 0.6]].map(([x, y, sx, sy]) => (
              <g key={x} transform={`translate(${x} ${y}) scale(${sx} ${sy})`}>
                <path d="M-4-6C48 22 18 66 46 92C90 124 32 158 70 188C104 214 82 262 128 284C160 270 158 250 176 232V-20Z" fill="#15798A" opacity="0.75" />
                {xmas && <path transform={`scale(1 ${Math.min(1 / sy, 1.7)})`} d="M-110-10V64Q-84 34-64 60Q-46 84-30 52Q-14 30 4 62Q22 88 38 56Q56 34 72 66Q88 80 110 58V-10Z" fill="#fff" />}
              </g>
            ))}
          </g>
        </g>

        <Balloon xmas={xmas} />
        {/* drag to change the time of day; above the balloon and the clouds, so they never block it */}
        <circle
          className="ls-sun"
          cx={body.x}
          cy={body.y}
          r="54"
          fill="transparent"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { night, offset: toSvg(e).x - body.x }
          }}
          onPointerMove={(e) => dragTo(e, false)}
          onPointerUp={(e) => dragTo(e, true)}
          onPointerCancel={() => { drag.current = null }}
        />
        <g className="ls-mid">
          <path pointerEvents="none" d="M-60 660V560Q-20 520 20 545Q50 505 95 535Q130 512 165 542Q220 530 250 560Q330 545 380 560H560Q590 520 630 540Q670 515 705 545Q760 530 800 555H1050Q1080 530 1115 550Q1150 535 1180 556Q1220 545 1260 566V660Z" fill="#0F6876" />
          {[1000, 1024, 1050, 1104, 1130, 1160, 1190].map((x, i) => <path key={x} pointerEvents="none" d={`M${x} 580l9-${44 + (i % 3) * 14}l9 ${44 + (i % 3) * 14}z`} fill="#147585" />)}
          <path d={BACK_HILL} fill={land.rim} pointerEvents="none" />
          <path d={BACK_HILL} transform="translate(-4 11)" fill={land.hill} pointerEvents="none" />
          <path d="M300 604C420 590 480 612 600 602C690 594 700 580 770 577C830 574 838 560 812 552" stroke="#F4EED8" strokeWidth="5" strokeLinecap="round" fill="none" pointerEvents="none" />
          <Turbine x={650} y={570} height={128} duration={5} />
          <Turbine x={706} y={565} height={104} duration={4} />
          <Turbine x={1128} y={590} height={138} duration={6} />
          <Turbine x={1180} y={592} height={104} duration={4.4} />
          <House {...HOUSES.hill} lit={houseLit('hill')} onClick={toggle('hill')} />
          <Tree x={420} y={520} scale={0.72} land={land} pine={xmas} />
          <Tree x={448} y={522} scale={0.9} land={land} pine={xmas} />
        </g>

        <g className="ls-near">
          <path d="M-60 640C80 586 220 622 340 618C480 612 560 636 680 626C800 616 900 616 1000 622C1100 630 1180 618 1260 614V665H-60Z" fill={land.rim} pointerEvents="none" />
          <path d="M-60 648C80 594 220 630 340 626C480 620 560 644 680 634C800 624 900 624 1000 630C1100 638 1180 626 1260 622V665H-60Z" fill={land.deep} pointerEvents="none" />
          <path d="M470 652Q560 590 700 652Z" fill="url(#ls-crop)" pointerEvents="none" />

          {/* solar farm: one panel lights up for each letter of the email */}
          <g className="ls-hit" onClick={play}>
            {PANELS.map(([x, y], i) => (
              <g key={i} transform={`translate(${x} ${y})`}>
                <path d="M-16 8V20M16 8V20" stroke="#6E8F96" strokeWidth="3" />
                <g className="ls-panel-jump" style={{ animationDelay: `${i * 0.05}s` }}>
                  <g transform={`skewX(${(night ? 0 : 0.5 - p) * 34 - 12})`}>
                    <rect className="ls-panel" x="-29" y="-12" width="58" height="23" rx="2" stroke="#D7F3FA" strokeWidth="2" fill={outage ? '#29434F' : i < lit ? '#35C5F4' : '#1F67A8'} />
                    <path d="M-10-12V11M10-12V11M-29-1H29" stroke={i < lit && !outage ? '#E4FBFF' : '#7CC5EE'} strokeWidth="1.2" />
                  </g>
                </g>
              </g>
            ))}
          </g>
          {!outage && <path className={lit > 0 ? 'ls-power is-fast' : 'ls-power'} pointerEvents="none" d="M356 640C400 650 420 640 446 640M520 640C640 652 760 646 868 630" stroke="#FFE27A" strokeWidth="4" strokeLinecap="round" fill="none" />}
          <House {...HOUSES.farm} lit={houseLit('farm')} onClick={toggle('farm')} />
          <House {...HOUSES.shore} lit={houseLit('shore')} onClick={toggle('shore')} />
          <Tree x={60} y={640} scale={1.15} land={land} pine={xmas} />
          <Tree x={24} y={648} scale={0.85} land={land} pine={xmas} />
          <Tree x={700} y={650} scale={0.8} land={land} pine={xmas} />
          <Tree x={1120} y={640} scale={1} land={land} pine={xmas} />
          <Tree x={1156} y={644} scale={0.74} land={land} pine={xmas} />
          <BuildingSite {...site} onBuild={(floors) => setSite({ floors, touched: true })} busy={mood === 'busy'} windowsLit={!outage && (night || lit > 0)} />
        </g>

        <g className="ls-hit" onClick={splash}>
          <rect x="-20" y="664" width="1240" height="190" fill="url(#ls-water)" />
          <path d="M620 742H900M120 760H330M760 800H1100M330 822H560" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity="0.7" className="ls-shine" />
          <path d="M950 730H1160M420 738H540M90 806H240" stroke="#4FBFC4" strokeWidth="4" strokeLinecap="round" opacity="0.6" className="ls-shine is-back" />
        </g>
        <g pointerEvents="none">
          <path d="M-20 660H560C602 672 590 700 520 704C380 712 200 696-20 716Z" fill={land.deep} />
          <path d="M-20 704C200 688 380 702 520 696C570 692 590 684 588 676C604 690 580 702 520 706C380 714 200 698-20 718Z" fill={land.rim} opacity="0.8" />
          {/* bridge */}
          <path d="M560 680H1220V690H1216Q1166 690 1160 728H1146Q1140 690 1090 690H1086Q1036 690 1030 728H1016Q1010 690 960 690H956Q906 690 900 728H886Q880 690 830 690H826Q776 690 770 728H756Q750 690 700 690H696Q646 690 640 728H626Q620 690 560 690Z" fill="#E9F8F7" />
          <path d="M-20 666H1220V680H-20Z" fill="#F4EED8" />
          <path d="M-20 666H1220" stroke="#C9BFA6" strokeWidth="3" />
          {xmas && Array.from({ length: 21 }, (_, i) => <circle key={i} className="ls-bulb" style={{ animationDelay: `${(i % 4) * 0.4}s` }} cx={600 + i * 30} cy={686 + (i % 2) * 5} r="4" fill={BULBS[i % 4]} />)}
        </g>
        <Truck />
        {season === 'songkran' && [330, 980].map((x) => (
          <g key={x} transform={`translate(${x} 790)`} pointerEvents="none">
            {[-60, -30, 30, 60].map((dx) => <path key={dx} className="ls-jet" d={`M0 0Q${dx * 0.6}-150 ${dx * 1.6} 0`} stroke="#fff" strokeWidth="5" strokeLinecap="round" fill="none" opacity="0.85" />)}
          </g>
        ))}
        <Boat />
        <g pointerEvents="none">
          <path d="M70 850Q100 806 142 816Q172 790 214 822Q250 818 268 850Z" fill="#A99C92" />
          <path d="M142 816Q172 790 214 822Q250 818 268 850H196Q200 826 142 816Z" fill="#8F8279" />
          <path d="M930 850Q960 800 1012 806Q1060 780 1096 820Q1150 816 1170 850Z" fill={land.deep} />
          <path d="M930 850Q960 800 1012 806Q1060 780 1096 820Q1060 800 1020 818Q970 816 950 850Z" fill={land.rim} />
          {splashes.map((s) => <Splash key={s.id} x={s.x} y={s.y} />)}
        </g>

        {/* night darkens the land only; the lights are drawn again on top of it */}
        <g className="ls-far" pointerEvents="none">
          <path className="ls-dark" d={MOUNTAINS.replace('V680', 'V880')} fill="#06243B" style={{ opacity: night ? 0.5 : 0 }} />
        </g>
        {night && !outage && (
          <g pointerEvents="none" fill="#FFDF6E">
            {Object.entries(HOUSES).filter(([id]) => houseLit(id)).map(([id, { x, y, scale }]) => (
              <g key={id} className={id === 'hill' ? 'ls-mid' : 'ls-near'}><path d={HOUSE_WINDOWS} transform={`translate(${x} ${y}) scale(${scale})`} /></g>
            ))}
            <g className="ls-near">
              {Array.from({ length: site.floors }, (_, i) => (
                <g key={i} transform={`translate(868 ${628 - (i + 1) * FLOOR_H})`}><path className={site.touched && i === site.floors - 1 ? 'ls-floor' : undefined} d={FLOOR_WINDOWS} /></g>
              ))}
            </g>
          </g>
        )}
        {season === 'cool' && night && Array.from({ length: 12 }, (_, i) => (
          <g key={i} transform={`translate(${60 + ((i * 397) % 1080)} 640)`} pointerEvents="none">
            <g className="ls-lantern" style={{ animationDelay: `${-i * 1.9}s` }}><path d="M-10-26Q0-32 10-26L8 0H-8Z" fill="#FFB454" /><ellipse cy="-4" rx="6" ry="4" fill="#FFF1B8" /></g>
          </g>
        ))}
        {outage && <rect className="ls-outage" width="1200" height="850" fill="#06243B" opacity="0.4" pointerEvents="none" />}
      </svg>

      {season === 'rainy' ? <Rain /> : <SnowPile key={season} {...PILE[season]} />}
    </div>
  )
}
