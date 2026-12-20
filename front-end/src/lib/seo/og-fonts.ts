import { readFile } from "node:fs/promises"
import path from "node:path"

export interface OgFontSpec {
  name: string
  data: Buffer
  weight: 500 | 700
  style: "normal"
}

let cachedFonts: Promise<OgFontSpec[]> | null = null

async function loadFontsInternal(): Promise<OgFontSpec[]> {
  try {
    const fontsDir = path.join(process.cwd(), "public", "fonts")
    const [medium, bold] = await Promise.all([
      readFile(path.join(fontsDir, "BeVietnamPro-Medium.ttf")),
      readFile(path.join(fontsDir, "BeVietnamPro-Bold.ttf")),
    ])
    return [
      { name: "Be Vietnam Pro", data: medium, weight: 500, style: "normal" },
      { name: "Be Vietnam Pro", data: bold, weight: 700, style: "normal" },
    ]
  } catch {
    return []
  }
}

export function loadVietnameseOgFonts(): Promise<OgFontSpec[]> {
  if (!cachedFonts) {
    cachedFonts = loadFontsInternal()
  }
  return cachedFonts
}
