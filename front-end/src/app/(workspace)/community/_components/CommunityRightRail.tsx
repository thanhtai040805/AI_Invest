"use client"

import { Award } from "lucide-react"
import { Link } from "@/lib/router"
import { Panel, PanelHead, Pill } from "@/components/ui"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import type { FundamentalAnalystRank } from "@/lib/api"

export function AnalystLeaderboardWidget({
  analysts,
  loading,
}: {
  analysts: FundamentalAnalystRank[]
  loading: boolean
}) {
  return (
    <Panel>
      <PanelHead
        title="Đóng góp Cộng đồng Tích cực"
        sub="Xếp hạng theo thảo luận tin tức, đánh giá tác động và luận điểm cơ bản."
        action={<Award className="w-4 h-4 text-teal shrink-0 mt-0.5" aria-hidden />}
      />

      {loading && analysts.length === 0 ? (
        <p className="text-[12px] text-muted">Đang tải bảng xếp hạng…</p>
      ) : analysts.length === 0 ? (
        <p className="text-[12px] text-muted">
          Chưa có thành viên nào bình luận tin tức hoặc đăng luận điểm cơ bản.
        </p>
      ) : (
        <div className="space-y-3">
          {analysts.map((a, idx) => (
            <Link
              key={a.id}
              to={`/profile/${encodeURIComponent(a.id)}`}
              className="flex items-center gap-2.5 rounded-[7px] p-1.5 -mx-1.5 hover:bg-paper/75 transition-colors"
            >
              <span className="w-5 text-center font-mono text-[11.5px] font-semibold text-muted">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12.5px] font-semibold text-ink truncate">
                    {a.displayName}
                  </span>
                  <PlanIdentityBadge planCode={a.planCode} size="xs" />
                </div>
                <div className="text-[11px] text-muted flex flex-wrap items-center gap-1">
                  <span>{a.rank}</span>
                  <span>·</span>
                  <span className="font-mono tnum">
                    {a.newsCommentsCount} bình luận · {a.postCount} luận điểm
                  </span>
                </div>
              </div>
              <Pill tone={idx === 0 ? "teal" : "neutral"}>
                <span className="font-mono tnum">{a.reputationScore}đ</span>
              </Pill>
            </Link>
          ))}
        </div>
      )}
    </Panel>
  )
}
