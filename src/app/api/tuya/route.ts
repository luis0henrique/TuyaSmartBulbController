import 'server-only'

import TuyAPI from 'tuyapi'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const dps = {
  power: Number(process.env.TUYA_DPS_POWER ?? 20),
  mode: Number(process.env.TUYA_DPS_MODE ?? 21),
  brightness: Number(process.env.TUYA_DPS_BRIGHTNESS ?? 22),
  temperature: Number(process.env.TUYA_DPS_TEMPERATURE ?? 23),
  color: Number(process.env.TUYA_DPS_COLOR ?? 24),
  scene: Number(process.env.TUYA_DPS_SCENE ?? 25),
}

type TuyaAction =
  | { action: 'power'; value: boolean }
  | { action: 'white'; brightness: number; temperature: number }
  | { action: 'color'; brightness: number; hue: number; saturation: number }
  | { action: 'effect'; effect: 'breathe' | 'candle' | 'prism'; speed: number }

function getConfig() {
  const id = process.env.TUYA_DEVICE_ID
  const key = process.env.TUYA_DEVICE_KEY
  const ip = process.env.TUYA_DEVICE_IP
  const version = process.env.TUYA_DEVICE_VERSION ?? '3.5'
  if (!id || !key || !ip) return null
  return { id, key, ip, version }
}

function clamp(value: unknown, min: number, max: number) {
  const number = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(number)) throw new Error('Invalid numeric value')
  return Math.min(max, Math.max(min, Math.round(number)))
}

function hex(value: number) {
  return value.toString(16).padStart(4, '0')
}

function colorValue(hue: number, saturation: number, brightness: number) {
  return `${hex(clamp(hue, 0, 360))}${hex(clamp(saturation, 0, 100) * 10)}${hex(clamp(brightness, 1, 100) * 10)}`
}

async function withDevice<T>(operation: (device: TuyAPI) => Promise<T>) {
  const config = getConfig()
  if (!config) throw new Error('NOT_CONFIGURED')

  const device = new TuyAPI({ ...config, issueGetOnConnect: false })
  try {
    await Promise.race([
      device.connect(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('CONNECTION_TIMEOUT')), 4500)),
    ])
    return await operation(device)
  } finally {
    device.disconnect()
  }
}

function safeError(error: unknown) {
  if (error instanceof Error && error.message === 'NOT_CONFIGURED') {
    return Response.json({ ok: false, configured: false, message: 'Tuya server variables are not configured.' }, { status: 503 })
  }
  return Response.json(
    { ok: false, configured: true, message: 'The lamp could not be reached. Confirm it is online and on the same LAN.' },
    { status: 503 },
  )
}

export async function GET() {
  if (!getConfig()) {
    return Response.json({ ok: false, configured: false })
  }

  try {
    const status = await withDevice((device) => device.get({ schema: true }))
    const schema = typeof status === 'object' && status && 'dps' in status ? status.dps : {}
    return Response.json({ ok: true, configured: true, isOn: schema[String(dps.power)] === true })
  } catch (error) {
    return safeError(error)
  }
}

export async function POST(request: Request) {
  let input: TuyaAction
  try {
    input = (await request.json()) as TuyaAction
  } catch {
    return Response.json({ ok: false, message: 'Invalid JSON body.' }, { status: 400 })
  }

  try {
    const data: Record<string, string | number | boolean> = {}

    if (input.action === 'power' && typeof input.value === 'boolean') {
      data[String(dps.power)] = input.value
    } else if (input.action === 'white') {
      data[String(dps.power)] = true
      data[String(dps.mode)] = 'white'
      data[String(dps.brightness)] = clamp(input.brightness, 1, 100) * 10
      data[String(dps.temperature)] = clamp(input.temperature, 1, 100) * 10
    } else if (input.action === 'color') {
      data[String(dps.power)] = true
      data[String(dps.mode)] = 'colour'
      data[String(dps.brightness)] = clamp(input.brightness, 1, 100) * 10
      data[String(dps.color)] = colorValue(input.hue, input.saturation, input.brightness)
    } else if (
      input.action === 'effect' &&
      ['breathe', 'candle', 'prism'].includes(input.effect)
    ) {
      const speed = clamp(input.speed, 1, 100)
      const effectValues = {
        breathe: `000e0d00000000000000${hex(speed * 10)}0000`,
        candle: `010e0d00000000000000${hex(speed * 10)}01f4`,
        prism: `020e0d00000000000000${hex(speed * 10)}03e8`,
      }
      data[String(dps.power)] = true
      data[String(dps.mode)] = 'scene'
      data[String(dps.scene)] = effectValues[input.effect]
    } else {
      return Response.json({ ok: false, message: 'Unsupported command.' }, { status: 400 })
    }

    await withDevice((device) => device.set({ multiple: true, data }))
    return Response.json({ ok: true, configured: true })
  } catch (error) {
    if (error instanceof Error && error.message === 'Invalid numeric value') {
      return Response.json({ ok: false, message: error.message }, { status: 400 })
    }
    return safeError(error)
  }
}
