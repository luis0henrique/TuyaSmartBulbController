import 'server-only'

import TuyAPI from 'tuyapi'

import { loadSavedAddress, saveAddress } from './address-store'
import { discoverDevice } from './discovery'

export type AddressSource = 'saved' | 'configured' | 'discovered'

export type LampAddress = { ip: string; source: AddressSource }

type DeviceConfig = { id: string; key: string; ip?: string; version: string }

const CONNECT_TIMEOUT_MS = 4000
const DISCOVERY_TIMEOUT_MS = 6000
// After a lookup that found nothing (lamp unplugged), wait before scanning again.
const DISCOVERY_COOLDOWN_MS = 30_000

export function getDeviceConfig(): DeviceConfig | null {
  const id = process.env.TUYA_DEVICE_ID
  const key = process.env.TUYA_DEVICE_KEY
  if (!id || !key) return null
  return {
    id,
    key,
    ip: process.env.TUYA_DEVICE_IP || undefined,
    version: process.env.TUYA_DEVICE_VERSION ?? '3.5',
  }
}

const state = globalThis as typeof globalThis & {
  __tuyaDiscovery?: Promise<Awaited<ReturnType<typeof discoverDevice>>>
  __tuyaLastFailedDiscovery?: number
}

/** One lookup at a time: concurrent requests share the same scan. */
function findLamp(deviceId: string) {
  const lastFailure = state.__tuyaLastFailedDiscovery ?? 0
  if (!state.__tuyaDiscovery && Date.now() - lastFailure < DISCOVERY_COOLDOWN_MS) {
    return Promise.resolve(null)
  }
  state.__tuyaDiscovery ??= discoverDevice(deviceId, { timeoutMs: DISCOVERY_TIMEOUT_MS })
    .then((device) => {
      state.__tuyaLastFailedDiscovery = device ? 0 : Date.now()
      return device
    })
    .finally(() => {
      state.__tuyaDiscovery = undefined
    })
  return state.__tuyaDiscovery
}

async function connect(config: DeviceConfig, ip: string, version: string) {
  const device = new TuyAPI({
    id: config.id,
    key: config.key,
    ip,
    version,
    issueGetOnConnect: false,
  })
  // tuyapi also reports socket failures as 'error' events; without a listener Node would crash the server.
  device.on('error', () => undefined)
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      device.connect(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('CONNECTION_TIMEOUT')), CONNECT_TIMEOUT_MS)
      }),
    ])
    return device
  } catch (error) {
    device.disconnect()
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Connects to the lamp, runs one operation and disconnects.
 *
 * 1. Try the last address that worked (saved on the server), then TUYA_DEVICE_IP.
 * 2. If neither answers, listen briefly for the lamp's LAN broadcast, matched by device ID.
 * 3. Save whatever address worked for next time.
 */
export async function withLamp<T>(
  operation: (device: TuyAPI) => Promise<T>,
): Promise<{ result: T; address: LampAddress }> {
  const config = getDeviceConfig()
  if (!config) throw new Error('NOT_CONFIGURED')

  const saved = await loadSavedAddress(config.id)
  const candidates: { ip: string; version: string; source: AddressSource }[] = []
  if (saved)
    candidates.push({ ip: saved.ip, version: saved.version ?? config.version, source: 'saved' })
  if (config.ip && config.ip !== saved?.ip)
    candidates.push({ ip: config.ip, version: config.version, source: 'configured' })

  let device: TuyAPI | null = null
  let address: LampAddress | null = null
  let lastError: unknown = new Error('NO_ADDRESS')
  const tried = new Set<string>()

  for (const candidate of candidates) {
    tried.add(candidate.ip)
    try {
      device = await connect(config, candidate.ip, candidate.version)
      address = { ip: candidate.ip, source: candidate.source }
      if (candidate.source !== 'saved')
        await saveAddress({ deviceId: config.id, ip: candidate.ip, version: candidate.version })
      break
    } catch (error) {
      lastError = error
    }
  }

  if (!device) {
    const found = await findLamp(config.id)
    if (!found || tried.has(found.ip)) throw lastError
    const version = found.version ?? config.version
    device = await connect(config, found.ip, version)
    address = { ip: found.ip, source: 'discovered' }
    await saveAddress({ deviceId: config.id, ip: found.ip, version })
  }

  try {
    return { result: await operation(device), address: address! }
  } finally {
    device.disconnect()
  }
}
