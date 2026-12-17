import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import dgram from 'node:dgram'
import os from 'node:os'

/**
 * On-demand Tuya LAN discovery.
 *
 * Tuya devices announce themselves with small UDP broadcasts:
 * - port 6666: protocol 3.1, plain JSON
 * - port 6667: protocol 3.3 / 3.4 (AES-ECB) and 3.5 (AES-GCM), encrypted with a public "UDP key"
 * - port 7000: newer firmware (3.5) answers an app discovery request here
 *
 * This module only listens while a lookup is running. It opens the sockets, sends one
 * discovery request for 3.5 firmware, waits for the broadcast whose `gwId` matches the
 * configured device ID, then closes everything. Nothing runs in the background.
 */

export type DiscoveredDevice = {
  id: string
  ip: string
  version?: string
  productKey?: string
}

const LISTEN_PORTS = [6666, 6667, 7000] as const
const APP_DISCOVERY_PORT = 7000
const REQ_DEVINFO = 0x25

// Publicly known key that every Tuya device uses to encrypt its LAN broadcasts.
const UDP_KEY = createHash('md5').update('yGAdlopoPVldABfn', 'utf8').digest()

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as unknown
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function decryptEcb(data: Buffer) {
  // Some firmware prefixes the ciphertext with a 15 byte "3.x" version header.
  const body = data.subarray(0, 2).toString('latin1') === '3.' ? data.subarray(15) : data
  const decipher = createDecipheriv('aes-128-ecb', UDP_KEY, null)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
}

function decode55aa(packet: Buffer) {
  if (packet.length < 28 || packet.readUInt32BE(packet.length - 4) !== 0x0000aa55) return null
  const length = packet.readUInt32BE(12)
  const end = Math.min(packet.length - 8, 16 + length - 8)
  const returnCode = packet.readUInt32BE(16)
  const start = returnCode & 0xffffff00 ? 16 : 20
  if (end <= start) return null
  const payload = packet.subarray(start, end)

  if (payload[0] === 0x7b /* { */) return parseJsonObject(payload.toString('utf8'))
  try {
    return parseJsonObject(decryptEcb(payload))
  } catch {
    return null
  }
}

function decode6699(packet: Buffer) {
  // prefix(4) reserved(2) seq(4) cmd(4) len(4) | iv(12) ciphertext tag(16) | suffix(4)
  if (packet.length < 18 + 12 + 16 + 4 || packet.readUInt32BE(packet.length - 4) !== 0x00009966)
    return null
  const length = packet.readUInt32BE(14)
  if (18 + length > packet.length - 4) return null
  const aad = packet.subarray(4, 18)
  const iv = packet.subarray(18, 30)
  const tag = packet.subarray(18 + length - 16, 18 + length)
  const ciphertext = packet.subarray(30, 18 + length - 16)
  try {
    const decipher = createDecipheriv('aes-128-gcm', UDP_KEY, iv)
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return parseJsonObject(plain.toString('utf8'))
  } catch {
    return null
  }
}

/** Decodes one Tuya discovery broadcast. Returns null for anything that is not a device announcement. */
export function decodeBroadcast(packet: Buffer): DiscoveredDevice | null {
  if (packet.length < 4) return null
  const prefix = packet.readUInt32BE(0)
  const data =
    prefix === 0x000055aa ? decode55aa(packet) : prefix === 0x00006699 ? decode6699(packet) : null
  if (!data) return null

  const id =
    typeof data.gwId === 'string' ? data.gwId : typeof data.devId === 'string' ? data.devId : null
  const ip = typeof data.ip === 'string' ? data.ip : null
  if (!id || !ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return null

  return {
    id,
    ip,
    version: typeof data.version === 'string' ? data.version : undefined,
    productKey: typeof data.productKey === 'string' ? data.productKey : undefined,
  }
}

/** Builds the 3.5 "who is there?" request that the Tuya app broadcasts on port 7000. */
export function buildDiscoveryRequest(localIp: string) {
  const payload = Buffer.from(JSON.stringify({ from: 'app', ip: localIp }))
  const header = Buffer.alloc(18)
  header.writeUInt32BE(0x00006699, 0)
  header.writeUInt16BE(0, 4)
  header.writeUInt32BE(0, 6)
  header.writeUInt32BE(REQ_DEVINFO, 10)
  header.writeUInt32BE(12 + payload.length + 16, 14)

  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-128-gcm', UDP_KEY, iv)
  cipher.setAAD(header.subarray(4, 18))
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()])
  return Buffer.concat([
    header,
    iv,
    encrypted,
    cipher.getAuthTag(),
    Buffer.from([0x00, 0x00, 0x99, 0x66]),
  ])
}

