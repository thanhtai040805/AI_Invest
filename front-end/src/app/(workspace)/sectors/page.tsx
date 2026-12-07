"use client"

import { useState } from "react"
import { Button } from "@/components/ui"
import { marketApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { SectorStrengthChart, type SectorStrengthPayload } from "@/components/SectorStrengthChart"
import type { RelativeStrengthFormula } from "@/lib/sector-strength"

export default function Sectors() {
  const [timeframe, setTimeframe] = useState<string>("1 Tháng")
  const [weighting, setWeighting] = useState<"cap_25" | "equal">("cap_25")
  const [rsFormula, setRsFormula] = useState<RelativeStrengthFormula>("ratio")
  const strengthResource = useResource(() => marketApi.sectorStrength({ weighting }), [weighting])
  const payload = strengthResource.data as SectorStrengthPayload | null

  return (
    <div className="relative w-full min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      {strengthResource.fetching && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] z-20 overflow-hidden bg-mineral/15"
        >
          <span className="skeleton-shimmer" />
        </div>
      )}

      {strengthResource.error && !strengthResource.data ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 space-y-3">
          <div className="text-[13.5px] text-loss">
            {strengthResource.error.message || "Không tải được dữ liệu dòng tiền ngành."}
          </div>
          <Button size="sm" onClick={() => void strengthResource.reload()}>
            Thử lại
          </Button>
        </div>
      ) : (
        <SectorStrengthChart
          data={payload}
          loading={strengthResource.loading}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          rsFormula={rsFormula}
          onRsFormulaChange={setRsFormula}
          requestedWeighting={weighting}
          onWeightingChange={setWeighting}
        />
      )}
    </div>
  )
}
