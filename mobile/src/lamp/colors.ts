// Color helpers for previews on screen.

export function hsvToRgb(hue: number, saturation: number, value: number): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 60
  const s = Math.min(1, Math.max(0, saturation / 100))
  const v = Math.min(1, Math.max(0, value / 100))
  const c = v * s
  const x = c * (1 - Math.abs((h % 2) - 1))
  const m = v - c
  const [r, g, b] =
    h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

export function hsvCss(hue: number, saturation: number, value = 100) {
  const [r, g, b] = hsvToRgb(hue, saturation, value)
  return `rgb(${r} ${g} ${b})`
}

type Rgb = [number, number, number]

const WHITE_STOPS: [number, Rgb][] = [
  [0, [255, 196, 120]], // warm
  [0.5, [255, 241, 222]], // neutral
  [1, [226, 240, 255]], // cool
]

/** Approximate on-screen color of a white temperature (0 = warmest, 100 = coolest). */
export function whiteCss(temperature: number) {
  const t = Math.min(1, Math.max(0, temperature / 100))
  for (let i = 1; i < WHITE_STOPS.length; i++) {
    const [t1, c1] = WHITE_STOPS[i]
    const [t0, c0] = WHITE_STOPS[i - 1]
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0)
      const mix = c0.map((v, j) => Math.round(v + (c1[j] - v) * k))
      return `rgb(${mix[0]} ${mix[1]} ${mix[2]})`
    }
  }
  return 'rgb(226 240 255)'
}
