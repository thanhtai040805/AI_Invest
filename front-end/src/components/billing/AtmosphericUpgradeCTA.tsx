"use client"

import type { ReactNode } from "react"
import { ArrowUpRight, X } from "lucide-react"
import type { BillingCatalogPlan, CtaAtmosphere, CtaSceneKey } from "@/lib/api/billing"
import { formatVnd } from "./PlanIdentityBadge"

interface SceneVisualPalette {
  backdropStyle: string
  stageBackdropStyle: string
  rimShadow: string
  borderColor: string
  cardBg: string
  cardSelectedBg: string
  cardBorder: string
  cardSelectedBorder: string
  cardSelectedGlow: string
  titleColor: string
  subColor: string
  pillBg: string
  pillText: string
  badgeText: string
}

/**
 * 6 Optical Liquid-Glass Atmospheric Scenes:
 * Every hour of a normal sunny/clear day has a dimensional multi-stop sky & vector cloud diorama
 * so there is ZERO flat/ugly "default" fallback, while keeping text contrast >= 5.5:1 WCAG AA+.
 */
const SCENE_PALETTES: Record<CtaSceneKey, SceneVisualPalette> = {
  GOLDEN_MORNING_SKY: {
    backdropStyle:
      "radial-gradient(125% 135% at 14% 8%, rgba(246, 189, 86, 0.34) 0%, rgba(25, 78, 138, 0.92) 56%, rgba(15, 39, 74, 0.97) 100%)",
    stageBackdropStyle:
      "radial-gradient(95% 80% at 88% 8%, rgba(253, 212, 118, 0.42) 0%, rgba(246, 184, 88, 0.16) 28%, transparent 58%), radial-gradient(110% 95% at 12% 14%, rgba(56, 132, 206, 0.45) 0%, transparent 62%), linear-gradient(155deg, #174B87 0%, #103260 52%, #0B203F 100%)",
    rimShadow:
      "inset 0 1px 0 rgba(255, 244, 214, 0.42), inset 0 -1px 0 rgba(255, 255, 255, 0.12), 0 10px 26px -8px rgba(18, 52, 96, 0.42)",
    borderColor: "rgba(253, 224, 155, 0.34)",
    cardBg: "rgba(11, 28, 54, 0.42)",
    cardSelectedBg: "rgba(15, 42, 78, 0.56)",
    cardBorder: "rgba(255, 244, 214, 0.20)",
    cardSelectedBorder: "rgba(253, 224, 155, 0.58)",
    cardSelectedGlow: "0 18px 44px -12px rgba(246, 189, 86, 0.28), inset 0 1px 0 rgba(255, 248, 225, 0.52)",
    titleColor: "#FFFDF7",
    subColor: "#DCEAF9",
    pillBg: "rgba(255, 248, 228, 0.18)",
    pillText: "#FFF7DF",
    badgeText: "Ban mai",
  },
  CERULEAN_NOON_SKY: {
    backdropStyle:
      "radial-gradient(130% 140% at 86% 10%, rgba(103, 198, 255, 0.34) 0%, rgba(24, 82, 179, 0.93) 54%, rgba(15, 44, 104, 0.98) 100%)",
    stageBackdropStyle:
      "radial-gradient(90% 75% at 86% 10%, rgba(125, 211, 252, 0.42) 0%, rgba(56, 162, 248, 0.18) 32%, transparent 60%), radial-gradient(100% 90% at 10% 85%, rgba(30, 96, 198, 0.42) 0%, transparent 60%), linear-gradient(155deg, #1651B5 0%, #103782 54%, #0A2252 100%)",
    rimShadow:
      "inset 0 1px 0 rgba(232, 247, 255, 0.44), inset 0 -1px 0 rgba(186, 230, 253, 0.14), 0 10px 26px -8px rgba(20, 66, 152, 0.45)",
    borderColor: "rgba(147, 213, 255, 0.36)",
    cardBg: "rgba(10, 29, 68, 0.40)",
    cardSelectedBg: "rgba(16, 48, 108, 0.56)",
    cardBorder: "rgba(186, 230, 253, 0.22)",
    cardSelectedBorder: "rgba(147, 213, 255, 0.62)",
    cardSelectedGlow: "0 18px 44px -12px rgba(56, 189, 248, 0.30), inset 0 1px 0 rgba(232, 247, 255, 0.55)",
    titleColor: "#F8FCFF",
    subColor: "#D8ECFF",
    pillBg: "rgba(255, 255, 255, 0.17)",
    pillText: "#FFFFFF",
    badgeText: "Trời quang",
  },
  AMBER_SUNSET_SKY: {
    backdropStyle:
      "radial-gradient(125% 140% at 18% 12%, rgba(245, 146, 86, 0.36) 0%, rgba(79, 53, 118, 0.93) 58%, rgba(28, 27, 62, 0.98) 100%)",
    stageBackdropStyle:
      "radial-gradient(95% 80% at 85% 24%, rgba(251, 156, 94, 0.42) 0%, rgba(217, 108, 118, 0.18) 32%, transparent 62%), radial-gradient(100% 90% at 14% 12%, rgba(92, 62, 138, 0.5) 0%, transparent 62%), linear-gradient(158deg, #4B3170 0%, #2B2152 54%, #171436 100%)",
    rimShadow:
      "inset 0 1px 0 rgba(255, 222, 196, 0.38), inset 0 -1px 0 rgba(255, 255, 255, 0.1), 0 10px 26px -8px rgba(42, 28, 74, 0.48)",
    borderColor: "rgba(251, 182, 142, 0.32)",
    cardBg: "rgba(24, 19, 52, 0.44)",
    cardSelectedBg: "rgba(44, 30, 74, 0.58)",
    cardBorder: "rgba(253, 210, 182, 0.20)",
    cardSelectedBorder: "rgba(251, 182, 142, 0.56)",
    cardSelectedGlow: "0 18px 44px -12px rgba(245, 146, 86, 0.28), inset 0 1px 0 rgba(255, 226, 204, 0.5)",
    titleColor: "#FFF9F5",
    subColor: "#E8DCF8",
    pillBg: "rgba(255, 232, 214, 0.17)",
    pillText: "#FFF2E6",
    badgeText: "Hoàng hôn",
  },
  VELVET_STARLIGHT_NIGHT: {
    backdropStyle:
      "radial-gradient(125% 135% at 84% 15%, rgba(69, 121, 210, 0.28) 0%, rgba(17, 26, 46, 0.95) 55%, rgba(10, 15, 28, 0.99) 100%)",
    stageBackdropStyle:
      "radial-gradient(85% 70% at 86% 12%, rgba(114, 162, 245, 0.30) 0%, rgba(52, 92, 174, 0.14) 36%, transparent 64%), radial-gradient(100% 80% at 15% 88%, rgba(30, 58, 118, 0.35) 0%, transparent 60%), linear-gradient(160deg, #131E38 0%, #0D1528 52%, #070C17 100%)",
    rimShadow:
      "inset 0 1px 0 rgba(199, 221, 255, 0.28), inset 0 -1px 0 rgba(255, 255, 255, 0.07), 0 12px 28px -8px rgba(6, 10, 20, 0.62)",
    borderColor: "rgba(148, 184, 246, 0.28)",
    cardBg: "rgba(9, 15, 29, 0.48)",
    cardSelectedBg: "rgba(19, 32, 60, 0.62)",
    cardBorder: "rgba(165, 198, 252, 0.18)",
    cardSelectedBorder: "rgba(148, 184, 246, 0.54)",
    cardSelectedGlow: "0 18px 44px -12px rgba(78, 134, 230, 0.28), inset 0 1px 0 rgba(214, 232, 255, 0.44)",
    titleColor: "#F5F8FF",
    subColor: "#C5D4EC",
    pillBg: "rgba(191, 219, 254, 0.15)",
    pillText: "#EBF3FF",
    badgeText: "Đêm sao",
  },
  MISTY_RAIN_GLASS: {
    backdropStyle:
      "radial-gradient(130% 140% at 80% 0%, rgba(165, 208, 235, 0.3) 0%, rgba(36, 68, 96, 0.93) 55%, rgba(21, 39, 58, 0.98) 100%)",
    stageBackdropStyle:
      "radial-gradient(95% 75% at 82% 6%, rgba(186, 224, 246, 0.32) 0%, rgba(108, 162, 196, 0.14) 36%, transparent 62%), radial-gradient(100% 85% at 12% 85%, rgba(44, 92, 124, 0.36) 0%, transparent 60%), linear-gradient(160deg, #224461 0%, #173047 54%, #0E1F30 100%)",
    rimShadow:
      "inset 0 1.5px 0 rgba(235, 248, 255, 0.45), inset 0 -1px 0 rgba(186, 226, 250, 0.14), 0 10px 26px -8px rgba(17, 36, 54, 0.48)",
    borderColor: "rgba(179, 220, 245, 0.36)",
    cardBg: "rgba(14, 30, 46, 0.44)",
    cardSelectedBg: "rgba(24, 52, 76, 0.58)",
    cardBorder: "rgba(196, 230, 250, 0.22)",
    cardSelectedBorder: "rgba(179, 220, 245, 0.60)",
    cardSelectedGlow: "0 18px 44px -12px rgba(147, 207, 242, 0.28), inset 0 1px 0 rgba(235, 248, 255, 0.54)",
    titleColor: "#F7FCFF",
    subColor: "#D3E6F3",
    pillBg: "rgba(226, 244, 255, 0.17)",
    pillText: "#F0F9FF",
    badgeText: "Mưa dịu",
  },
  FESTIVE_ROYAL_GLASS: {
    backdropStyle:
      "radial-gradient(125% 140% at 88% 12%, rgba(238, 184, 68, 0.32) 0%, rgba(44, 28, 22, 0.95) 56%, rgba(20, 15, 16, 0.99) 100%)",
    stageBackdropStyle:
      "radial-gradient(95% 78% at 88% 10%, rgba(247, 198, 86, 0.38) 0%, rgba(212, 146, 44, 0.14) 34%, transparent 62%), radial-gradient(95% 85% at 10% 88%, rgba(124, 72, 34, 0.34) 0%, transparent 60%), linear-gradient(160deg, #352119 0%, #221614 54%, #120D0E 100%)",
    rimShadow:
      "inset 0 1px 0 rgba(255, 230, 165, 0.44), inset 0 -1px 0 rgba(245, 185, 66, 0.14), 0 12px 28px -8px rgba(24, 14, 10, 0.58)",
    borderColor: "rgba(238, 190, 92, 0.42)",
    cardBg: "rgba(22, 15, 14, 0.46)",
    cardSelectedBg: "rgba(44, 29, 20, 0.62)",
    cardBorder: "rgba(248, 214, 134, 0.22)",
    cardSelectedBorder: "rgba(245, 198, 96, 0.62)",
    cardSelectedGlow: "0 18px 44px -12px rgba(238, 184, 68, 0.30), inset 0 1px 0 rgba(255, 234, 178, 0.55)",
    titleColor: "#FFFDF6",
    subColor: "#F2DFBA",
    pillBg: "rgba(247, 206, 104, 0.2)",
    pillText: "#FFE9B0",
    badgeText: "Ưu đãi lễ hội",
  },
}

