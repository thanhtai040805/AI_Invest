"use client"

import { useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight, X } from "lucide-react"
import { resolveCommunityMediaUrl, type PostImageAttachment } from "@/lib/api"

export function ImageLightbox({
  images,
  index,
  onChangeIndex,
  onClose,
}: {
  images: PostImageAttachment[]
  index: number | null
  onChangeIndex: (next: number) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const open = index !== null && images.length > 0

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    if (!open || index === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && images.length > 1) {
        onChangeIndex((index - 1 + images.length) % images.length)
      } else if (e.key === "ArrowRight" && images.length > 1) {
        onChangeIndex((index + 1) % images.length)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, index, images.length, onChangeIndex])

  if (!open || index === null) return null
  const current = images[index] ?? images[0]

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
      aria-label="Xem ảnh phóng to"
      className="fixed inset-0 m-auto max-h-[94dvh] max-w-[94vw] overflow-visible bg-transparent p-0 backdrop:bg-black/80 backdrop:backdrop-blur-xs"
    >
      <div className="relative flex flex-col items-center gap-3">
        <div className="flex w-full items-center justify-between gap-4 px-1 text-[12.5px] text-white/90">
          <span className="font-mono tnum">
            {images.length > 1 ? `${index + 1} / ${images.length}` : "Xem ảnh"}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="relative flex items-center justify-center">
          {images.length > 1 && (
            <button
              type="button"
              onClick={() => onChangeIndex((index - 1 + images.length) % images.length)}
              aria-label="Ảnh trước"
              className="absolute left-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
          )}

          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolveCommunityMediaUrl(current.url)}
            alt={current.alt || "Ảnh phóng to"}
            className="max-h-[82dvh] max-w-[88vw] rounded-xl object-contain shadow-2xl"
          />

          {images.length > 1 && (
            <button
              type="button"
              onClick={() => onChangeIndex((index + 1) % images.length)}
              aria-label="Ảnh tiếp theo"
              className="absolute right-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </dialog>
  )
}
