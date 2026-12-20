import test from "node:test"
import assert from "node:assert/strict"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { createVnStockMcpServer } from "../dist/server.js"

function createMockFetch() {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), ua: init?.headers?.["User-Agent"] || init?.headers?.["user-agent"] })
    const u = String(url)

    const jsonResp = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      })

    if (u.endsWith("/screener/universe")) {
      return jsonResp({
        asOf: "2026-12-18",
        total: 3,
        stocks: [
          {
            symbol: "FPT",
            name: "CTCP FPT",
            exchange: "HOSE",
            sector: "TECHNOLOGY",
            industry: "Công nghệ và thông tin",
            price: 47050,
            changePercent: -1.47,
            volume: 8062600,
            marketCap: 88_723_485_838_400,
            pe: 9.62,
            pb: 2.32,
            roe: 26.02,
            de: 0.71,
            rsi: 54.3,
          },
          {
            symbol: "PTB",
            name: "CTCP Phú Tài",
            exchange: "HOSE",
            sector: "INDUSTRIALS",
            industry: "Gỗ & Đá ốp lát",
            price: 62500,
            changePercent: 1.8,
            volume: 420000,
            marketCap: 4_180_000_000_000,
            pe: 11.2,
            pb: 1.45,
            roe: 14.8,
            de: 0.62,
            rsi: 58.0,
          },
          {
            symbol: "VCB",
            name: "Ngân hàng TMCP Ngoại thương Việt Nam",
            exchange: "HOSE",
            sector: "BANK",
            industry: "Ngân hàng",
            price: 92000,
            changePercent: 0.55,
            volume: 1_900_000,
            marketCap: 514_000_000_000_000,
            pe: 15.1,
            pb: 2.75,
            roe: 19.6,
            de: 9.8,
            rsi: 51.2,
          },
        ],
      })
    }

    if (u.includes("/stock/FPT/profile")) {
      return jsonResp({ symbol: "FPT", name: "CTCP FPT", exchange: "HOSE", sector: "TECHNOLOGY" })
    }
    if (u.includes("/stock/FPT/quote")) {
      return jsonResp({ symbol: "FPT", price: 47050, changePercent: -1.47, volume: 8062600, asOf: "2026-12-18" })
    }
    if (u.includes("/stock/FPT/fundamentals")) {
      return jsonResp({
        income_statement: { period: "2026-09-30", revenue: 13_823_172_315_922, net_income: 2_729_313_537_249 },
        balance_sheet: { period: "2026-09-30", total_assets: 75_329_492_718_303, total_equity: 44_039_381_339_841 },
        cash_flow: { period: "2026-09-30", CFO: 2_097_643_895_402 },
      })
    }
    if (u.includes("/stock/FPT/factor-scores")) {
      return jsonResp({ factor_scores: { total_factor_score: 50.1, factor_percentile: 50, growth_score: 68.5, value_score: 57.9 } })
    }
    if (u.includes("/stock/PTB/factor-scores")) {
      return jsonResp({ factor_scores: { total_factor_score: 64.2, factor_percentile: 78 } })
    }
    if (u.includes("/stock/FPT/foreign-flow")) {
      return jsonResp({ foreign_flow: { net_foreign_qty: -100000, net_foreign_value: -2_500_000_000, foreign_ownership_pct: 22, room_foreign: 27 } })
    }
    if (u.includes("/stock/FPT/dividends")) {
      return jsonResp({ dividends: [{ exDate: "2026-11-27", value: 1000, note: "Đợt 1 2026" }] })
    }
    if (u.includes("/stock/RATE/")) {
      return jsonResp({ error: "Too Many Requests" }, 429)
    }
    if (u.includes("/stock/ZZZZZ/profile")) {
      return jsonResp({ symbol: "ZZZZZ", name: "ZZZZZ", industry: "HOSE" })
    }
    if (u.includes("/market/indices")) {
      return jsonResp([{ symbol: "VNINDEX", value: 1649.74, changePct: -1.28 }])
    }
    if (u.includes("/market/sector-strength")) {
      return jsonResp({ sectors: [{ name: "Công nghệ", return1m: 6.4, return1w: 1.9, stockCount: 12 }] })
    }
    if (u.includes("/workspace/agent/portfolio")) {
      return jsonResp({ summary: { nav: 1_012_084_011, totalReturnPct: 1.21, holdings: ["NAB", "CTG"] } })
    }
    if (u.includes("/arena/leaderboard")) {
      return jsonResp({
        asOf: "2026-12-20T08:28:53.492Z",
        aiFund: { navVnd: 1_012_084_011, returnPct: 1.21, maxDrawdownPct: -2.87, totalTrades: 87, topSymbols: ["NAB", "CTG"] },
      })
    }

    return jsonResp({}, 404)
  }
  return { fetchImpl, calls }
}