export function getAtmosphereVisuals(sceneKey?: CtaSceneKey | null): SceneVisualPalette {
  if (!sceneKey) return SCENE_PALETTES.CERULEAN_NOON_SKY
  return SCENE_PALETTES[sceneKey] ?? SCENE_PALETTES.CERULEAN_NOON_SKY
}

/**
 * Full-bleed lightweight SVG weather panorama rendered behind the ENTIRE Pricing Modal
 * and Pricing Cards showcase so frosted glass cards refract living sky, clouds, rain, or stars.
 */
export function AtmosphereStageCanvas({ sceneKey }: { sceneKey: CtaSceneKey }) {
  if (sceneKey === "VELVET_STARLIGHT_NIGHT") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 960 560"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
      >
        <circle cx="835" cy="96" r="115" fill="url(#stageNightHalo)" fillOpacity="0.42" />
        <circle cx="835" cy="96" r="34" fill="#E6ECF8" fillOpacity="0.88" />
        <circle cx="825" cy="86" r="6" fill="#B9C6DF" fillOpacity="0.52" />
        <circle cx="848" cy="105" r="4.5" fill="#B9C6DF" fillOpacity="0.45" />
        <g fill="#E2EDFF">
          <path className="liquid-star-breathe" d="M110 72L112 79L119 81L112 83L110 90L108 83L101 81L108 79Z" fillOpacity="0.88" />
          <path d="M295 48L296.5 53L301.5 54.5L296.5 56L295 61L293.5 56L288.5 54.5L293.5 53Z" fillOpacity="0.72" />
          <path className="liquid-star-breathe" d="M565 64L567 70L573 72L567 74L565 80L563 74L557 72L563 70Z" fillOpacity="0.82" />
          <path d="M712 138L713.5 142.5L718 144L713.5 145.5L712 150L710.5 145.5L706 144L710.5 142.5Z" fillOpacity="0.7" />
          <circle cx="195" cy="148" r="1.8" fillOpacity="0.6" />
          <circle cx="428" cy="112" r="1.5" fillOpacity="0.55" />
          <circle cx="662" cy="52" r="1.6" fillOpacity="0.65" />
          <circle cx="88" cy="280" r="1.4" fillOpacity="0.45" />
          <circle cx="905" cy="240" r="1.6" fillOpacity="0.5" />
          <circle cx="490" cy="485" r="1.5" fillOpacity="0.4" />
        </g>
        <path
          d="M0 560V482C62 454 146 446 226 468C294 434 390 428 468 456C548 424 646 426 724 462C798 432 886 438 960 472V560H0Z"
          fill="#4A74B8"
          fillOpacity="0.14"
        />
        <defs>
          <radialGradient id="stageNightHalo" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(835 96) scale(115)">
            <stop stopColor="#9CC0FF" />
            <stop offset="1" stopColor="#9CC0FF" stopOpacity="0" />
          </radialGradient>
        </defs>
      </svg>
    )
  }

  if (sceneKey === "MISTY_RAIN_GLASS") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 960 560"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
      >
        <g stroke="#DCF2FF" strokeOpacity="0.24" strokeWidth="1.3" strokeLinecap="round">
          <line x1="95" y1="22" x2="62" y2="122" />
          <line x1="184" y1="74" x2="152" y2="170" />
          <line x1="278" y1="16" x2="248" y2="112" />
          <line x1="392" y1="54" x2="360" y2="152" />
          <line x1="510" y1="20" x2="478" y2="118" />
          <line x1="636" y1="60" x2="604" y2="158" />
          <line x1="752" y1="18" x2="718" y2="124" />
          <line x1="868" y1="48" x2="834" y2="152" />
          <line x1="138" y1="265" x2="108" y2="358" />
          <line x1="342" y1="295" x2="310" y2="392" />
          <line x1="588" y1="248" x2="556" y2="345" />
          <line x1="818" y1="276" x2="786" y2="376" />
        </g>
        <g fill="#E6F6FF">
          <circle cx="152" cy="112" r="3" fillOpacity="0.26" />
          <circle cx="445" cy="96" r="2.4" fillOpacity="0.24" />
          <circle cx="792" cy="148" r="3.6" fillOpacity="0.28" />
          <circle cx="674" cy="390" r="2.8" fillOpacity="0.22" />
          <circle cx="242" cy="415" r="3.2" fillOpacity="0.22" />
        </g>
        <path
          d="M0 560V468C76 426 178 420 264 452C342 412 454 406 544 446C632 404 748 408 836 446C884 426 926 422 960 434V560H0Z"
          fill="#B9D9EE"
          fillOpacity="0.18"
        />
      </svg>
    )
  }

  if (sceneKey === "FESTIVE_ROYAL_GLASS") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 960 560"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
      >
        <circle cx="845" cy="96" r="140" fill="#F5B942" fillOpacity="0.16" />
        <circle cx="115" cy="485" r="160" fill="#D98A32" fillOpacity="0.12" />
        <g stroke="#F8D27C" strokeOpacity="0.28" strokeWidth="1.2">
          <path d="M620 220C705 162 795 104 935 32" />
          <path d="M675 268C758 214 840 160 955 96" strokeOpacity="0.16" />
          <circle cx="792" cy="112" r="14" fill="#F8D27C" fillOpacity="0.12" />
          <circle cx="868" cy="68" r="20" fill="#F8D27C" fillOpacity="0.14" />
          <circle cx="718" cy="160" r="10" fill="#F8D27C" fillOpacity="0.1" />
        </g>
        <g fill="#FFE4A3">
          <path className="liquid-star-breathe" d="M135 88L137 94L143 96L137 98L135 104L133 98L127 96L133 94Z" fillOpacity="0.72" />
          <path d="M542 64L543.5 69L548.5 70.5L543.5 72L542 77L540.5 72L535.5 70.5L540.5 69Z" fillOpacity="0.65" />
          <path className="liquid-star-breathe" d="M884 222L886 228L892 230L886 232L884 238L882 232L876 230L882 228Z" fillOpacity="0.6" />
        </g>
      </svg>
    )
  }

  const isMorning = sceneKey === "GOLDEN_MORNING_SKY"
  const isSunset = sceneKey === "AMBER_SUNSET_SKY"
  const orbColor = isMorning ? "#FDE08D" : isSunset ? "#FDBA8C" : "#C9ECFF"
  const cloudBack = isSunset ? "#C49BC8" : "#A5D0F2"
  const cloudFront = isSunset ? "#F8D7C8" : "#EAF6FF"

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 960 560"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-95"
    >
      <circle cx="835" cy={isSunset ? "165" : "92"} r="135" fill={orbColor} fillOpacity="0.16" />
      <circle cx="835" cy={isSunset ? "165" : "92"} r="74" fill={orbColor} fillOpacity="0.24" />
      <circle cx="835" cy={isSunset ? "165" : "92"} r="32" fill={orbColor} fillOpacity="0.82" />
      <path
        d="M0 560V458C68 416 164 412 246 446C318 402 426 396 516 438C604 394 714 396 804 436C858 410 914 406 960 422V560H0Z"
        fill={cloudBack}
        fillOpacity="0.22"
      />
      <path
        d="M0 560V496C84 462 184 462 272 492C358 454 468 454 556 488C646 452 758 456 848 488C888 470 926 468 960 478V560H0Z"
        fill={cloudFront}
        fillOpacity="0.26"
      />
    </svg>
  )
}

