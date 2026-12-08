import { useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { hsvCss, whiteCss } from '../lamp/colors'

/** Called while dragging (`final` = false) and once when the finger lifts (`final` = true). */
type ChangeHandler = (value: number, final: boolean) => void

/**
 * Pointer handling shared by both wheels: reports the angle of the finger around the
 * center (degrees, counterclockwise from 3 o'clock, like a math unit circle).
 * Touches inside `innerRadius` (a fraction of the size, e.g. the center preview) are ignored.
 */
function useDialPointer(onAngle: (angle: number, final: boolean) => void, innerRadius: number) {
  const dragging = useRef(false)
  const last = useRef<number | null>(null)

  const angleFrom = (event: ReactPointerEvent<HTMLElement | SVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const dx = event.clientX - (rect.left + rect.width / 2)
    const dy = event.clientY - (rect.top + rect.height / 2)
    const distance = Math.hypot(dx, dy) / rect.width
    return { angle: (Math.atan2(-dy, dx) * 180) / Math.PI, distance }
  }

  return {
    onPointerDown(event: ReactPointerEvent<HTMLElement | SVGElement>) {
      const { angle, distance } = angleFrom(event)
      if (distance < innerRadius) return
      dragging.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
      last.current = angle
      onAngle(angle, false)
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement | SVGElement>) {
      if (!dragging.current) return
      const { angle } = angleFrom(event)
      last.current = angle
      onAngle(angle, false)
    },
    onPointerUp() {
      if (!dragging.current) return
      dragging.current = false
      if (last.current !== null) onAngle(last.current, true)
    },
    onPointerCancel() {
      dragging.current = false
    },
  }
}

export function BulbIcon({ className = '', size }: { className?: string; size?: number }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.8a6.4 6.4 0 0 0-3.9 11.5c.7.6 1.1 1.4 1.1 2.3v.6h5.6v-.6c0-.9.4-1.7 1.1-2.3A6.4 6.4 0 0 0 12 2.8Z"
        fill="currentColor"
      />
      <path d="M9.4 19h5.2M10.2 21.2h3.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

export function SunIcon({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" fill="currentColor" />
      <path
        d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function ContrastIcon({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.9" />
      <path d="M12 3.8a8.2 8.2 0 0 0 0 16.4Z" fill="currentColor" />
    </svg>
  )
}

export function SpeedIcon({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 17a8 8 0 1 1 15 0" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <path d="m12 13 4-4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="13" r="1.6" fill="currentColor" />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// White temperature dial: a horseshoe from warm (bottom left) over the top to cool (bottom right).
// ---------------------------------------------------------------------------

const ARC_START = 225 // degrees, bottom left
const ARC_SWEEP = 270 // clockwise over the top to bottom right
const DIAL = 300 // SVG viewBox size
const C = DIAL / 2
const ARC_R = 106
const ARC_W = 58

function arcPoint(angleDeg: number, r = ARC_R) {
  const a = (angleDeg * Math.PI) / 180
  return { x: C + r * Math.cos(a), y: C - r * Math.sin(a) }
}

export function WhiteDial({ temperature, onChange }: { temperature: number; onChange: ChangeHandler }) {
  const pointer = useDialPointer((angle, final) => {
    let d = (((ARC_START - angle) % 360) + 360) % 360
    if (d > ARC_SWEEP) d = d > ARC_SWEEP + (360 - ARC_SWEEP) / 2 ? 0 : ARC_SWEEP // gap at the bottom: snap to nearest end
    onChange(Math.round((d / ARC_SWEEP) * 100), final)
  }, 0.2)

  const start = arcPoint(ARC_START)
  const end = arcPoint(ARC_START - ARC_SWEEP)
  const thumb = arcPoint(ARC_START - (ARC_SWEEP * temperature) / 100)
  const color = whiteCss(temperature)

  return (
    <svg
      className="dial"
      viewBox={`0 0 ${DIAL} ${DIAL}`}
      role="slider"
      aria-label="White temperature"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={temperature}
      aria-valuetext={temperature < 35 ? 'Warm' : temperature > 68 ? 'Cool' : 'Natural'}
      {...pointer}
    >
      <defs>
        <linearGradient id="white-arc" gradientUnits="userSpaceOnUse" x1={C - ARC_R} y1="0" x2={C + ARC_R} y2="0">
          <stop offset="0" stopColor="#ffc95e" />
          <stop offset="0.38" stopColor="#fbe7ad" />
          <stop offset="0.58" stopColor="#eef6e3" />
          <stop offset="0.8" stopColor="#d2f3fa" />
          <stop offset="1" stopColor="#b6efff" />
        </linearGradient>
      </defs>
      <path
        d={`M ${start.x} ${start.y} A ${ARC_R} ${ARC_R} 0 1 1 ${end.x} ${end.y}`}
        fill="none"
        stroke="url(#white-arc)"
        strokeWidth={ARC_W}
        strokeLinecap="round"
      />
      <circle cx={C} cy={C} r={52} fill={color} className="dial-center" />
      <g transform={`translate(${C - 14} ${C - 14})`} className="dial-bulb">
        <BulbIcon size={28} />
      </g>
      <circle cx={thumb.x} cy={thumb.y} r={25} fill="#fff" fillOpacity={0.12} stroke="#fff" strokeWidth={5} className="dial-thumb" />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Color wheel: a hue ring (red at 3 o'clock, counterclockwise like the original app).
// ---------------------------------------------------------------------------

const RING_INNER = 0.31 // inner radius as a fraction of the size
const RING_THUMB = 0.405 // thumb track radius (middle of the ring)

const ringGradient = `conic-gradient(from 90deg, ${[0, 300, 240, 180, 120, 60, 0]
  .map((hue) => `hsl(${hue} 100% 50%)`)
  .join(', ')})`

export function ColorWheel({
  hue,
  saturation,
  onChange,
}: {
  hue: number
  saturation: number
  onChange: ChangeHandler
}) {
  const pointer = useDialPointer((angle, final) => {
    onChange(Math.round(((angle % 360) + 360) % 360), final)
  }, RING_INNER * 0.8)

  const a = (hue * Math.PI) / 180
  const thumbStyle: CSSProperties = {
    left: `${50 + RING_THUMB * 100 * Math.cos(a)}%`,
    top: `${50 - RING_THUMB * 100 * Math.sin(a)}%`,
    background: hsvCss(hue, 100),
  }

  return (
    <div
      className="color-ring"
      role="slider"
      aria-label="Color"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={hue}
      {...pointer}
    >
      <div className="color-ring-track" style={{ background: ringGradient }} />
      <div className="color-ring-center" style={{ background: hsvCss(hue, saturation) }}>
        <BulbIcon className="h-7 w-7" />
      </div>
      <span className="color-ring-thumb" style={thumbStyle} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Compact slider row: icon, track, percentage (like the original app).
// ---------------------------------------------------------------------------

export function LevelSlider({
  icon,
  label,
  value,
  min = 1,
  onChange,
  track,
}: {
  icon: ReactNode
  label: string
  value: number
  min?: number
  onChange: ChangeHandler
  /** Optional custom track background (CSS). Defaults to a filled accent track. */
  track?: string
}) {
  const fill = ((value - min) / (100 - min)) * 100
  const style = { '--fill': `${fill}%`, ...(track ? { '--track': track } : {}) } as CSSProperties
  const commit = (event: { currentTarget: HTMLInputElement }) => onChange(Number(event.currentTarget.value), true)

  return (
    <label className="level-slider">
      <span className="level-icon" aria-hidden="true">{icon}</span>
      <input
        type="range"
        min={min}
        max={100}
        value={value}
        aria-label={label}
        className={track ? 'has-track' : ''}
        style={style}
        onChange={(event) => onChange(Number(event.target.value), false)}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <span className="level-value">{value}%</span>
    </label>
  )
}
