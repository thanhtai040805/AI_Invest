# `@aiinvest/vn-stock-mcp` — Vietnam HOSE Stock Data MCP Server

Free, read-only **Model Context Protocol (MCP)** server connecting **Claude Desktop, Cursor, VS Code Copilot, Windsurf, and AI Agents** directly to live/EOD Vietnam **HOSE** market data, financial statements, **7-Factor Quant Scores**, sector rotation, and the transparent **12 AI Agents Model Fund** on [AIInvest](https://aiinvest.cloud).

- **Zero API keys required** (100% public read-only data)
- **400+ HOSE stocks** (`FPT`, `HPG`, `VCB`, `MBB`, `PTB`, `SSI`, `MWG`...)
- Every response includes verifiable source links to `https://aiinvest.cloud/stock/{SYMBOL}`.

---

## Quick Setup

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "aiinvest-vn-stock": {
      "command": "npx",
      "args": ["-y", "@aiinvest/vn-stock-mcp"]
    }
  }
}
```

### Cursor / Antigravity / VS Code MCP (`mcp.json`)

```json
{
  "mcpServers": {
    "aiinvest-vn-stock": {
      "command": "npx",
      "args": ["-y", "@aiinvest/vn-stock-mcp"]
    }
  }
}
```

### Run from Local Monorepo

```bash
cd packages/vn-stock-mcp
npm install
npm run build
AIINVEST_API_BASE=https://aiinvest.cloud/api/v1 node dist/index.js
```

---

## Available Read-Only Tools

| Tool | Description |
| :--- | :--- |
| `get_hose_stock_overview` | Full HOSE stock dossier: price, P/E, P/B, ROE, D/E, Income/Balance/CashFlow statements, AIInvest 7-Factor Quant Score (0–100), foreign flow, and recent dividends. |
| `screen_hose_stocks` | Filter & rank 400+ HOSE tickers by sector, max P/E, max P/B, min ROE, and min market cap (trillion VND). |
| `compare_hose_stocks` | Side-by-side comparison table for 2–6 HOSE tickers including 7-Factor Quant Scores. |
| `get_hose_sector_strength` | VN-Index, VN30, and HOSE sector relative strength leaders. |
| `get_ai_fund_benchmark` | Transparent live NAV, return %, max drawdown, and current open holdings of the 12 AI Agents Model Fund. |
| `search_hose_stocks` | Search HOSE companies by symbol, Vietnamese company name (e.g., `"Phú Tài"`, `"Hòa Phát"`), or industry. |

---

## Fair Use & Disclaimer

- Powered by AIInvest public read-only APIs (`https://aiinvest.cloud/api/v1`) with edge rate limits to ensure stability for all users.
- All financial data is aggregated from public HOSE disclosures for research and educational purposes only and does **not** constitute investment advice.