export function AtmosphericWeatherStage({
  atmosphere,
  className = "",
  children,
}: {
  atmosphere: CtaAtmosphere | null
  className?: string
  children: ReactNode
}) {
  const sceneKey: CtaSceneKey = atmosphere?.sceneKey ?? "CERULEAN_NOON_SKY"
  const palette = getAtmosphereVisuals(sceneKey)

  return (
    <div
      style={{
        background: palette.stageBackdropStyle,
        boxShadow: palette.rimShadow,
        borderColor: palette.borderColor,
      }}
      className={`relative overflow-hidden border ${className}`}
    >
      <AtmosphereStageCanvas sceneKey={sceneKey} />
      <div className="relative z-10">{children}</div>
    </div>
  )
}

function SceneDioramaArtwork({ sceneKey }: { sceneKey: CtaSceneKey }) {
  if (sceneKey === "VELVET_STARLIGHT_NIGHT") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 120 68"
        fill="none"
        className="pointer-events-none absolute right-0 top-0 h-full w-32 opacity-90"
      >
        <circle cx="96" cy="20" r="24" fill="url(#nightHalo)" fillOpacity="0.32" />
        <circle cx="96" cy="20" r="10.5" fill="#E6ECF8" fillOpacity="0.92" />
        <circle cx="93" cy="17" r="2" fill="#B9C6DF" fillOpacity="0.65" />
        <circle cx="99.5" cy="22.5" r="1.5" fill="#B9C6DF" fillOpacity="0.55" />
        <path
          className="liquid-star-breathe"
          d="M64 14L65.1 17.4L68.5 18.5L65.1 19.6L64 23L62.9 19.6L59.5 18.5L62.9 17.4Z"
          fill="#FFFFFF"
        />
        <path
          d="M46 28L46.7 30.2L48.9 30.9L46.7 31.6L46 33.8L45.3 31.6L43.1 30.9L45.3 30.2Z"
          fill="#DCE8FF"
          fillOpacity="0.88"
        />
        <path
          d="M77 39L77.6 40.8L79.4 41.4L77.6 42L77 43.8L76.4 42L74.6 41.4L76.4 40.8Z"
          fill="#FFFFFF"
          fillOpacity="0.82"
        />
        <defs>
          <radialGradient id="nightHalo" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(96 20) scale(24)">
            <stop stopColor="#9CC0FF" />
            <stop offset="1" stopColor="#9CC0FF" stopOpacity="0" />
          </radialGradient>
        </defs>
      </svg>
    )
  }

  if (sceneKey === "MISTY_RAIN_GLASS") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 128 68"
        fill="none"
        className="pointer-events-none absolute right-0 top-0 h-full w-36 opacity-90"
      >
        <path
          d="M52 68C53.2 61.5 58.6 58.2 64.2 59.4C67.1 55.6 72.4 54.4 76.6 56.4C80 52.8 85.6 52.2 89.6 54.9C93.2 50.8 99.6 50 104.2 52.8C107.2 48.2 113 46.8 118 49C117.2 44 119.6 38.8 124 36.2L128 34V68H52Z"
          fill="#B9D9EE"
          fillOpacity="0.24"
        />
        <g stroke="#E2F3FF" strokeOpacity="0.45" strokeWidth="1.15" strokeLinecap="round">
          <line x1="62" y1="10" x2="56" y2="25" />
          <line x1="78" y1="6" x2="71" y2="24" />
          <line x1="94" y1="12" x2="87" y2="29" />
          <line x1="110" y1="8" x2="103" y2="26" />
          <line x1="70" y1="32" x2="64" y2="47" />
          <line x1="99" y1="35" x2="93" y2="50" />
        </g>
        <circle cx="84" cy="15" r="1.6" fill="#F0F9FF" fillOpacity="0.62" />
        <circle cx="107" cy="29" r="1.2" fill="#F0F9FF" fillOpacity="0.5" />
      </svg>
    )
  }

  if (sceneKey === "FESTIVE_ROYAL_GLASS") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 124 68"
        fill="none"
        className="pointer-events-none absolute right-0 top-0 h-full w-32 opacity-90"
      >
        <circle cx="96" cy="22" r="24" fill="#F5B942" fillOpacity="0.16" />
        <g stroke="#F8D27C" strokeOpacity="0.42" strokeWidth="1.1">
          <path d="M72 56C82 44 92 33 116 14" />
          <circle cx="92" cy="33" r="4.5" fill="#F8D27C" fillOpacity="0.18" />
          <circle cx="105" cy="22" r="5.5" fill="#F8D27C" fillOpacity="0.22" />
          <circle cx="81" cy="44" r="3.5" fill="#F8D27C" fillOpacity="0.15" />
        </g>
        <path
          d="M62 18L63 21L66 22L63 23L62 26L61 23L58 22L61 21Z"
          fill="#FFE4A3"
          fillOpacity="0.85"
        />
      </svg>
    )
  }

  const isMorning = sceneKey === "GOLDEN_MORNING_SKY"
  const isSunset = sceneKey === "AMBER_SUNSET_SKY"
  const orbColor = isMorning ? "#FDE08D" : isSunset ? "#FDBA8C" : "#E0F4FF"

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 128 68"
      fill="none"
      className="pointer-events-none absolute right-0 bottom-0 h-full w-36 opacity-95"
    >
      <circle cx="98" cy={isSunset ? "36" : "19"} r="24" fill={orbColor} fillOpacity="0.16" />
      <circle cx="98" cy={isSunset ? "36" : "19"} r="15" fill={orbColor} fillOpacity="0.24" />
      <circle cx="98" cy={isSunset ? "36" : "19"} r="8.5" fill={orbColor} fillOpacity="0.88" />
      <path
        d="M40 68C41.2 61.8 46.5 58.2 52.2 59.2C54.8 55.4 60 54 64.2 55.9C67.4 52.4 72.8 51.8 76.8 54.4C80 51 85.2 50.4 89.2 52.8C92.8 48.2 99.6 47.6 104 50.9C107.2 46.5 112.8 45.2 117.4 47.3C116.1 42.5 118.2 37 122.5 34.5L128 31.5V68H40Z"
        fill="#B6D8F2"
        fillOpacity="0.34"
      />
      <path
        d="M50 68C51.5 63.4 56.5 61.1 61.4 62.4C64.2 59 69.5 58.2 73.4 60.5C76.6 57.2 82 56.6 85.9 59.4C89 55.7 94.4 54.8 98.6 57.2C102.1 53 108.5 52.4 112.8 55.3C115.3 51.1 120.3 49.1 125 50.5L128 48V68H50Z"
        fill="#EFF8FF"
        fillOpacity="0.52"
      />
    </svg>
  )
}

