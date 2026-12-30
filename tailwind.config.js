/** สีหลักของระบบ: ANVA & Co Solar Engineering ERP Design System */
const GRAY_SCALE = Object.fromEntries(
  [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [n, `rgb(var(--slate-${n}) / <alpha-value>)`])
)
// สีเส้น (border-*, divide-*) แยกจากสีพื้น/ตัวอักษร ปรับความชัดของเส้นทั้งระบบที่ --line-* ใน src/index.css
const LINE_SCALE = Object.fromEntries(
  Object.keys(GRAY_SCALE).map((n) => [n, `rgb(var(--line-${n}, var(--slate-${n})) / <alpha-value>)`])
)

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Sarabun', 'system-ui', 'sans-serif'],
        // ตัวเลขและเลขเอกสาร (font-mono ทั้งระบบ) ใช้ฟอนต์เดียวกับข้อความ อ่านง่ายกว่าฟอนต์แบบพิมพ์ดีด หลักยังตรงกันด้วย tabular-nums ที่ body
        mono: ['Sarabun', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        button: '8px',
        input: '8px',
        card: '12px',
      },
      // เงานุ่มของการ์ด ใช้คู่กับเส้นจาง (--line-*)
      boxShadow: { sm: '0 1px 2px rgb(16 40 28 / 0.04), 0 4px 12px -6px rgb(16 40 28 / 0.10)' },
      borderColor: { DEFAULT: 'rgb(var(--line-200))', slate: LINE_SCALE, steel: LINE_SCALE },
      colors: {
        ink: '#1B2430',
        anva: {
          bg: 'var(--bg)',
          surface: 'var(--surface)',
          'surface-2': 'var(--surface-2)',
          border: 'var(--border)',
          text: 'var(--text)',
          'text-muted': 'var(--text-muted)',
          primary: {
            DEFAULT: 'var(--primary)',
            hover: 'var(--primary-hover)',
            soft: 'var(--primary-soft)',
          },
          warning: 'var(--warning)',
          danger: 'var(--danger)',
          info: 'var(--info)',
        },
        // slate/steel อ่านจาก CSS variable (src/index.css): กลางวันค่าเดิม, กลางคืนเป็นชุดถนอมสายตา
        slate: GRAY_SCALE,
        steel: GRAY_SCALE,
        hivis: { DEFAULT: '#16A34A', dark: '#22C55E' },
        brand: {
          50: '#E3F5EA',
          100: '#C7EBD5',
          200: '#94D9AE',
          300: '#5EC384',
          400: '#34AC61',
          500: '#16A34A',
          600: '#15803D',
          700: '#116430',
          800: '#0E4F26',
          900: '#0A3B1D',
          950: '#052210',
        },
      },
    },
  },
  plugins: [],
}
