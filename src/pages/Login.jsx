import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { CloudRain, Droplets, Eye, EyeOff, Flower2, Snowflake, Sun } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import LoginScene from '../components/login/LoginScene'
import { GREETING, SEASON_NOTE, getDayPart, getHour, getLoginSeason } from '../lib/loginScene'

const SEASON_BUTTONS = [
  ['xmas', 'คริสต์มาสและปีใหม่', Snowflake],
  ['cool', 'ฤดูหนาว', Flower2],
  ['summer', 'ฤดูร้อน', Sun],
  ['songkran', 'สงกรานต์', Droplets],
  ['rainy', 'ฤดูฝน', CloudRain],
]

// dev server only: /login?at=2026-04-13T19:00 shows the page as on that date and time
function currentTime() {
  const at = import.meta.env.DEV && new Date(new URLSearchParams(window.location.search).get('at') ?? NaN)
  return at && !Number.isNaN(at.getTime()) ? at : new Date()
}

export default function Login() {
  const { session, signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [focus, setFocus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(currentTime)
  // what the user picked in the scene; null = follow the real date and time
  const [pickedSeason, setPickedSeason] = useState(null)
  const [pickedHour, setPickedHour] = useState(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(currentTime()), 60000)
    return () => clearInterval(timer)
  }, [])

  if (session) return <Navigate to="/" replace />

  async function handleLogin(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const { error } = await signIn(email, password)
    if (error) setError('อีเมลหรือรหัสผ่านไม่ถูกต้อง')
    setBusy(false)
  }

  const mood = busy ? 'busy' : error ? 'error' : focus === 'password' ? (showPassword ? 'peek' : 'password') : focus || 'idle'
  const season = pickedSeason ?? getLoginSeason(now)
  const hour = pickedHour ?? getHour(now)
  const edit = (setter) => (e) => {
    setter(e.target.value)
    setError('')
  }

  return (
    <div className="flex min-h-screen flex-col bg-white dark:bg-slate-900 lg:flex-row">
      <div className="relative h-[38vh] shrink-0 lg:h-auto lg:flex-1">
        <LoginScene season={season} hour={hour} mood={mood} typed={email.length} onHourChange={setPickedHour} />
        <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-white/85 p-1 shadow-sm">
          {SEASON_BUTTONS.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={`เปลี่ยนฉากเป็น${label}`}
              aria-pressed={season === id}
              onClick={() => setPickedSeason(id)}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition ${season === id ? 'bg-emerald-600 text-white' : 'text-teal-800 hover:bg-teal-100'}`}
            >
              <Icon className="h-4 w-4" />
            </button>
          ))}
          <span className="hidden px-2 text-xs font-medium text-teal-900 sm:inline">ลองคลิก ลากดวงอาทิตย์ หรือกวาดกองด้านล่าง</span>
        </div>
      </div>
      <main className="flex flex-1 items-center justify-center p-6 lg:w-[430px] lg:flex-none lg:p-10">
        <div className="login-card-in w-full max-w-sm">
          <img src="/company-logo.png" alt="ANVA & Co" className="mx-auto h-28 w-28 rounded-2xl bg-white object-contain" />
          <h1 className="mt-4 text-2xl font-bold text-slate-900 dark:text-slate-100">{GREETING[getDayPart(hour)]}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{SEASON_NOTE[season]}</p>
          <form className={`mt-6 space-y-4 ${error ? 'login-shake' : ''}`} onSubmit={handleLogin}>
            <label className="block text-sm font-medium">
              อีเมล
              <input className="input mt-1" type="email" autoComplete="username" value={email} onChange={edit(setEmail)} onFocus={() => setFocus('email')} onBlur={() => setFocus('')} />
            </label>
            <div>
              <label htmlFor="login-password" className="block text-sm font-medium">รหัสผ่าน</label>
              <div className="relative mt-1">
                <input
                  id="login-password"
                  className="input pr-11"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={edit(setPassword)}
                  onFocus={() => setFocus('password')}
                  onBlur={() => setFocus('')}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-xl text-slate-500 hover:text-emerald-700 dark:text-slate-400"
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  onMouseDown={(e) => e.preventDefault()} // keep the focus in the password box
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            <button type="submit" className="btn-primary w-full py-2.5" disabled={busy || !email || !password}>
              {busy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}