export function AtmosphericUpgradeCTA({
  atmosphere,
  proPlan,
  premiumPlan,
  currentPlanCode = "FREE",
  variant = "popover",
  collapsed = false,
  onUpgradeClick,
}: {
  atmosphere: CtaAtmosphere | null
  proPlan?: BillingCatalogPlan | null
  premiumPlan?: BillingCatalogPlan | null
  currentPlanCode?: string
  variant?: "sidebar" | "popover" | "hero"
  collapsed?: boolean
  onUpgradeClick: (targetPlan: "PRO" | "PREMIUM") => void
}) {
  const planUpper = currentPlanCode.toUpperCase()
  if (planUpper === "PREMIUM" && variant !== "hero") {
    return null
  }

  const targetPlan: "PRO" | "PREMIUM" = planUpper === "PRO" ? "PREMIUM" : "PRO"
  const activeTargetPlan = targetPlan === "PRO" ? proPlan : premiumPlan
  const sceneKey: CtaSceneKey = atmosphere?.sceneKey ?? "CERULEAN_NOON_SKY"
  const palette = SCENE_PALETTES[sceneKey] ?? SCENE_PALETTES.CERULEAN_NOON_SKY

  const hasSale = Boolean(activeTargetPlan?.campaignActive && activeTargetPlan.salePriceVnd != null)
  const displayPrice = activeTargetPlan
    ? formatVnd(activeTargetPlan.effectiveMonthlyVnd)
    : targetPlan === "PRO"
      ? formatVnd(99_000)
      : formatVnd(249_000)
  const strikePrice =
    hasSale && activeTargetPlan && activeTargetPlan.listPriceVnd > activeTargetPlan.effectiveMonthlyVnd
      ? formatVnd(activeTargetPlan.listPriceVnd)
      : null
  const activeCampaignLabel = activeTargetPlan?.campaignLabel ?? proPlan?.campaignLabel ?? null

  const weatherBadge =
    atmosphere?.temperatureC != null
      ? `${atmosphere.regionLabel} · ${Math.round(atmosphere.temperatureC)}°C`
      : palette.badgeText

  if (variant === "sidebar" && collapsed) {
    return (
      <button
        type="button"
        onClick={() => onUpgradeClick(targetPlan)}
        title={`Nâng cấp ${targetPlan === "PRO" ? "Pro" : "Premium"} (${displayPrice}/tháng)`}
        aria-label={`Nâng cấp gói ${targetPlan}`}
        style={{
          background: palette.backdropStyle,
          boxShadow: palette.rimShadow,
          borderColor: palette.borderColor,
        }}
        className="relative grid h-9 w-9 mx-auto place-items-center rounded-[10px] border overflow-hidden transition-transform duration-150 hover:scale-[1.03] active:scale-[0.97] cursor-pointer"
      >
        <ArrowUpRight className="h-4 w-4 text-white" strokeWidth={2.1} aria-hidden="true" />
      </button>
    )
  }

  if (variant === "sidebar") {
    return (
      <button
        type="button"
        onClick={() => onUpgradeClick(targetPlan)}
        style={{
          background: palette.backdropStyle,
          boxShadow: palette.rimShadow,
          borderColor: palette.borderColor,
        }}
        className="group relative w-full text-left rounded-[12px] border px-3 py-2.5 overflow-hidden backdrop-blur-md transition-transform duration-150 hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
      >
        <span
          aria-hidden="true"
          className="liquid-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-14 bg-white/20 blur-[2px]"
        />
        <SceneDioramaArtwork sceneKey={sceneKey} />
        <div className="relative z-10 pr-8">
          <div className="flex items-center gap-1.5">
            <span
              style={{ color: palette.titleColor }}
              className="text-[12.5px] font-semibold leading-tight"
            >
              {targetPlan === "PRO" ? "Nâng cấp Pro" : "Lên gói Premium"}
            </span>
            {activeCampaignLabel && (
              <span
                style={{ background: palette.pillBg, color: palette.pillText }}
                className="rounded-full px-1.5 py-0.5 text-[9.5px] font-medium truncate max-w-[110px]"
              >
                {activeCampaignLabel}
              </span>
            )}
          </div>
          <div
            style={{ color: palette.subColor }}
            className="mt-1 flex items-baseline gap-1.5 text-[11.5px] font-mono tnum"
          >
            <span className="font-semibold text-white">{displayPrice}</span>
            {strikePrice && <span className="line-through opacity-70 text-[10.5px]">{strikePrice}</span>}
            <span className="opacity-80 font-sans text-[10.5px]">/ tháng</span>
          </div>
        </div>
      </button>
    )
  }

  if (variant === "hero") {
    return (
      <div
        style={{
          background: palette.backdropStyle,
          boxShadow: palette.rimShadow,
          borderColor: palette.borderColor,
        }}
        className="relative rounded-[16px] border px-5 py-4 overflow-hidden backdrop-blur-md"
      >
        <span
          aria-hidden="true"
          className="liquid-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-20 bg-white/18 blur-[3px]"
        />
        <SceneDioramaArtwork sceneKey={sceneKey} />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 pr-16">
          <div className="space-y-1 max-w-[540px]">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                style={{ color: palette.titleColor }}
                className="text-[16px] sm:text-[17px] font-semibold tracking-tight leading-snug"
              >
                {atmosphere?.headlineVi ?? "Nâng cấp trải nghiệm phân tích AIInvest"}
              </h2>
              <span
                style={{ background: palette.pillBg, color: palette.pillText }}
                className="rounded-full px-2.5 py-0.5 text-[11px] font-medium tnum"
              >
                {activeCampaignLabel || weatherBadge}
              </span>
            </div>
            <p style={{ color: palette.subColor }} className="text-[13px] leading-relaxed">
              {atmosphere?.sublineVi ??
                "Mở khóa hạn mức Token tuần gấp 8.8 đến 28 lần · Thanh toán VietQR kích hoạt tự động trong 3 giây."}
            </p>
          </div>
        </div>
      </div>
    )
  }

  // Default: "popover" card inside TokenMeterPopover
  return (
    <button
      type="button"
      onClick={() => onUpgradeClick(targetPlan)}
      style={{
        background: palette.backdropStyle,
        boxShadow: palette.rimShadow,
        borderColor: palette.borderColor,
      }}
      className="group relative w-full text-left rounded-[13px] border p-3.5 overflow-hidden backdrop-blur-md transition-transform duration-150 hover:scale-[1.01] active:scale-[0.99] cursor-pointer"
    >
      <span
        aria-hidden="true"
        className="liquid-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-16 bg-white/20 blur-[2px]"
      />
      <SceneDioramaArtwork sceneKey={sceneKey} />
      <div className="relative z-10 space-y-1.5 pr-10">
        <div className="flex items-center gap-1.5">
          <span
            style={{ background: palette.pillBg, color: palette.pillText }}
            className="rounded-full px-2 py-0.5 text-[10px] font-medium tnum"
          >
            {activeCampaignLabel || weatherBadge}
          </span>
        </div>
        <div style={{ color: palette.titleColor }} className="text-[13.5px] font-semibold leading-snug">
          {targetPlan === "PRO"
            ? atmosphere?.headlineVi ?? "Mở rộng x8.8 hạn mức cùng Pro"
            : "Mở rộng x3.2 hạn mức lên Premium"}
        </div>
        <div
          style={{ color: palette.subColor }}
          className="flex items-center justify-between gap-2 pt-0.5 text-[12px]"
        >
          <span className="font-mono tnum">
            <strong className="text-white font-semibold">{displayPrice}</strong>
            {strikePrice && <span className="ml-1.5 line-through opacity-75 text-[11px]">{strikePrice}</span>}
            <span className="font-sans opacity-85"> / tháng</span>
          </span>
          <span
            style={{ background: palette.pillBg, color: palette.pillText }}
            className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium group-hover:translate-x-0.5 transition-transform"
          >
            <span>Nâng cấp</span>
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </div>
      </div>
    </button>
  )
}

