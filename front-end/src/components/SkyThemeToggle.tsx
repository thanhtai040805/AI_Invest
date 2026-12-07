"use client"

import { useTheme } from "@/lib/theme"

/**
 * Tactile Day/Night Sky Toggle:
 * - Light (Day): Stepped cobalt sky rings, dual-layer fluffy clouds, warm golden Sun orb.
 * - Dark (Night): Deep obsidian sky, concentric slate rings, 4-point sparkle stars, 3-crater Moon orb.
 */
export function SkyThemeToggle() {
  const { isDark, toggleTheme } = useTheme()

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      data-dark={isDark ? "true" : "false"}
      onClick={toggleTheme}
      aria-label={
        isDark
          ? "Đang ở giao diện tối — chuyển sang giao diện sáng"
          : "Đang ở giao diện sáng — chuyển sang giao diện tối"
      }
      title={
        isDark
          ? "Giao diện tối (Obsidian) — bấm để chuyển sáng"
          : "Giao diện sáng (Daylight) — bấm để chuyển tối"
      }
      className="sky-theme-toggle shrink-0"
    >
      {/* Concentric halo rings anchored to the sliding orb center */}
      <span aria-hidden="true" className="sky-theme-halos">
        <span className="sky-theme-halo sky-theme-halo-3" />
        <span className="sky-theme-halo sky-theme-halo-2" />
        <span className="sky-theme-halo sky-theme-halo-1" />
      </span>

      {/* Day: Dual-layer fluffy clouds hugging bottom-right & right arc */}
      <svg
        aria-hidden="true"
        viewBox="0 0 72 30"
        fill="none"
        className="sky-theme-clouds"
      >
        {/* Back mist-blue cloud layer */}
        <path
          d="M19 30C19.5 26.8 22.3 24.8 25.4 25.3C26.7 23.3 29.4 22.6 31.6 23.6C33.2 21.8 36 21.5 38 22.8C39.6 21.1 42.3 20.8 44.3 22C46.2 19.6 49.7 19.3 52 21C53.6 18.7 56.5 18 58.9 19.1C58.2 16.6 59.3 13.8 61.5 12.5C60.6 9.8 61.6 6.7 64 5.2C64.2 2.4 66.8 0.4 72 0V30H19Z"
          fill="#A9CDE6"
          fillOpacity="0.86"
        />
        {/* Front bright cloud puffs */}
        <path
          d="M23 30C23.8 27.6 26.4 26.4 28.9 27.1C30.4 25.3 33.1 24.9 35.1 26.1C36.8 24.4 39.6 24.1 41.6 25.5C43.2 23.6 46 23.1 48.2 24.4C50 22.2 53.3 21.9 55.5 23.4C56.8 21.2 59.4 20.2 61.8 20.9C61.4 18.4 62.6 15.8 64.8 14.6C64.1 12.1 65.1 9.3 67.3 7.9C67.7 5.2 69.6 3.1 72 2.4V30H23Z"
          fill="#ECF7FE"
        />
      </svg>

      {/* Night: Crisp 4-point diamond stars across the left night sky */}
      <svg
        aria-hidden="true"
        viewBox="0 0 72 30"
        fill="none"
        className="sky-theme-stars"
      >
        {/* Prominent 4-point star (left-center) */}
        <path
          d="M16.5 11.8L17.4 14.8L20.3 15.7L17.4 16.6L16.5 19.6L15.6 16.6L12.7 15.7L15.6 14.8Z"
          fill="#FFFFFF"
        />
        {/* Medium 4-point star (center) */}
        <path
          d="M26.5 13.6L27.2 15.8L29.4 16.5L27.2 17.2L26.5 19.4L25.8 17.2L23.6 16.5L25.8 15.8Z"
          fill="#FFFFFF"
          fillOpacity="0.96"
        />
        {/* Upper-center star */}
        <path
          d="M27.2 5.4L27.7 7.0L29.3 7.5L27.7 8.0L27.2 9.6L26.7 8.0L25.1 7.5L26.7 7.0Z"
          fill="#FFFFFF"
          fillOpacity="0.92"
        />
        {/* Upper-right star */}
        <path
          d="M36.5 5.8L36.95 7.2L38.35 7.65L36.95 8.1L36.5 9.5L36.05 8.1L34.65 7.65L36.05 7.2Z"
          fill="#FFFFFF"
          fillOpacity="0.88"
        />
        {/* Mid-right star */}
        <path
          d="M37.4 16.4L37.9 18.0L39.5 18.5L37.9 19.0L37.4 20.6L36.9 19.0L35.3 18.5L36.9 18.0Z"
          fill="#FFFFFF"
          fillOpacity="0.9"
        />
        {/* Lower-center star */}
        <path
          d="M31.6 22.8L32.0 24.0L33.2 24.4L32.0 24.8L31.6 26.0L31.2 24.8L30.0 24.4L31.2 24.0Z"
          fill="#FFFFFF"
          fillOpacity="0.82"
        />
        {/* Upper-left tiny star */}
        <path
          d="M9.6 7.0L10.0 8.2L11.2 8.6L10.0 9.0L9.6 10.2L9.2 9.0L8.0 8.6L9.2 8.2Z"
          fill="#FFFFFF"
          fillOpacity="0.88"
        />
        {/* Lower-left tiny star */}
        <path
          d="M8.6 17.8L9.05 19.1L10.35 19.55L9.05 20.0L8.6 21.3L8.15 20.0L6.85 19.55L8.15 19.1Z"
          fill="#FFFFFF"
          fillOpacity="0.9"
        />
      </svg>

      {/* Sliding 3D Sun / Cratered Moon Orb */}
      <span aria-hidden="true" className="sky-theme-orb">
        <span className="sky-theme-moon">
          <span className="sky-theme-crater sky-theme-crater-lg" />
          <span className="sky-theme-crater sky-theme-crater-sm" />
          <span className="sky-theme-crater sky-theme-crater-md" />
        </span>
      </span>

      {/* Recessed pill inner shadow overlay */}
      <span aria-hidden="true" className="sky-theme-well" />
    </button>
  )
}
