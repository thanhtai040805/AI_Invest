"use client"

import { BrandTile } from "@/components/BrandMark"
import { getAvatarToneClass, getInitials } from "./mediaClientUtils"

export function UserAvatar({
  name,
  seed,
  isAi = false,
  size = "md",
}: {
  name?: string | null
  seed?: string | null
  isAi?: boolean
  size?: "sm" | "md" | "lg"
}) {
  if (isAi) {
    const box = size === "sm" ? "!h-7 !w-7 !rounded-full" : size === "lg" ? "!h-10 !w-10 !rounded-full" : "!h-9 !w-9 !rounded-full"
    return <BrandTile size="sm" className={`${box} shrink-0 ring-1 ring-line`} />
  }

  const dim =
    size === "sm"
      ? "h-7 w-7 text-[11px]"
      : size === "lg"
        ? "h-10 w-10 text-[13.5px]"
        : "h-9 w-9 text-[12.5px]"

  return (
    <span
      aria-hidden
      className={`inline-flex ${dim} shrink-0 select-none items-center justify-center rounded-full border font-semibold tracking-tight ${getAvatarToneClass(seed ?? name)}`}
    >
      {getInitials(name)}
    </span>
  )
}
