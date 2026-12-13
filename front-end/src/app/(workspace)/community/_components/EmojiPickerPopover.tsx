"use client"

import { useState } from "react"

const EMOJI_GROUPS: Array<{ id: string; label: string; items: Array<{ char: string; name: string }> }> = [
  {
    id: "feelings",
    label: "Cảm xúc",
    items: [
      { char: "😄", name: "Vui vẻ" },
      { char: "😂", name: "Cười lớn" },
      { char: "😅", name: "Cười trừ" },
      { char: "🤔", name: "Suy ngẫm" },
      { char: "😮", name: "Ngạc nhiên" },
      { char: "😌", name: "Điềm tĩnh" },
      { char: "🧐", name: "Soi kỹ" },
      { char: "😬", name: "Căng thẳng" },
      { char: "🫡", name: "Ghi nhận" },
      { char: "🙏", name: "Cảm ơn" },
      { char: "👀", name: "Theo dõi" },
      { char: "😎", name: "Tự tin" },
    ],
  },
  {
    id: "gestures",
    label: "Phản hồi",
    items: [
      { char: "👍", name: "Đồng ý" },
      { char: "👏", name: "Vỗ tay" },
      { char: "🤝", name: "Đồng thuận" },
      { char: "🙌", name: "Tuyệt vời" },
      { char: "👌", name: "Chuẩn" },
      { char: "💪", name: "Vững vàng" },
      { char: "❤️", name: "Yêu thích" },
      { char: "🔥", name: "Nổi bật" },
      { char: "💯", name: "Chính xác" },
      { char: "⚡", name: "Nhanh" },
      { char: "🎯", name: "Trúng đích" },
      { char: "📌", name: "Ghim ý" },
    ],
  },
  {
    id: "market",
    label: "Chứng khoán",
    items: [
      { char: "📈", name: "Tăng trưởng" },
      { char: "📉", name: "Điều chỉnh" },
      { char: "⚖️", name: "Cân bằng" },
      { char: "🛡️", name: "Phòng thủ" },
      { char: "🔍", name: "Kiểm chứng" },
      { char: "✅", name: "Đạt chuẩn" },
      { char: "⏳", name: "Chờ BCTC" },
      { char: "🔔", name: "Lưu ý" },
      { char: "💎", name: "Tích sản" },
      { char: "🧭", name: "Định hướng" },
      { char: "🧾", name: "Báo cáo" },
      { char: "🚩", name: "Cờ rủi ro" },
    ],
  },
]

export function EmojiPickerPopover({
  align = "left",
  onSelect,
}: {
  align?: "left" | "right"
  onSelect: (emoji: string) => void
}) {
  const [groupId, setGroupId] = useState(EMOJI_GROUPS[0].id)
  const activeGroup = EMOJI_GROUPS.find((g) => g.id === groupId) ?? EMOJI_GROUPS[0]

  return (
    <div
      role="dialog"
      aria-label="Chọn biểu cảm"
      className={`absolute bottom-full ${align === "right" ? "right-0" : "left-0"} z-30 mb-2 w-[min(276px,calc(100vw-40px))] overflow-hidden rounded-2xl border border-line bg-surface shadow-xl`}
    >
      <div className="flex items-center gap-1 border-b border-line/70 px-2 py-1.5">
        {EMOJI_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setGroupId(g.id)}
            className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
              g.id === activeGroup.id
                ? "bg-soft text-ink font-semibold"
                : "text-secondary hover:text-ink"
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-6 gap-1 p-2.5">
        {activeGroup.items.map((item) => (
          <button
            key={item.char}
            type="button"
            title={item.name}
            aria-label={item.name}
            onClick={() => onSelect(item.char)}
            style={{
              fontFamily:
                "'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI Emoji', sans-serif",
            }}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[19px] leading-none transition-transform duration-150 hover:scale-120 hover:bg-soft active:scale-95 cursor-pointer"
          >
            {item.char}
          </button>
        ))}
      </div>
    </div>
  )
}