function ipv4ToInt(ip: string) {
  return ip.split('.').reduce((value, part) => (value << 8) + Number(part), 0) >>> 0
}

function intToIpv4(value: number) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.')
}

/** Local IPv4 interfaces with their subnet broadcast address. */
function localNetworks() {
  const networks: { address: string; broadcast: string }[] = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      const broadcast = (ipv4ToInt(entry.address) | ~ipv4ToInt(entry.netmask)) >>> 0
      networks.push({ address: entry.address, broadcast: intToIpv4(broadcast) })
    }
  }
  return networks
}

function isListening(socket: dgram.Socket) {
  try {
    socket.address()
    return true
  } catch {
    return false
  }
}

export type DiscoverOptions = {
  timeoutMs?: number
  /** Ports to listen on; exposed for tests. */
  ports?: readonly number[]
  /** Send the 3.5 discovery request. Defaults to true. */
  sendRequest?: boolean
}

/**
 * Listens for the device's own broadcast and resolves with its current address,
 * or null if it was not heard before the timeout.
 */
export function discoverDevice(
  deviceId: string,
  options: DiscoverOptions = {},
): Promise<DiscoveredDevice | null> {
  const { timeoutMs = 6000, ports = LISTEN_PORTS, sendRequest = true } = options

  return new Promise((resolve) => {
    const sockets: dgram.Socket[] = []
    let finished = false
    let timer: NodeJS.Timeout | undefined

    const finish = (result: DiscoveredDevice | null) => {
      if (finished) return
      finished = true
      if (timer) clearTimeout(timer)
      for (const socket of sockets) {
        socket.removeAllListeners('message')
        try {
          socket.close()
        } catch {
          // already closed
        }
      }
      resolve(result)
    }

    const onMessage = (packet: Buffer) => {
      const device = decodeBroadcast(packet)
      if (device && device.id === deviceId) finish(device)
    }

    let pendingBinds = ports.length
    let boundCount = 0
    const onBound = () => {
      pendingBinds -= 1
      if (pendingBinds > 0) return
      if (boundCount === 0) return finish(null)
      if (sendRequest) sendDiscoveryRequest()
    }

    const sendDiscoveryRequest = () => {
      const appSocket = sockets.find((socket) => {
        try {
          return socket.address().port === APP_DISCOVERY_PORT
        } catch {
          return false
        }
      })
      const sender = appSocket ?? sockets[0]
      if (!sender) return
      try {
        sender.setBroadcast(true)
      } catch {
        return
      }
      const targets = new Set(['255.255.255.255'])
      const networks = localNetworks()
      for (const network of networks) targets.add(network.broadcast)
      const message = buildDiscoveryRequest(networks[0]?.address ?? '0.0.0.0')
      for (const target of targets) {
        sender.send(message, APP_DISCOVERY_PORT, target, () => undefined)
      }
    }

    for (const port of ports) {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      sockets.push(socket)
      socket.on('message', onMessage)
      socket.once('error', () => {
        // Port busy or not permitted: keep going with the other listeners.
        const failedToBind = !isListening(socket)
        try {
          socket.close()
        } catch {
          // already closed
        }
        if (failedToBind) onBound()
      })
      socket.bind(port, () => {
        boundCount += 1
        onBound()
      })
    }

    timer = setTimeout(() => finish(null), timeoutMs)
  })
}
