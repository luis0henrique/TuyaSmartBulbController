import 'server-only'

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Remembers the lamp's last working IP address in a small JSON file on the server,
 * so a restart does not need a new network lookup.
 * Override the location with TUYA_STATE_FILE.
 */

export type SavedAddress = {
  deviceId: string
  ip: string
  version?: string
  updatedAt: string
}

const stateFile =
  process.env.TUYA_STATE_FILE || path.join(process.cwd(), '.tuya', 'lamp-address.json')

// Kept on globalThis so dev hot reloads do not drop the in-memory copy.
const memory = globalThis as typeof globalThis & { __tuyaSavedAddress?: SavedAddress | null }

export async function loadSavedAddress(deviceId: string): Promise<SavedAddress | null> {
  if (memory.__tuyaSavedAddress === undefined) {
    try {
      memory.__tuyaSavedAddress = JSON.parse(await readFile(stateFile, 'utf8')) as SavedAddress
    } catch {
      memory.__tuyaSavedAddress = null
    }
  }
  const saved = memory.__tuyaSavedAddress
  return saved && saved.deviceId === deviceId && typeof saved.ip === 'string' ? saved : null
}

export async function saveAddress(address: Omit<SavedAddress, 'updatedAt'>) {
  const current = memory.__tuyaSavedAddress
  if (
    current &&
    current.deviceId === address.deviceId &&
    current.ip === address.ip &&
    current.version === address.version
  ) {
    return
  }
  const next: SavedAddress = { ...address, updatedAt: new Date().toISOString() }
  memory.__tuyaSavedAddress = next
  try {
    await mkdir(path.dirname(stateFile), { recursive: true })
    const temporary = `${stateFile}.tmp`
    await writeFile(temporary, JSON.stringify(next, null, 2))
    await rename(temporary, stateFile)
  } catch (error) {
    // A read-only disk only costs a rescan after restart; the in-memory copy still works.
    console.warn(
      '[tuya] Could not save the lamp address:',
      error instanceof Error ? error.message : error,
    )
  }
}
