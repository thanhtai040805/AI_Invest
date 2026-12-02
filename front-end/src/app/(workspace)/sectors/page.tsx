"use client"

import { useState } from "react"
import { Page } from "@/components/Shell"
import { Button, Panel, SegmentedTabs } from "@/components/ui"
import { marketApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { SectorStrengthChart, type SectorStrengthPayload } from "@/components/SectorStrengthChart"
import type { RelativeStrengthFormula } from "@/lib/sector-strength"

const SECTOR_TIMEFRAMES: Array<{ value: string; label: string }> = [
  { value: "1 Tháng", label: "1T" },
  { value: "3 Tháng", label: "3T" },
  { value: "6 Tháng", label: "6T" },
  { value: "1 Năm", label: "1N" },
]

const WEIGHTING_MODES: Array<{ value: "cap_25" | "equal"; label: string }> = [
  { value: "cap_25", label: "Vốn hóa (trần 25%)" },
  { value: "equal", label: "Bình quân đều" },
]

const RS_FORMULAS: Array<{ value: RelativeStrengthFormula; label: string }> = [
  { value: "ratio", label: "RS Tỷ số" },
  { value: "spread", label: "RS Hiệu số" },
]

export default function Sectors() {
  const [timeframe, setTimeframe] = useState<string>("1 Tháng")
  const [weighting, setWeighting] = useState<"cap_25" | "equal">("cap_25")
  const [rsFormula, setRsFormula] = useState<RelativeStrengthFormula>("ratio")
  const strengthResource = useResource(() => marketApi.sectorStrength({ weighting }), [weighting])
  const payload = strengthResource.data as SectorStrengthPayload | null
  const groupCount = payload?.sectors?.length ?? 22
  const taxonomyLabel = payload?.taxonomy === "theme_22" ? `${groupCount} chủ đề VN (universe thanh khoản ≥ 3 tỷ/phiên)` : `${groupCount} nhóm ngành ICB`

  return (
    <Page
      title="Dòng tiền Ngành HOSE"
      meta={`${taxonomyLabel} · RS ${rsFormula === "ratio" ? "(1+R)/(1+VNI)−1" : "R−VNI"}`}
      fetching={strengthResource.fetching}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            ariaLabel="Phương pháp trọng số ngành"
            options={WEIGHTING_MODES}
            value={weighting}
            onChange={(val) => setWeighting(val as "cap_25" | "equal")}
          />
          <SegmentedTabs
            ariaLabel="Công thức RS tương đối"
            options={RS_FORMULAS}
            value={rsFormula}
            onChange={(val) => setRsFormula(val as RelativeStrengthFormula)}
          />
          <SegmentedTabs
            ariaLabel="Khung thời gian sức mạnh ngành"
            options={SECTOR_TIMEFRAMES}
            value={timeframe}
            onChange={setTimeframe}
          />
        </div>
      }
    >
      {strengthResource.error && !strengthResource.data ? (
        <Panel className="text-center py-10 space-y-3">
          <div className="text-[13px] text-loss">
            {strengthResource.error.message || "Không tải được dữ liệu dòng tiền ngành."}
          </div>
          <Button size="sm" onClick={() => void strengthResource.reload()}>
            Thử lại
          </Button>
        </Panel>
      ) : (
        <SectorStrengthChart
          data={payload}
          loading={strengthResource.loading}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          rsFormula={rsFormula}
        />
      )}
    </Page>
  )
}