export function AtmosphericModalHeader({
  titleId,
  title,
  atmosphere,
  campaignLabel,
}: {
  titleId: string
  title: string
  atmosphere: CtaAtmosphere | null
  campaignLabel?: string | null
}) {
  const sceneKey: CtaSceneKey = atmosphere?.sceneKey ?? "CERULEAN_NOON_SKY"
  const palette = SCENE_PALETTES[sceneKey] ?? SCENE_PALETTES.CERULEAN_NOON_SKY
  const weatherBadge =
    atmosphere?.temperatureC != null
      ? `${atmosphere.regionLabel} · ${Math.round(atmosphere.temperatureC)}°C`
      : palette.badgeText

  return (
    <div
      style={{
        background: palette.backdropStyle,
        boxShadow: palette.rimShadow,
        borderColor: palette.borderColor,
      }}
      className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b px-5 py-4 overflow-hidden backdrop-blur-md"
    >
      <span
        aria-hidden="true"
        className="liquid-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-24 bg-white/18 blur-[3px]"
      />
      <SceneDioramaArtwork sceneKey={sceneKey} />
      <div className="relative z-10 min-w-0 pr-8 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            id={titleId}
            style={{ color: palette.titleColor }}
            className="text-[16.5px] sm:text-[17.5px] font-semibold tracking-tight leading-snug"
          >
            {title}
          </h1>
          <span
            style={{ background: palette.pillBg, color: palette.pillText }}
            className="rounded-full px-2.5 py-0.5 text-[11px] font-medium tnum shrink-0"
          >
            {campaignLabel || weatherBadge}
          </span>
        </div>
        <p style={{ color: palette.subColor }} className="text-[12.5px] leading-snug truncate">
          {atmosphere?.sublineVi ??
            "Mở rộng hạn mức phân tích doanh nghiệp · Thanh toán VietQR kích hoạt tự động"}
        </p>
      </div>
      <form method="dialog" className="relative z-10 shrink-0">
        <button
          type="submit"
          value="close"
          autoFocus
          aria-label="Đóng cửa sổ nâng cấp"
          className="grid h-8 w-8 place-items-center rounded-full border border-white/25 bg-black/20 text-white/90 backdrop-blur-sm hover:bg-black/35 hover:text-white cursor-pointer transition-colors"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  )
}
