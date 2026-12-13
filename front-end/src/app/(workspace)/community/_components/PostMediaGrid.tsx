"use client"

import { resolveCommunityMediaUrl, type PostImageAttachment } from "@/lib/api"

/**
 * Instagram / Facebook-inspired responsive multi-photo grid (1, 2, 3, or 4 photos).
 * Zero video elements — strictly static JPEG/PNG/WebP images with lazy loading.
 */
export function PostMediaGrid({
  images,
  onOpenLightbox,
}: {
  images: PostImageAttachment[]
  onOpenLightbox: (index: number) => void
}) {
  if (!Array.isArray(images) || images.length === 0) return null
  const list = images.slice(0, 4)

  if (list.length === 1) {
    const img = list[0]
    return (
      <button
        type="button"
        onClick={() => onOpenLightbox(0)}
        className="group relative block w-full overflow-hidden rounded-xl border border-line bg-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral cursor-pointer"
        aria-label={img.alt || "Xem ảnh phóng to"}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolveCommunityMediaUrl(img.url)}
          alt={img.alt || "Ảnh đính kèm bài viết"}
          loading="lazy"
          decoding="async"
          className="max-h-[460px] w-full object-cover transition-transform duration-200 group-hover:scale-[1.01]"
        />
      </button>
    )
  }

  if (list.length === 2) {
    return (
      <div className="grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl border border-line bg-soft/30">
        {list.map((img, idx) => (
          <button
            key={img.key || idx}
            type="button"
            onClick={() => onOpenLightbox(idx)}
            className="group relative aspect-[4/3] w-full overflow-hidden bg-soft/40 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
            aria-label={`Xem ảnh ${idx + 1} trên ${list.length}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolveCommunityMediaUrl(img.url)}
              alt={img.alt || `Ảnh đính kèm ${idx + 1}`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          </button>
        ))}
      </div>
    )
  }

  if (list.length === 3) {
    return (
      <div className="grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl border border-line bg-soft/30">
        <button
          type="button"
          onClick={() => onOpenLightbox(0)}
          className="group relative row-span-2 min-h-[260px] w-full overflow-hidden bg-soft/40 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          aria-label="Xem ảnh 1 trên 3"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolveCommunityMediaUrl(list[0].url)}
            alt={list[0].alt || "Ảnh đính kèm 1"}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        </button>
        {list.slice(1).map((img, idx) => (
          <button
            key={img.key || idx + 1}
            type="button"
            onClick={() => onOpenLightbox(idx + 1)}
            className="group relative aspect-[16/10] w-full overflow-hidden bg-soft/40 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
            aria-label={`Xem ảnh ${idx + 2} trên 3`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolveCommunityMediaUrl(img.url)}
              alt={img.alt || `Ảnh đính kèm ${idx + 2}`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          </button>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl border border-line bg-soft/30">
      {list.map((img, idx) => (
        <button
          key={img.key || idx}
          type="button"
          onClick={() => onOpenLightbox(idx)}
          className="group relative aspect-[4/3] w-full overflow-hidden bg-soft/40 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          aria-label={`Xem ảnh ${idx + 1} trên 4`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolveCommunityMediaUrl(img.url)}
            alt={img.alt || `Ảnh đính kèm ${idx + 1}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        </button>
      ))}
    </div>
  )
}
