// Translates UI actions into Tuya data points (DPS) and back.
// Ported from the Figma Make server route (src/app/api/tuya/route.ts).

export const DPS = {
  power: 20,
  mode: 21,
  brightness: 22,
  temperature: 23,
  color: 24,
  scene: 25,
} as const

export type LampAction =
  | { action: 'power'; value: boolean }
  | { action: 'white'; brightness: number; temperature: number }
  | { action: 'color'; brightness: number; hue: number; saturation: number }
  | { action: 'effect'; effect: string; speed: number }

export type DpsMap = Record<string, string | number | boolean>

/** UI-friendly lamp state. All levels are percentages (0–100), hue is 0–360. */
export interface LampState {
  isOn?: boolean
  mode?: 'white' | 'colour' | 'scene' | string
  brightness?: number
  temperature?: number
  hue?: number
  saturation?: number
  colorBrightness?: number
}

function clamp(value: unknown, min: number, max: number) {
  const number = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(number)) throw new Error('Invalid numeric value')
  return Math.min(max, Math.max(min, Math.round(number)))
}

function hex(value: number) {
  return value.toString(16).padStart(4, '0')
}

export function colorValue(hue: number, saturation: number, brightness: number) {
  return `${hex(clamp(hue, 0, 360))}${hex(clamp(saturation, 0, 100) * 10)}${hex(clamp(brightness, 1, 100) * 10)}`
}

const effectValues: Record<string, (speed: number) => string> = {
  breathe: (speed) => `000e0d00000000000000${hex(speed * 10)}0000`,
  candle: (speed) => `010e0d00000000000000${hex(speed * 10)}01f4`,
  prism: (speed) => `020e0d00000000000000${hex(speed * 10)}03e8`,
}

export function buildDps(input: LampAction): DpsMap {
  const data: DpsMap = {}

  if (input.action === 'power') {
    data[DPS.power] = input.value
  } else if (input.action === 'white') {
    data[DPS.power] = true
    data[DPS.mode] = 'white'
    data[DPS.brightness] = clamp(input.brightness, 1, 100) * 10
    data[DPS.temperature] = clamp(input.temperature, 0, 100) * 10
  } else if (input.action === 'color') {
    // In colour mode the brightness is the V part of the color value.
    data[DPS.power] = true
    data[DPS.mode] = 'colour'
    data[DPS.color] = colorValue(input.hue, input.saturation, input.brightness)
  } else if (input.action === 'effect' && input.effect in effectValues) {
    const speed = clamp(input.speed, 1, 100)
    data[DPS.power] = true
    data[DPS.mode] = 'scene'
    data[DPS.scene] = effectValues[input.effect](speed)
  } else {
    throw new Error('Unsupported command')
  }

  return data
}

/** Reads the lamp's reported data points into UI state. Unknown or missing values are left out. */
export function parseDps(dps: DpsMap | undefined): LampState {
  const state: LampState = {}
  if (!dps) return state
  const percent = (value: unknown) =>
    typeof value === 'number' ? Math.min(100, Math.max(0, Math.round(value / 10))) : undefined

  if (typeof dps[DPS.power] === 'boolean') state.isOn = dps[DPS.power] as boolean
  if (typeof dps[DPS.mode] === 'string') state.mode = dps[DPS.mode] as string
  const brightness = percent(dps[DPS.brightness])
  if (brightness !== undefined) state.brightness = Math.max(1, brightness)
  const temperature = percent(dps[DPS.temperature])
  if (temperature !== undefined) state.temperature = temperature

  const color = dps[DPS.color]
  if (typeof color === 'string' && /^[0-9a-f]{12}$/i.test(color)) {
    state.hue = Math.min(360, parseInt(color.slice(0, 4), 16))
    state.saturation = Math.min(100, Math.round(parseInt(color.slice(4, 8), 16) / 10))
    state.colorBrightness = Math.max(1, Math.min(100, Math.round(parseInt(color.slice(8, 12), 16) / 10)))
  }
  return state
}
