"use client"

import { useParams } from "next/navigation"
import { Award, MessageSquareText } from "lucide-react"
import { Page } from "@/components/Shell"
import { Link } from "@/lib/router"
import { Button, EmptyState, Panel, PanelHead, Pill } from "@/components/ui"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { communityApi, type AnalystProfileResponse } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"

function countText(value: unknown): string {
  const number = value == null ? NaN : Number(value)
  return Number.isFinite(number) ? number.toLocaleString("vi-VN") : "—"
}

function AnalystProfileView({ id }: { id: string }) {
  const profileRes = useResource<AnalystProfileResponse>(() => communityApi.profile(id), [id])
  const profile = profileRes.data

  return (
    <Page
      title={profile?.displayName || "Hồ sơ Nhà Phân tích"}
      sub="Lịch sử bình luận tin tức, đánh giá tác động doanh nghiệp và các luận điểm tích sản đã chia sẻ."
      actions={
        <Link to="/community">
          <Button variant="secondary">Về Cộng đồng &amp; Tin AI</Button>
        </Link>
      }
    >
      {profileRes.loading ? (
        <Panel className="py-10 text-center text-[13px] text-muted">
          Đang tải hồ sơ nhà phân tích…
        </Panel>
      ) : profileRes.error || !profile ? (
        <EmptyState
          title="Không tìm thấy hồ sơ"
          body={
            profileRes.error?.message ||
            "Hồ sơ thành viên không tồn tại hoặc chưa có hoạt động phân tích."
          }
          action={
            <Link to="/community">
              <Button variant="primary">Về Cộng đồng &amp; Tin AI</Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <div className="flex items-center gap-3">
                <div className="grid h-14 w-14 place-items-center rounded-full border border-teal/25 bg-teal/12 text-[18px] font-semibold text-teal">
                  {profile.displayName
                    .split(/\s+/)
                    .slice(-2)
                    .map((word) => word[0])
                    .join("")
                    .toUpperCase() || "NĐ"}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[17px] font-semibold text-ink">{profile.displayName}</h2>
                    <PlanIdentityBadge planCode={profile.planCode} size="sm" />
                  </div>
                  <p className="mt-0.5 text-[12px] text-secondary">
                    Tham gia từ{" "}
                    {new Date(profile.joinedAt).toLocaleDateString("vi-VN", {
                      timeZone: "Asia/Ho_Chi_Minh",
                    })}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Pill tone="teal">
                  <Award className="w-3.5 h-3.5" aria-hidden />
                  {profile.rank}
                </Pill>
                <Pill tone="mineral">
                  <span className="font-mono tnum">{countText(profile.reputationScore)} điểm đóng góp</span>
                </Pill>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line p-3.5">
                <div className="text-[11px] uppercase tracking-wide text-muted">Bình luận Tin tức</div>
                <div className="mt-1 font-mono tnum text-[20px] font-semibold text-mineral">
                  {countText(profile.stats.newsCommentsCount)}
                </div>
                <div className="text-[11px] text-muted">Thảo luận dưới bài báo</div>
              </div>
              <div className="rounded-lg border border-line p-3.5">
                <div className="text-[11px] uppercase tracking-wide text-muted">Đánh giá Tác động</div>
                <div className="mt-1 font-mono tnum text-[20px] font-semibold text-ink">
                  {countText(profile.stats.newsVotesCount)}
                </div>
                <div className="text-[11px] text-muted">Lượt phân loại Dài hạn / Nhiễu</div>
              </div>
              <div className="rounded-lg border border-line p-3.5">
                <div className="text-[11px] uppercase tracking-wide text-muted">Luận điểm cơ bản</div>
                <div className="mt-1 font-mono tnum text-[20px] font-semibold text-ink">
                  {countText(profile.stats.postCount)}
                </div>
                <div className="text-[11px] text-muted">Bài phân tích đã chia sẻ</div>
              </div>
              <div className="rounded-lg border border-line p-3.5">
                <div className="text-[11px] uppercase tracking-wide text-muted">Đồng thuận nhận được</div>
                <div className="mt-1 font-mono tnum text-[20px] font-semibold text-ink">
                  {countText(profile.stats.reactionCount)}
                </div>
                <div className="text-[11px] text-muted">Lượt đồng tình từ cộng đồng</div>
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel>
              <PanelHead
                title="Lịch sử Thảo luận Tin tức"
                sub="Nhận định và tranh biện dưới các bài báo doanh nghiệp & vĩ mô."
              />
              {profile.recentNewsComments.length === 0 ? (
                <p className="text-[12.5px] text-muted">Chưa tham gia bình luận bài tin tức nào.</p>
              ) : (
                <div className="divide-y divide-line">
                  {profile.recentNewsComments.map((c) => (
                    <div key={c.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        {c.symbol === "GENERAL" || c.symbol === "MACRO" ? (
                          <Pill tone="mineral">Vĩ mô &amp; Ngành</Pill>
                        ) : (
                          <Link
                            to={`/stock/${encodeURIComponent(c.symbol)}`}
                            className="font-mono text-[12.5px] font-bold text-mineral hover:underline"
                          >
                            ${c.symbol}
                          </Link>
                        )}
                        <span className="text-[11px] text-muted">
                          {new Date(c.createdAt).toLocaleDateString("vi-VN", {
                            timeZone: "Asia/Ho_Chi_Minh",
                          })}
                        </span>
                      </div>
                      <p className="text-[12px] font-medium text-secondary line-clamp-2">
                        {c.articleTitle}
                      </p>
                      <div className="flex items-start gap-1.5 text-[13px] text-ink">
                        <MessageSquareText className="w-3.5 h-3.5 text-mineral shrink-0 mt-0.5" aria-hidden />
                        <p className="whitespace-pre-wrap">{c.commentText}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel>
              <PanelHead title="Luận điểm gần đây" />
              {profile.recentPosts.length === 0 ? (
                <p className="text-[12.5px] text-muted">Chưa đăng luận điểm cộng đồng nào.</p>
              ) : (
                <div className="divide-y divide-line">
                  {profile.recentPosts.map((p) => (
                    <div key={p.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                      <p className="text-[13px] text-ink leading-relaxed whitespace-pre-wrap">
                        {p.content}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
                        <div className="flex gap-1.5">
                          {p.taggedSymbols.map((sym) => (
                            <Link
                              key={sym}
                              to={`/stock/${encodeURIComponent(sym)}`}
                              className="font-mono text-mineral hover:underline"
                            >
                              ${sym}
                            </Link>
                          ))}
                        </div>
                        <span className="font-mono tnum">
                          ♡ {p.likesCount} · {p.commentsCount} thảo luận
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}
    </Page>
  )
}

export default function BrokerProfilePage() {
  const { id } = useParams<{ id: string }>()
  return <AnalystProfileView id={id} />
}
