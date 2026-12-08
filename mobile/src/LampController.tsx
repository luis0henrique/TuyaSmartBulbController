import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { App } from '@capacitor/app'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { BulbIcon, ColorWheel, ContrastIcon, LevelSlider, SpeedIcon, SunIcon, WhiteDial } from './components/Dials'
import { hsvCss } from './lamp/colors'
import type { LampAction, LampState } from './lamp/commands'
import { createLiveSender, isNativeApp, lamp, type LampConfig, type LampResult, type ProtocolVersion } from './lamp/tuya'

type Screen = 'home' | 'customize' | 'settings'
type Mode = 'white' | 'color' | 'scenes' | 'effects'
type Connection = 'checking' | 'connected' | 'offline' | 'setup'

type IconProps = { className?: string }

function PowerIcon({ className = '' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2v10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M7.2 5.8a8 8 0 1 0 9.6 0"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

function SlidersIcon({ className = '' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="16" cy="7" r="2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="8" cy="17" r="2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

function GearIcon({ className = '' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9.5 3.6h5l.6 2.1 1.4.8 2.1-.6 2.5 4.2-1.6 1.5v1.7l1.6 1.5-2.5 4.3-2.1-.7-1.4.8-.6 2.2h-5l-.6-2.2-1.4-.8-2.1.7-2.5-4.3 1.6-1.5v-1.7L2.9 10l2.5-4.2 2.1.6 1.4-.8.6-2.1Z"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.5" r="3" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  )
}

function ArrowIcon({ className = '' }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m15 5-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const tabs: { id: Mode; label: string }[] = [
  { id: 'white', label: 'White' },
  { id: 'color', label: 'Color' },
  { id: 'scenes', label: 'Scenes' },
  { id: 'effects', label: 'Effects' },
]

const scenes = [
  { id: 'focus', name: 'Focus', note: 'Clear & bright', colors: ['#f4f5ff', '#b9cbff'], mode: 'white', temperature: 58 },
  { id: 'sunset', name: 'Sunset', note: 'Warm & soft', colors: ['#ffbe61', '#ff6e57'], mode: 'color', hue: 18 },
  { id: 'ocean', name: 'Ocean', note: 'Deep & calm', colors: ['#32d6c4', '#3975ff'], mode: 'color', hue: 196 },
  { id: 'night', name: 'Night', note: 'Low & restful', colors: ['#7569ff', '#202659'], mode: 'color', hue: 244 },
] as const

const effects = [
  { id: 'breathe', name: 'Breathe', note: 'A slow, gentle pulse', color: '#8d78ff' },
  { id: 'candle', name: 'Candle', note: 'A warm natural flicker', color: '#ffad55' },
  { id: 'prism', name: 'Prism', note: 'Drift through the spectrum', color: '#48d8b3' },
] as const

const statusCopy: Record<Connection, string> = {
  checking: 'Checking lamp',
  connected: 'Lamp connected',
  offline: 'Lamp offline',
  setup: 'Setup required',
}

const HAPTICS_KEY = 'lampada.haptics'
const EXIT_WINDOW_MS = 2000

function readHapticsPreference() {
  try {
    return localStorage.getItem(HAPTICS_KEY) !== 'off'
  } catch {
    return true
  }
}

function writeHapticsPreference(enabled: boolean) {
  try {
    localStorage.setItem(HAPTICS_KEY, enabled ? 'on' : 'off')
  } catch {
    // Storage unavailable: the choice lasts until the app closes.
  }
}

export function LampController() {
  const [screen, setScreen] = useState<Screen>('home')
  const [mode, setMode] = useState<Mode>('white')
  const [lightMode, setLightMode] = useState<string>('white')
  const [isOn, setIsOn] = useState(true)
  const [connection, setConnection] = useState<Connection>('checking')
  const [isSending, setIsSending] = useState(false)
  const [brightness, setBrightness] = useState(78)
  const [temperature, setTemperature] = useState(56)
  const [hue, setHue] = useState(222)
  const [saturation, setSaturation] = useState(82)
  const [colorBrightness, setColorBrightness] = useState(80)
  const [activeScene, setActiveScene] = useState('')
  const [activeEffect, setActiveEffect] = useState('breathe')
  const [effectSpeed, setEffectSpeed] = useState(42)
  const [lastError, setLastError] = useState('')
  const [haptics, setHaptics] = useState(readHapticsPreference)
  const [exitHint, setExitHint] = useState(false)

  const applyState = useCallback((state: LampState) => {
    if (state.isOn !== undefined) setIsOn(state.isOn)
    if (state.mode !== undefined) setLightMode(state.mode)
    if (state.brightness !== undefined) setBrightness(state.brightness)
    if (state.temperature !== undefined) setTemperature(state.temperature)
    if (state.hue !== undefined) setHue(state.hue)
    if (state.saturation !== undefined) setSaturation(state.saturation)
    if (state.colorBrightness !== undefined) setColorBrightness(state.colorBrightness)
  }, [])

  /** Updates the connection badge. Lamp state is only synced from status reads, not from command acks. */
  const applyResult = useCallback((result: LampResult) => {
    if (result.ok) {
      setConnection('connected')
      setLastError('')
    } else {
      setConnection(result.configured ? 'offline' : 'setup')
      setLastError(result.message)
    }
    return result.ok
  }, [])

  const live = useMemo(() => createLiveSender(applyResult), [applyResult])

  const sendCommand = useCallback(
    async (body: LampAction) => {
      setIsSending(true)
      try {
        return applyResult(await lamp.send(body))
      } finally {
        setIsSending(false)
      }
    },
    [applyResult],
  )

  const checkConnection = useCallback(async () => {
    setConnection('checking')
    const result = await lamp.status()
    if (result.ok) applyState(result.state)
    return applyResult(result)
  }, [applyResult, applyState])

  // Read the lamp's real state on start, and again whenever the app comes back to the foreground.
  useEffect(() => {
    let active = true
    lamp.status().then((result) => {
      if (!active) return
      if (result.ok) {
        applyState(result.state)
        if (result.state.mode === 'colour') setMode('color')
      }
      applyResult(result)
    })
    const resume = App.addListener('resume', () => {
      lamp.status().then((result) => {
        if (result.ok) applyState(result.state)
        applyResult(result)
      })
    })
    return () => {
      active = false
      void resume.then((handle) => handle.remove())
    }
  }, [applyResult, applyState])

  // Android back button: sub-screens go home; on home, press twice to exit.
  const screenRef = useRef(screen)
  screenRef.current = screen
  useEffect(() => {
    let lastPress = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const listener = App.addListener('backButton', () => {
      if (screenRef.current !== 'home') {
        setScreen('home')
        return
      }
      const now = Date.now()
      if (now - lastPress < EXIT_WINDOW_MS) {
        void App.exitApp()
        return
      }
      lastPress = now
      setExitHint(true)
      clearTimeout(timer)
      timer = setTimeout(() => setExitHint(false), EXIT_WINDOW_MS)
    })
    return () => {
      clearTimeout(timer)
      void listener.then((handle) => handle.remove())
    }
  }, [])

  const buzz = () => {
    if (!haptics) return
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined)
  }

  const togglePower = async () => {
    buzz()
    const next = !isOn
    setIsOn(next)
    await sendCommand({ action: 'power', value: next })
  }

  // Live controls: the UI updates immediately and the newest value is streamed to the lamp.
  const sendWhite = (next: { brightness?: number; temperature?: number }) => {
    const b = next.brightness ?? brightness
    const t = next.temperature ?? temperature
    setIsOn(true)
    setLightMode('white')
    setActiveScene('')
    live.send({ action: 'white', brightness: b, temperature: t })
  }

  const sendColor = (next: { hue?: number; saturation?: number; brightness?: number }) => {
    const h = next.hue ?? hue
    const s = next.saturation ?? saturation
    const b = next.brightness ?? colorBrightness
    setIsOn(true)
    setLightMode('colour')
    setActiveScene('')
    live.send({ action: 'color', brightness: b, hue: h, saturation: s })
  }

  const selectScene = (scene: (typeof scenes)[number]) => {
    setActiveScene(scene.id)
    setIsOn(true)
    if (scene.mode === 'white') {
      setTemperature(scene.temperature)
      setLightMode('white')
      void sendCommand({ action: 'white', brightness, temperature: scene.temperature })
    } else {
      setHue(scene.hue)
      setSaturation(82)
      setLightMode('colour')
      void sendCommand({ action: 'color', brightness: colorBrightness, hue: scene.hue, saturation: 82 })
    }
  }

  const selectEffect = (effect: (typeof effects)[number]) => {
    setActiveEffect(effect.id)
    setActiveScene('')
    setIsOn(true)
    setLightMode('scene')
    void sendCommand({ action: 'effect', effect: effect.id, speed: effectSpeed })
  }

  const changeEffectSpeed = (speed: number, final: boolean) => {
    setEffectSpeed(speed)
    if (final && lightMode === 'scene') live.send({ action: 'effect', effect: activeEffect, speed })
  }

  const toggleHaptics = (enabled: boolean) => {
    setHaptics(enabled)
    writeHapticsPreference(enabled)
    if (enabled) Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined)
  }

  // The power button follows the lamp's color in color mode (kept saturated so the white icon stays readable)
  // and uses the design's blue otherwise.
  const lampColor = lightMode === 'colour' ? `hsl(${hue} ${Math.max(saturation, 55)}% 52%)` : 'hsl(222 82% 52%)'
  const shownBrightness = lightMode === 'colour' ? colorBrightness : brightness
  const screenTitle = screen === 'customize' ? 'Light studio' : 'Settings'

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#090b0f] text-white">
      <div className="ambient-orb ambient-orb-one" />
      <div className="ambient-orb ambient-orb-two" />
      <div className="relative mx-auto flex min-h-dvh w-full max-w-[540px] flex-col px-5 pb-7 pt-5 sm:px-7 sm:pt-7">
        {screen === 'home' ? (
          <>
            <header className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/35">My home</p>
                <div className="status-pill mt-3" data-status={connection}>
                  <span className="status-dot" />
                  <span>{statusCopy[connection]}</span>
                </div>
              </div>
              <button type="button" className="settings-chip" onClick={() => setScreen('settings')}>
                <GearIcon className="h-4 w-4" />
                <span>Settings</span>
              </button>
            </header>

            <section className="flex flex-1 flex-col items-center justify-center py-8">
              <div className={`lamp-aura ${isOn ? 'is-on' : ''}`} style={{ '--lamp-color': lampColor } as CSSProperties}>
                <button
                  type="button"
                  className={`power-button ${isOn ? 'is-on' : ''}`}
                  onClick={togglePower}
                  disabled={isSending}
                  aria-label={isOn ? 'Turn lamp off' : 'Turn lamp on'}
                  aria-pressed={isOn}
                >
                  <PowerIcon className="h-[62px] w-[62px]" />
                </button>
              </div>
              <p className="mt-9 text-center text-[15px] font-medium text-white/65">
                {isSending ? 'Sending command…' : isOn ? 'Light is on' : 'Light is off'}
              </p>
              <p className="mt-1 text-center text-xs text-white/30">{shownBrightness}% brightness</p>

              <button type="button" className="customize-button mt-10" onClick={() => setScreen('customize')}>
                <span className="action-icon"><SlidersIcon className="h-5 w-5" /></span>
                <span className="text-left">
                  <strong>Customize</strong>
                  <small>Color, scenes & effects</small>
                </span>
              </button>
            </section>
          </>
        ) : (
          <>
            <header className="flex items-center gap-3">
              <button type="button" className="icon-button" onClick={() => setScreen('home')} aria-label="Back to lamp">
                <ArrowIcon className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/35">Lampada</p>
                <h1 className="truncate text-[25px] font-semibold tracking-[-0.035em]">{screenTitle}</h1>
              </div>
              <button
                type="button"
                className={`mini-power ${isOn ? 'is-on' : ''}`}
                onClick={togglePower}
                disabled={isSending}
                aria-label={isOn ? 'Turn lamp off' : 'Turn lamp on'}
              >
                <PowerIcon className="h-5 w-5" />
              </button>
            </header>

            {screen === 'customize' ? (
              <div className="mt-7 flex flex-1 flex-col">
                <div className="tab-list" role="tablist" aria-label="Light customization">
                  {tabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={mode === tab.id}
                      className={mode === tab.id ? 'active' : ''}
                      onClick={() => setMode(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="mt-8 flex-1">
                  {mode === 'white' && (
                    <section className="studio-panel" aria-label="White light">
                      <WhiteDial
                        temperature={temperature}
                        onChange={(value) => {
                          setTemperature(value)
                          sendWhite({ temperature: value })
                        }}
                      />
                      <LevelSlider
                        icon={<SunIcon className="h-5 w-5" />}
                        label="Brightness"
                        value={brightness}
                        onChange={(value) => {
                          setBrightness(value)
                          sendWhite({ brightness: value })
                        }}
                      />
                    </section>
                  )}

                  {mode === 'color' && (
                    <section className="studio-panel" aria-label="Color light">
                      <ColorWheel
                        hue={hue}
                        saturation={saturation}
                        onChange={(value) => {
                          setHue(value)
                          sendColor({ hue: value })
                        }}
                      />
                      <div className="grid gap-1">
                        <LevelSlider
                          icon={<SunIcon className="h-5 w-5" />}
                          label="Brightness"
                          value={colorBrightness}
                          track={`linear-gradient(90deg, #1b1e26, ${hsvCss(hue, saturation)})`}
                          onChange={(value) => {
                            setColorBrightness(value)
                            sendColor({ brightness: value })
                          }}
                        />
                        <LevelSlider
                          icon={<ContrastIcon className="h-5 w-5" />}
                          label="Saturation"
                          value={saturation}
                          min={0}
                          track={`linear-gradient(90deg, #f4f4f6, ${hsvCss(hue, 100)})`}
                          onChange={(value) => {
                            setSaturation(value)
                            sendColor({ saturation: value })
                          }}
                        />
                      </div>
                    </section>
                  )}

                  {mode === 'scenes' && (
                    <section aria-label="Scenes" className="grid grid-cols-2 gap-3">
                      {scenes.map((scene) => (
                        <button
                          key={scene.id}
                          type="button"
                          className={`scene-card ${activeScene === scene.id ? 'active' : ''}`}
                          onClick={() => selectScene(scene)}
                        >
                          <span className="scene-swatch" style={{ background: `linear-gradient(135deg, ${scene.colors[0]}, ${scene.colors[1]})` }} />
                          <strong>{scene.name}</strong>
                          <small>{scene.note}</small>
                        </button>
                      ))}
                    </section>
                  )}

                  {mode === 'effects' && (
                    <section aria-label="Effects">
                      <div className="space-y-3">
                        {effects.map((effect) => (
                          <button
                            key={effect.id}
                            type="button"
                            className={`effect-card ${lightMode === 'scene' && activeEffect === effect.id ? 'active' : ''}`}
                            onClick={() => selectEffect(effect)}
                          >
                            <span className="effect-dot" style={{ backgroundColor: effect.color, boxShadow: `0 0 22px ${effect.color}` }} />
                            <span className="flex-1 text-left">
                              <strong>{effect.name}</strong>
                              <small>{effect.note}</small>
                            </span>
                            <span className="effect-bars"><i /><i /><i /></span>
                          </button>
                        ))}
                      </div>
                      <div className="mt-6">
                        <LevelSlider
                          icon={<SpeedIcon className="h-5 w-5" />}
                          label="Effect speed"
                          value={effectSpeed}
                          onChange={changeEffectSpeed}
                        />
                      </div>
                    </section>
                  )}
                </div>
              </div>
            ) : (
              <Settings
                connection={connection}
                lastError={lastError}
                onCheck={checkConnection}
                haptics={haptics}
                onHapticsChange={toggleHaptics}
              />
            )}
          </>
        )}
      </div>

      <div className={`exit-toast ${exitHint ? 'show' : ''}`} role="status" aria-live="polite">
        {exitHint ? 'Tap again to exit' : ''}
      </div>
    </main>
  )
}

function Settings({
  connection,
  lastError,
  onCheck,
  haptics,
  onHapticsChange,
}: {
  connection: Connection
  lastError: string
  onCheck: () => Promise<boolean>
  haptics: boolean
  onHapticsChange: (enabled: boolean) => void
}) {
  const [config, setConfig] = useState<LampConfig | null>(null)
  const [deviceId, setDeviceId] = useState('')
  const [ip, setIp] = useState('')
  const [version, setVersion] = useState<ProtocolVersion>('3.5')
  const [localKey, setLocalKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    lamp.getConfig().then((saved) => {
      setConfig(saved)
      setDeviceId(saved.deviceId)
      setIp(saved.ip)
      setVersion(saved.version)
    })
  }, [])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setMessage(null)
    const key = localKey.trim()
    if (!deviceId.trim() || !ip.trim()) {
      setMessage({ kind: 'error', text: 'Device ID and IP address are required.' })
      return
    }
    if (key && key.length !== 16) {
      setMessage({ kind: 'error', text: 'The local key must be exactly 16 characters.' })
      return
    }
    if (!key && !config?.hasKey) {
      setMessage({ kind: 'error', text: 'Enter the local key.' })
      return
    }
    setBusy(true)
    try {
      const saved = await lamp.saveConfig({ deviceId: deviceId.trim(), ip: ip.trim(), version, localKey: key || undefined })
      setConfig(saved)
      setLocalKey('')
      const ok = await onCheck()
      setMessage(ok ? { kind: 'ok', text: 'Saved. The lamp answered.' } : { kind: 'error', text: 'Saved, but the lamp did not answer.' })
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Could not save the settings.' })
    } finally {
      setBusy(false)
    }
  }

  const check = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await onCheck()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-8" aria-labelledby="settings-title">
      <div className="settings-status">
        <div className="device-glyph"><BulbIcon className="h-7 w-7" /></div>
        <div className="flex-1">
          <h2 id="settings-title">Lampada</h2>
          <p>{statusCopy[connection]}</p>
        </div>
        <span className="status-dot" data-status={connection} />
      </div>
      {lastError && connection !== 'connected' && connection !== 'checking' && (
        <p className="form-message" data-kind="error">{lastError}</p>
      )}

      <form className="settings-card mt-4" onSubmit={save}>
        <h3>Connection</h3>
        <p>Same Wi-Fi as the lamp. The key stays on this phone.</p>
        <div className="mt-5 grid gap-3">
          <label className="field">
            <span>Device ID</span>
            <input value={deviceId} onChange={(e) => setDeviceId(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="bf0123456789abcdef" />
          </label>
          <label className="field">
            <span>Local key</span>
            <input
              type="password"
              value={localKey}
              onChange={(e) => setLocalKey(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={config?.hasKey ? 'Saved (leave empty to keep)' : '16 characters'}
            />
          </label>
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <label className="field">
              <span>IP address</span>
              <input value={ip} onChange={(e) => setIp(e.target.value)} inputMode="decimal" placeholder="192.168.0.50" />
            </label>
            <label className="field">
              <span>Protocol</span>
              <select value={version} onChange={(e) => setVersion(e.target.value as ProtocolVersion)}>
                <option value="3.5">3.5</option>
                <option value="3.4">3.4</option>
                <option value="3.3">3.3</option>
              </select>
            </label>
          </div>
        </div>
        <button type="submit" className="apply-button mt-5" disabled={busy}>
          {busy ? 'Connecting…' : 'Save & connect'}
        </button>
        {message && <p className="form-message" data-kind={message.kind}>{message.text}</p>}
      </form>

      <div className="settings-card mt-4">
        <h3>Preferences</h3>
        <label className="toggle-row mt-4">
          <span>
            <strong>Haptic feedback</strong>
            <small>Vibrate when turning the lamp on or off</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="toggle"
            checked={haptics}
            onChange={(e) => onHapticsChange(e.target.checked)}
          />
        </label>
      </div>

      <button type="button" className="secondary-button mt-4" onClick={check} disabled={busy}>Check connection again</button>
      {!isNativeApp && <p className="mt-4 text-center text-[10px] text-white/25">Browser preview · simulated lamp</p>}
    </section>
  )
}
