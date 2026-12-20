#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { createVnStockMcpServer } from "./server.js"

async function main() {
  const server = createVnStockMcpServer()
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error("[aiinvest-vn-stock-mcp] Fatal startup error:", err)
  process.exit(1)
})
