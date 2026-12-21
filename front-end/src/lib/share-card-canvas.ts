"use client"

/**
 * Pure client-side HTML5 Canvas high-DPI (1200×630) PNG card exporter for PLG viral sharing
 * on Zalo, Facebook Groups, F319, and Telegram — zero external dependencies, instant download.
 */

export interface ShareCardMetric {
  label: string
  value: string
  tone?: "default" | "gain" | "loss" | "mineral" | "teal"
}

export interface ShareCardSpec {
  filename: string
  kicker: string
  title: string
  subtitle: string
  headlineLabel: string
  headlineValue: string
  headlineTone?: "default" | "gain" | "loss" | "mineral" | "teal"
  subHeadline?: string
  metrics: ShareCardMetric[]
  footerLeft: string
  footerRight: string
}

const TONE_HEX: Record<NonNullable<ShareCardMetric["tone"]>, string> = {
  default: "#edf2f7",
  gain: "#34d399",
  loss: "#f87171",
  mineral: "#38bdf8",
  teal: "#2dd4bf",
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out}…`
}

export function downloadInstitutionalSharePng(spec: ShareCardSpec): boolean {
  if (typeof document === "undefined") return false

  const W = 1200
  const H = 630
  const scale = 2
  const canvas = document.createElement("canvas")
  canvas.width = W * scale
  canvas.height = H * scale
  const ctx = canvas.getContext("2d")
  if (!ctx) return false

  ctx.scale(scale, scale)

  // Background — AIInvest Obsidian Slate
  ctx.fillStyle = "#0b0e14"
  ctx.fillRect(0, 0, W, H)

  // Subtle ambient mineral/teal edge glows
  const g1 = ctx.createRadialGradient(W * 0.88, H * 0.14, 10, W * 0.88, H * 0.14, 380)
  g1.addColorStop(0, "rgba(56, 189, 248, 0.16)")
  g1.addColorStop(1, "rgba(56, 189, 248, 0)")
  ctx.fillStyle = g1
  ctx.fillRect(0, 0, W, H)

  const g2 = ctx.createRadialGradient(W * 0.12, H * 0.9, 10, W * 0.12, H * 0.9, 340)
  g2.addColorStop(0, "rgba(45, 212, 191, 0.11)")
  g2.addColorStop(1, "rgba(45, 212, 191, 0)")
  ctx.fillStyle = g2
  ctx.fillRect(0, 0, W, H)

  // Outer crisp hairline frame
  drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 14)
  ctx.fillStyle = "#11161f"
  ctx.fill()
  ctx.strokeStyle = "#253042"
  ctx.lineWidth = 1.5
  ctx.stroke()

  const sans = '"Be Vietnam Pro", system-ui, -apple-system, sans-serif'
  const mono = '"JetBrains Mono", ui-monospace, monospace'

  // Top Header Strip
  drawRoundedRect(ctx, 56, 54, 38, 38, 9)
  const logoGrad = ctx.createLinearGradient(56, 54, 94, 92)
  logoGrad.addColorStop(0, "#38bdf8")
  logoGrad.addColorStop(1, "#34d399")
  ctx.fillStyle = logoGrad
  ctx.fill()

  ctx.fillStyle = "#06090f"
  ctx.font = `700 18px ${sans}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText("AI", 75, 74)

  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  ctx.fillStyle = "#edf2f7"
  ctx.font = `700 21px ${sans}`
  ctx.fillText("AIInvest Việt Nam", 108, 79)

  ctx.fillStyle = "#768699"
  ctx.font = `500 15px ${mono}`
  ctx.textAlign = "right"
  ctx.fillText(spec.kicker, W - 56, 78)

  // Hairline under header
  ctx.beginPath()
  ctx.moveTo(56, 112)
  ctx.lineTo(W - 56, 112)
  ctx.strokeStyle = "#202938"
  ctx.lineWidth = 1
  ctx.stroke()

  // Main Hero Row (Left: Title/Subtitle, Right: Headline KPI)
  ctx.textAlign = "left"
  ctx.fillStyle = "#ffffff"
  ctx.font = `700 44px ${sans}`
  ctx.fillText(fitText(ctx, spec.title, 660), 56, 186)

  ctx.fillStyle = "#9aa8b8"
  ctx.font = `500 20px ${sans}`
  ctx.fillText(fitText(ctx, spec.subtitle, 660), 56, 224)

  // Headline KPI Right
  ctx.textAlign = "right"
  ctx.fillStyle = "#768699"
  ctx.font = `600 13px ${sans}`
  ctx.fillText(spec.headlineLabel.toUpperCase(), W - 56, 152)

  ctx.fillStyle = TONE_HEX[spec.headlineTone ?? "default"]
  ctx.font = `700 50px ${mono}`
  ctx.fillText(spec.headlineValue, W - 56, 206)

  if (spec.subHeadline) {
    ctx.fillStyle = "#c2cedb"
    ctx.font = `500 16px ${mono}`
    ctx.fillText(spec.subHeadline, W - 56, 236)
  }

  // Metrics Grid (up to 4 cards in a clean hairline band)
  const cols = Math.min(4, Math.max(1, spec.metrics.length))
  const gridX = 56
  const gridY = 286
  const gridW = W - 112
  const gridH = 192
  const gap = 14
  const cellW = (gridW - gap * (cols - 1)) / cols

  spec.metrics.slice(0, 4).forEach((m, idx) => {
    const cx = gridX + idx * (cellW + gap)
    drawRoundedRect(ctx, cx, gridY, cellW, gridH, 10)
    ctx.fillStyle = "#171d28"
    ctx.fill()
    ctx.strokeStyle = "#253042"
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.textAlign = "left"
    ctx.fillStyle = "#8c9bae"
    ctx.font = `600 13px ${sans}`
    ctx.fillText(fitText(ctx, m.label.toUpperCase(), cellW - 36), cx + 20, gridY + 46)

    ctx.fillStyle = TONE_HEX[m.tone ?? "default"]
    ctx.font = `700 30px ${mono}`
    ctx.fillText(fitText(ctx, m.value, cellW - 36), cx + 20, gridY + 114)
  })

  // Footer Attribution Strip
  ctx.beginPath()
  ctx.moveTo(56, 526)
  ctx.lineTo(W - 56, 526)
  ctx.strokeStyle = "#202938"
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.textAlign = "left"
  ctx.fillStyle = "#38bdf8"
  ctx.font = `600 16px ${mono}`
  ctx.fillText(spec.footerLeft, 56, 566)

  ctx.textAlign = "right"
  ctx.fillStyle = "#768699"
  ctx.font = `500 15px ${sans}`
  ctx.fillText(spec.footerRight, W - 56, 566)

  const link = document.createElement("a")
  link.download = spec.filename.endsWith(".png") ? spec.filename : `${spec.filename}.png`
  link.href = canvas.toDataURL("image/png")
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  return true
}
