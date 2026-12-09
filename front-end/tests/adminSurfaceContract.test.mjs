import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const feRoot = path.resolve(__dirname, "..")

function readAdminFile(relPath) {
  return fs.readFileSync(path.join(feRoot, relPath), "utf8")
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      srv.close((err) => (err ? reject(err) : resolve(port)))
    })
    srv.on("error", reject)
  })
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
}

test("L1/L2: Admin frontend enforces zero WebStorage, Cobalt-White tokens, press-hold guard, and WCAG table twins", () => {
  const adminFiles = [
    "src/lib/api/admin.ts",
    "src/components/admin/AdminPrimitives.tsx",
    "src/components/admin/CobaltSelect.tsx",
    "src/components/admin/AdminCharts.tsx",
    "src/components/admin/CobaltCalendarPicker.tsx",
    "src/components/admin/ExecutiveOverviewModule.tsx",
    "src/components/admin/TokenManagementModule.tsx",
    "src/components/admin/OrderBookAnalyticsModule.tsx",
    "src/components/admin/AdminAuthGate.tsx",
    "src/components/admin/AdminCommandCenter.tsx",
    "src/components/admin/UserManagementModule.tsx",
    "src/components/admin/Quant12AgentsModule.tsx",
    "src/components/admin/RevenueBillingModule.tsx",
    "src/components/admin/RevenueFinOpsCharts.tsx",
    "src/app/(admin)/admin/layout.tsx",
    "src/app/(admin)/admin/page.tsx",
  ]

  for (const rel of adminFiles) {
    const codeOnly = stripComments(readAdminFile(rel))
    assert.equal(
      /\b(localStorage|sessionStorage)\b/.test(codeOnly),
      false,
      `${rel} must never store admin tokens or state in localStorage/sessionStorage`,
    )
    assert.equal(
      /dangerouslySetInnerHTML/.test(codeOnly),
      false,
      `${rel} must never use dangerouslySetInnerHTML`,
    )
    if (rel.endsWith(".tsx")) {
      assert.equal(
        /<select\b/.test(codeOnly),
        false,
        `${rel} must use custom CobaltSelect / CobaltAccountSelector instead of native OS <select>`,
      )
    }
  }

  const layoutSrc = readAdminFile("src/app/(admin)/admin/layout.tsx")
  assert.match(layoutSrc, /index:\s*false/)
  assert.match(layoutSrc, /follow:\s*false/)

  const primitivesSrc = readAdminFile("src/components/admin/AdminPrimitives.tsx")
  assert.match(primitivesSrc, /HOLD_MS\s*=\s*1400/, "Destructive actions require 1.4s press-and-hold guard")
  assert.match(primitivesSrc, /#1E56D9/, "Institutional Cobalt accent must be active")

  const chartsSrc = readAdminFile("src/components/admin/AdminCharts.tsx")
  for (const hex of ["#1E56D9", "#0E856F", "#C96A16", "#7E3AF2", "#C43658", "#0082A6"]) {
    assert.ok(chartsSrc.includes(hex), `Validated Cobalt-led palette must include ${hex}`)
  }
  assert.match(chartsSrc, /className="sr-only"/, "Every chart family must provide an accessible sr-only table twin")

  // Guard against multi-span 0123456789 odometer DOM pollution
  assert.equal(
    primitivesSrc.includes("0123456789"),
    false,
    "OdometerValue must render a single formatted text node without 0123456789 span stacks",
  )

  // Guard User Management purity & 35-day Online Activity Heatmap
  const usersSrc = readAdminFile("src/components/admin/UserManagementModule.tsx")
  assert.equal(
    usersSrc.includes("Tổng Số Dư Tiền Mặt Cấp Phát"),
    false,
    "UserManagementModule main KPI strip must remain strictly dedicated to user identity and activity",
  )
  assert.match(usersSrc, /Bản Đồ Nhiệt Thời Gian Online/, "UserManagementModule must render per-user daily online heatmap")

  // Guard Token Intensity Heatmap & Order Size Tier Distribution
  const tokensSrc = readAdminFile("src/components/admin/TokenManagementModule.tsx")
  assert.match(tokensSrc, /TokenConsumptionHeatmapPanel/, "TokenManagementModule must render 2D Token Intensity Heatmap")
  assert.equal(
    tokensSrc.includes("Nhịp Độ 24 Giờ (ICT)"),
    false,
    "Broken 24h spike bar chart must be replaced by TokenConsumptionHeatmapPanel",
  )

  const ordersSrc = readAdminFile("src/components/admin/OrderBookAnalyticsModule.tsx")
  assert.match(ordersSrc, /OrderSizeTierChart/, "OrderBookAnalyticsModule must render Order Size Tier Distribution chart")
  assert.match(ordersSrc, /CobaltAccountSelector/, "OrderBookAnalyticsModule must use scalable searchable CobaltAccountSelector")
  assert.match(ordersSrc, /initialUserId = "BOT_DEFAULT"/, "OrderBookAnalyticsModule must default to BotAI account")

  // Guard Revenue & Billing FinOps module (Alt+9): CFO SVG charts, validated palette, WCAG table twins, HoldToConfirmButton, AA palette
  const revenueSrc = readAdminFile("src/components/admin/RevenueBillingModule.tsx")
  const finOpsChartsSrc = readAdminFile("src/components/admin/RevenueFinOpsCharts.tsx")
  assert.match(revenueSrc, /ExecutiveFinOpsRibbon/, "RevenueBillingModule must render ExecutiveFinOpsRibbon")
  assert.match(revenueSrc, /RevenueCogsMarginSvgChart/, "RevenueBillingModule must render RevenueCogsMarginSvgChart")
  assert.match(revenueSrc, /MrrBridgeWaterfallSvg/, "RevenueBillingModule must render MrrBridgeWaterfallSvg")
  assert.match(revenueSrc, /PaywallConversionFunnelSvg/, "RevenueBillingModule must render PaywallConversionFunnelSvg")
  assert.match(revenueSrc, /HoldToConfirmButton/, "RevenueBillingModule destructive refunds must use HoldToConfirmButton")
  assert.match(finOpsChartsSrc, /className="sr-only"/, "RevenueFinOpsCharts must provide sr-only WCAG table twins")
  for (const hex of ["#1E56D9", "#0E856F", "#C96A16", "#7E3AF2", "#C43658"]) {
    assert.ok(finOpsChartsSrc.includes(hex), `RevenueFinOpsCharts validated palette must include ${hex}`)
  }
  assert.equal(
    revenueSrc.includes("#0D9488") || finOpsChartsSrc.includes("#0D9488"),
    false,
    "Revenue FinOps surfaces must use WCAG-AA #0E856F instead of #0D9488",
  )
})

test("L3: Built Next.js standalone server renders /admin with noindex robots and Zero-Trust gate", async () => {
  const candidateServers = [
    path.join(feRoot, ".next", "standalone", "front-end", "server.js"),
    path.join(feRoot, ".next", "standalone", "server.js"),
  ]
  const serverEntry = candidateServers.find((p) => fs.existsSync(p))
  assert.ok(serverEntry, "Expected Next.js standalone server.js from next build")

  const port = await getFreePort()
  const child = spawn(process.execPath, [serverEntry], {
    cwd: path.dirname(serverEntry),
    env: { ...process.env, PORT: String(port), HOSTNAME: "127.0.0.1", NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  })

  try {
    let html = ""
    let status = 0
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/admin`)
        status = res.status
        html = await res.text()
        if (status === 200) break
      } catch {
        await new Promise((r) => setTimeout(r, 200))
      }
    }

    assert.equal(status, 200, "GET /admin on standalone Next.js server must return HTTP 200")
    assert.match(html, /noindex/i, "/admin HTML must include noindex robots directive")
    assert.match(html, /Zero-Trust Control Plane|Sovereign Admin/i, "/admin SSR payload must render Control Plane shell")
  } finally {
    child.kill()
  }
})
