import { ImageResponse } from "next/og"

export const size = {
  width: 180,
  height: 180,
}

export const contentType = "image/png"

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#070A10",
          borderRadius: 40,
          border: "4px solid rgba(255, 255, 255, 0.12)",
        }}
      >
        <svg width="116" height="116" viewBox="0 0 24 24" fill="none">
          <path
            d="M3.5 19.5L10.8 4.2L15.4 13.8"
            stroke="#FFFFFF"
            strokeWidth="2.15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M9.4 14.8H20"
            stroke="#38BDF8"
            strokeWidth="2.15"
            strokeLinecap="round"
          />
          <circle cx="20" cy="19.2" r="2.15" fill="#FF6B2C" />
        </svg>
      </div>
    ),
    { ...size },
  )
}
