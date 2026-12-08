// Translates UI actions into Tuya data points (DPS).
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
    data[DPS.temperature] = clamp(input.temperature, 1, 100) * 10
  } else if (input.action === 'color') {
    data[DPS.power] = true
    data[DPS.mode] = 'colour'
    data[DPS.brightness] = clamp(input.brightness, 1, 100) * 10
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