test("MCP server exposes all 6 read-only HOSE tools and serves grounded Markdown with AIInvest attribution", async () => {
  const { fetchImpl, calls } = createMockFetch()
  const server = createVnStockMcpServer({
    apiBase: "https://aiinvest.cloud/api/v1",
    siteUrl: "https://aiinvest.cloud",
    fetchImpl,
  })

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: "test-mcp-client", version: "1.0.0" })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

  try {
    const listed = await client.listTools()
    const toolNames = listed.tools.map((t) => t.name).sort()
    assert.deepEqual(toolNames, [
      "compare_hose_stocks",
      "get_ai_fund_benchmark",
      "get_hose_sector_strength",
      "get_hose_stock_overview",
      "screen_hose_stocks",
      "search_hose_stocks",
    ])

    // 1. Stock overview
    const fptRes = await client.callTool({ name: "get_hose_stock_overview", arguments: { symbol: "fpt" } })
    assert.notEqual(fptRes.isError, true)
    const fptText = fptRes.content[0].text
    assert.match(fptText, /# FPT — CTCP FPT \(HOSE\)/)
    assert.match(fptText, /47,050 VND/)
    assert.match(fptText, /50\.1/)
    assert.match(fptText, /https:\/\/aiinvest\.cloud\/stock\/FPT/)

    // Verify AIInvest-MCP User-Agent is attached
    assert.ok(calls.some((c) => String(c.ua || "").startsWith("AIInvest-MCP/")))

    // 2. Screener
    const screenRes = await client.callTool({
      name: "screen_hose_stocks",
      arguments: { peMax: 12, roeMin: 14, sortBy: "roe" },
    })
    assert.notEqual(screenRes.isError, true)
    assert.match(screenRes.content[0].text, /\*\*FPT\*\*/)
    assert.match(screenRes.content[0].text, /\*\*PTB\*\*/)
    assert.doesNotMatch(screenRes.content[0].text, /\*\*VCB\*\*/)

    // 3. Compare
    const cmpRes = await client.callTool({
      name: "compare_hose_stocks",
      arguments: { symbols: ["FPT", "PTB"] },
    })
    assert.notEqual(cmpRes.isError, true)
    assert.match(cmpRes.content[0].text, /50\.1/)
    assert.match(cmpRes.content[0].text, /64\.2/)

    // 4. Sector strength
    const secRes = await client.callTool({ name: "get_hose_sector_strength", arguments: {} })
    assert.notEqual(secRes.isError, true)
    assert.match(secRes.content[0].text, /VNINDEX/)
    assert.match(secRes.content[0].text, /Công nghệ/)

    // 5. 12 AI Agents benchmark
    const aiRes = await client.callTool({ name: "get_ai_fund_benchmark", arguments: { period: "all" } })
    assert.notEqual(aiRes.isError, true)
    assert.match(aiRes.content[0].text, /\+1\.21%/)
    assert.match(aiRes.content[0].text, /\[NAB\]\(https:\/\/aiinvest\.cloud\/stock\/NAB\)/)

    // 6. Search Vietnamese company name
    const searchRes = await client.callTool({ name: "search_hose_stocks", arguments: { query: "Phú Tài" } })
    assert.notEqual(searchRes.isError, true)
    assert.match(searchRes.content[0].text, /\*\*PTB\*\*/)

    // Adversarial: unknown ticker fails cleanly
    const unknownRes = await client.callTool({ name: "get_hose_stock_overview", arguments: { symbol: "ZZZZZ" } })
    assert.equal(unknownRes.isError, true)
    assert.match(unknownRes.content[0].text, /was not found on HOSE/)

    // Adversarial: invalid ticker fails cleanly
    const badRes = await client.callTool({ name: "get_hose_stock_overview", arguments: { symbol: "A/B" } })
    assert.equal(badRes.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})
