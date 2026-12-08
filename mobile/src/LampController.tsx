import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import type { LampAction } from './lamp/commands'
import { isNativeApp, lamp, type LampConfig, type LampResult, type ProtocolVersion } from './lamp/tuya'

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

export function LampController() {
  const [screen, setScreen] = useState<Screen>('home')
  const [mode, setMode] = useState<Mode>('white')
  const [isOn, setIsOn] = useState(true)
  const [connection, setConnection] = useState<Connection>('checking')
  const [isSending, setIsSending] = useState(false)
  const [brightness, setBrightness] = useState(78)
  const [temperature, setTemperature] = useState(56)
  const [hue, setHue] = useState(222)
  const [saturation, setSaturation] = useState(82)
  const [activeScene, setActiveScene] = useState('focus')
  const [activeEffect, setActiveEffect] = useState('breathe')
  const [effectSpeed, setEffectSpeed] = useState(42)

  const [lastError, setLastError] = useState('')

  const applyResult = useCallback((result: LampResult) => {
    if (result.ok) {
      setConnection('connected')
      setLastError('')
      if (typeof result.isOn === 'boolean') setIsOn(result.isOn)
    } else {
      setConnection(result.configured ? 'offline' : 'setup')
      setLastError(result.message)
    }
    return result.ok
  }, [])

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
    return applyResult(await lamp.status())
  }, [applyResult])

  useEffect(() => {
    let active = true
    lamp.status().then((result) => {
      if (active) applyResult(result)
    })
    return () => {
      active = false
    }
  }, [applyResult])

  const selectedColor = useMemo(() => `hsl(${hue} ${saturation}% 52%)`, [hue, saturation])

  const togglePower = async () => {
    const next = !isOn
    setIsOn(next)
    await sendCommand({ action: 'power', value: next })
  }

  const applyWhite = () =>
    sendCommand({ action: 'white', brightness, temperature })

  const applyColor = () =>
    sendCommand({ action: 'color', brightness, hue, saturation })

  const selectScene = (scene: (typeof scenes)[number]) => {
    setActiveScene(scene.id)
    setIsOn(true)
    if (scene.mode === 'white') {
      setTemperature(scene.temperature)
      void sendCommand({ action: 'white', brightness, temperature: scene.temperature })
    } else {
      setHue(scene.hue)
      setSaturation(82)
      void sendCommand({ action: 'color', brightness, hue: scene.hue, saturation: 82 })
    }
  }

  const selectEffect = (effect: (typeof effects)[number]) => {
    setActiveEffect(effect.id)
    setIsOn(true)
    void sendCommand({ action: 'effect', effect: effect.id, speed: effectSpeed })
  }

  const screenTitle = screen === 'customize' ? 'Light studio' : 'Settings'

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#090b0f] text-white">
      <div className="ambient-orb ambient-orb-one" />
      <div className="ambient-orb ambient-orb-two" />
      <div className="relative mx-auto flex min-h-dvh w-full max-w-[540px] flex-col px-5 pb-7 pt-5 sm:px-7 sm:pt-7">
        {screen === 'home' ? (
          <>
            <header className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-white/35">My home</p>
                <h1 className="mt-1 text-[28px] font-semibold tracking-[-0.04em]">Lampada</h1>
              </div>
              <div className="status-pill" data-status={connection}>
                <span className="status-dot" />
                <span>{statusCopy[connection]}</span>
              </div>
            </header>

            <section className="flex flex-1 flex-col items-center justify-center py-10">
              <div className={`lamp-aura ${isOn ? 'is-on' : ''}`} style={{ '--lamp-color': selectedColor } as CSSProperties}>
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
              <p className="mt-1 text-center text-xs text-white/30">{brightness}% brightness</p>
            </section>

            <nav className="grid grid-cols-2 gap-3" aria-label="Lamp controls">
              <button type="button" className="home-action primary" onClick={() => setScreen('customize')}>
                <span className="action-icon"><SlidersIcon className="h-5 w-5" /></span>
                <span>
                  <strong>Customize</strong>
                  <small>Color, scenes & effects</small>
                </span>
              </button>
              <button type="button" className="home-action" onClick={() => setScreen('settings')}>
                <span className="action-icon"><GearIcon className="h-5 w-5" /></span>
                <span>
                  <strong>Settings</strong>
                  <small>Device & connection</small>
                </span>
              </button>
            </nav>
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

                <div className="mt-7 flex-1">
                  {mode === 'white' && (
                    <section className="control-panel" aria-labelledby="white-title">
                      <div>
                        <p className="eyebrow">White spectrum</p>
                        <h2 id="white-title">Find your perfect white</h2>
                        <p>Move from warm candlelight to crisp daylight.</p>
                      </div>
                      <div className="temperature-arc">
                        <div className="temp-center">
                          <span>{temperature < 35 ? 'Warm' : temperature > 68 ? 'Cool' : 'Natural'}</span>
                          <strong>{2200 + Math.round(temperature * 43)}K</strong>
                        </div>
                      </div>
                      <ControlRange label="Temperature" value={temperature} onChange={setTemperature} start="Warm" end="Cool" />
                      <ControlRange label="Brightness" value={brightness} onChange={setBrightness} start="Dim" end={`${brightness}%`} />
                      <button type="button" className="apply-button" onClick={applyWhite} disabled={isSending}>Apply white</button>
                    </section>
                  )}

                  {mode === 'color' && (
                    <section className="control-panel" aria-labelledby="color-title">
                      <div>
                        <p className="eyebrow">Full color</p>
                        <h2 id="color-title">Set the mood</h2>
                        <p>Choose any hue, then tune its intensity.</p>
                      </div>
                      <label className="color-wheel" style={{ '--selected-color': selectedColor } as CSSProperties}>
                        <input
                          aria-label="Select hue"
                          type="range"
                          min="0"
                          max="360"
                          value={hue}
                          onChange={(event) => setHue(Number(event.target.value))}
                        />
                        <span className="color-core" />
                      </label>
                      <ControlRange label="Saturation" value={saturation} onChange={setSaturation} start="Soft" end={`${saturation}%`} />
                      <ControlRange label="Brightness" value={brightness} onChange={setBrightness} start="Dim" end={`${brightness}%`} />
                      <button
                        type="button"
                        className="apply-button"
                        style={{ '--accent': selectedColor } as CSSProperties}
                        onClick={applyColor}
                        disabled={isSending}
                      >
                        Apply color
                      </button>
                    </section>
                  )}

                  {mode === 'scenes' && (
                    <section aria-labelledby="scenes-title">
                      <p className="eyebrow">Curated presets</p>
                      <h2 id="scenes-title" className="section-title">Choose a scene</h2>
                      <p className="section-copy">One tap sets the color and brightness for the moment.</p>
                      <div className="mt-6 grid grid-cols-2 gap-3">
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
                      </div>
                    </section>
                  )}

                  {mode === 'effects' && (
                    <section aria-labelledby="effects-title">
                      <p className="eyebrow">Dynamic light</p>
                      <h2 id="effects-title" className="section-title">Add some movement</h2>
                      <p className="section-copy">Effects depend on the scene support in your bulb firmware.</p>
                      <div className="mt-6 space-y-3">
                        {effects.map((effect) => (
                          <button
                            key={effect.id}
                            type="button"
                            className={`effect-card ${activeEffect === effect.id ? 'active' : ''}`}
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
                      <div className="control-panel mt-4">
                        <ControlRange label="Effect speed" value={effectSpeed} onChange={setEffectSpeed} start="Slow" end="Fast" />
                        <button
                          type="button"
                          className="apply-button"
                          onClick={() => void sendCommand({ action: 'effect', effect: activeEffect, speed: effectSpeed })}
                          disabled={isSending}
                        >
                          Apply effect
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              </div>
            ) : (
              <Settings connection={connection} lastError={lastError} onCheck={checkConnection} />
            )}
          </>
        )}
      </div>
    </main>
  )
}

function ControlRange({
  label,
  value,
  onChange,
  start,
  end,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  start: string
  end: string
}) {
  return (
    <label className="range-control">
      <span className="flex items-center justify-between">
        <strong>{label}</strong>
        <span>{end}</span>
      </span>
      <input type="range" min="1" max="100" value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="flex justify-between text-[10px] uppercase tracking-[0.14em] text-white/25">
        <span>{start}</span><span>Max</span>
      </span>
    </label>
  )
}

function Settings({
  connection,
  lastError,
  onCheck,
}: {
  connection: Connection
  lastError: string
  onCheck: () => Promise<boolean>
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
        <div className="device-glyph"><PowerIcon className="h-7 w-7" /></div>
        <div className="flex-1">
          <h2 id="settings-title">Lampada</h2>
          <p>{statusCopy[connection]}</p>
        </div>
        <span className="status-dot" data-status={connection} />
      </div>
      {lastError && connection !== 'connected' && (
        <p className="form-message" data-kind="error">{lastError}</p>
      )}

      <form className="settings-card mt-4" onSubmit={save}>
        <p className="eyebrow">Local connection</p>
        <h3>Your Tuya bulb</h3>
        <p>
          The app talks to the bulb directly over your Wi-Fi. The phone must be on the same network as the lamp.
          The local key is stored only on this device.
        </p>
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
        <p className="eyebrow">Data points</p>
        <h3>Bulb mapping</h3>
        <dl className="mt-5 space-y-3">
          <SettingRow term="Power DPS" value="20" />
          <SettingRow term="Mode DPS" value="21" />
          <SettingRow term="Color DPS" value="24" />
          <SettingRow term="Scene DPS" value="25" />
          <SettingRow term="Running as" value={isNativeApp ? 'Android app' : 'Browser preview (simulated lamp)'} />
        </dl>
      </div>

      <button type="button" className="secondary-button mt-4" onClick={check} disabled={busy}>Check connection again</button>
    </section>
  )
}

function SettingRow({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-t border-white/[0.06] pt-3 first:border-0 first:pt-0">
      <dt className="text-sm text-white/40">{term}</dt>
      <dd className="text-sm font-medium text-white/80">{value}</dd>
    </div>
  )
}
