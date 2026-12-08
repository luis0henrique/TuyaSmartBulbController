// Bridge to the native "TuyaLocal" Android plugin.
// On Android the plugin talks to the bulb directly over Wi-Fi (Tuya LAN protocol).
// In a desktop browser (npm run dev) a simulated lamp is used so the UI can be previewed.

import { Capacitor, registerPlugin, WebPlugin } from '@capacitor/core'
import { buildDps, DPS, parseDps, type DpsMap, type LampAction, type LampState } from './commands'

export type ProtocolVersion = '3.3' | '3.4' | '3.5'

export interface LampConfig {
  deviceId: string
  ip: string
  version: ProtocolVersion
  hasKey: boolean
}

export interface SaveConfigOptions {
  deviceId: string
  ip: string
  version: ProtocolVersion
  /** Leave empty to keep the key that is already saved. */
  localKey?: string
}

interface TuyaLocalPlugin {
  getConfig(): Promise<LampConfig>
  saveConfig(options: SaveConfigOptions): Promise<LampConfig>
  getStatus(): Promise<{ json: string }>
  setDps(options: { dps: DpsMap }): Promise<{ json: string }>
}

class TuyaLocalWeb extends WebPlugin implements TuyaLocalPlugin {
  private config: LampConfig = { deviceId: '', ip: '', version: '3.5', hasKey: false }
  private state: DpsMap = {
    [DPS.power]: true,
    [DPS.mode]: 'white',
    [DPS.brightness]: 780,
    [DPS.temperature]: 560,
    [DPS.color]: '00de033403e8',
  }

  async getConfig() {
    return this.config
  }

  async saveConfig(options: SaveConfigOptions) {
    this.config = {
      deviceId: options.deviceId,
      ip: options.ip,
      version: options.version,
      hasKey: this.config.hasKey || Boolean(options.localKey),
    }
    return this.config
  }

  async getStatus() {
    this.ensureConfigured()
    return { json: JSON.stringify({ dps: this.state }) }
  }

  async setDps({ dps }: { dps: DpsMap }) {
    this.ensureConfigured()
    await new Promise((resolve) => setTimeout(resolve, 60))
    this.state = { ...this.state, ...dps }
    return { json: '{}' }
  }

  private ensureConfigured() {
    const { deviceId, ip, hasKey } = this.config
    if (!deviceId || !ip || !hasKey) throw Object.assign(new Error('Lamp is not configured.'), { code: 'NOT_CONFIGURED' })
  }
}

const TuyaLocal = registerPlugin<TuyaLocalPlugin>('TuyaLocal', {
  web: () => new TuyaLocalWeb(),
})

export const isNativeApp = Capacitor.isNativePlatform()

export type LampResult =
  | { ok: true; state: LampState }
  | { ok: false; configured: boolean; message: string }

function errorResult(error: unknown): LampResult {
  const code = (error as { code?: string })?.code
  const message = error instanceof Error ? error.message : 'The lamp could not be reached.'
  return { ok: false, configured: code !== 'NOT_CONFIGURED', message }
}

function readState(json: string): LampState {
  try {
    const parsed = JSON.parse(json) as { dps?: DpsMap; data?: { dps?: DpsMap } }
    return parseDps(parsed.dps ?? parsed.data?.dps)
  } catch {
    return {}
  }
}

export const lamp = {
  getConfig: () => TuyaLocal.getConfig(),
  saveConfig: (options: SaveConfigOptions) => TuyaLocal.saveConfig(options),

  async status(): Promise<LampResult> {
    try {
      const { json } = await TuyaLocal.getStatus()
      return { ok: true, state: readState(json) }
    } catch (error) {
      return errorResult(error)
    }
  },

  async send(action: LampAction): Promise<LampResult> {
    try {
      const { json } = await TuyaLocal.setDps({ dps: buildDps(action) })
      return { ok: true, state: readState(json) }
    } catch (error) {
      return errorResult(error)
    }
  },
}

/**
 * Sends a stream of commands (for example while dragging a wheel) without queueing them up:
 * at most one command is in flight, and only the newest pending value is sent next.
 */
export function createLiveSender(onResult: (result: LampResult) => void) {
  let inFlight = false
  let pending: LampAction | null = null

  const pump = async () => {
    if (inFlight || !pending) return
    const action = pending
    pending = null
    inFlight = true
    try {
      onResult(await lamp.send(action))
    } finally {
      inFlight = false
      void pump()
    }
  }

  return {
    send(action: LampAction) {
      pending = action
      void pump()
    },
  }
}
