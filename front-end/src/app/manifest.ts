import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AIInvest — Trí tuệ đầu tư Việt Nam",
    short_name: "AIInvest",
    description: "Nền tảng nghiên cứu và quản trị đầu tư dựa trên bằng chứng.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#05070b",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/apple-icon",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  }
}
