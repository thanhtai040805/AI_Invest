"use client"

import { useEffect, useState } from "react"
import { Database, RefreshCw } from "lucide-react"
import { adminApi, type AdminDataQualitySnapshot } from "@/lib/api/admin"
import { CobaltButton, CobaltPanel, StatusBadge } from "./AdminPrimitives"

export function DataQualityCard() {
  const [snapshot, setSnapshot] = useState<AdminDataQualitySnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await adminApi.getDataQuality()
      setSnapshot(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được chỉ số chất lượng dữ liệu.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    adminApi
      .getDataQuality()
      .then((data) => {
        if (!cancelled) {
          setSnapshot(data)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Không tải được chỉ số chất lượng dữ liệu.")
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const toneFor = (status: "healthy" | "warning" | "critical"): "good" | "warn" | "crit" =>
    status === "healthy" ? "good" : status === "warning" ? "warn" : "crit"

  return (
    <CobaltPanel className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-[#1E56D9]" />
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Giám sát Chất lượng Dữ liệu Thị trường (Cổng 95%)
          </h3>
          {snapshot && (
            <StatusBadge tone={toneFor(snapshot.overallStatus)}>
              {snapshot.overallStatus === "healthy"
                ? "ĐẠT CHUẨN"
                : snapshot.overallStatus === "warning"
                  ? "CẢNH BÁO"
                  : "THIẾU DỮ LIỆU"}
            </StatusBadge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {snapshot?.latestTradingDate && (
            <span className="font-mono text-[11px] text-[#64748B]">
              Phiên: {snapshot.latestTradingDate}
            </span>
          )}
          <CobaltButton size="sm" variant="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Làm mới
          </CobaltButton>
        </div>
      </div>

      {error ? (
        <div className="text-[12px] text-[#B91C1C]">{error}</div>
      ) : !snapshot ? (
        <div className="text-[12px] text-[#64748B]">Đang kiểm tra độ phủ dữ liệu HOSE…</div>
      ) : (
        <div className="space-y-3">
          {snapshot.alerts.length > 0 && (
            <div className="rounded-[5px] border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1 text-[12px] text-amber-800">
              <div className="font-semibold">Cảnh báo độ phủ &lt; {snapshot.thresholdPct}%:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {snapshot.alerts.map((msg) => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {snapshot.metrics.map((m) => (
              <div
                key={m.key}
                className="rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[#0F172A] truncate" title={m.label}>
                    {m.label}
                  </span>
                  <StatusBadge tone={toneFor(m.status)}>
                    {(m.coverage * 100).toFixed(1)}%
                  </StatusBadge>
                </div>
                <div className="h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      m.status === "healthy"
                        ? "bg-emerald-600"
                        : m.status === "warning"
                          ? "bg-amber-500"
                          : "bg-red-600"
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, m.coverage * 100))}%` }}
                  />
                </div>
                <div className="text-[11px] font-mono text-[#64748B] truncate" title={m.detail}>
                  {m.detail}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </CobaltPanel>
  )
}
