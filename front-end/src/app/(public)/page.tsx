"use client"

import { useRouter } from "@/lib/router"
import "./_components/landing/landing.css"
import { LandingHeader } from "./_components/landing/LandingHeader"
import { HeroKineticStage } from "./_components/landing/HeroKineticStage"
import { LiquidShowcaseStage } from "./_components/landing/LiquidShowcaseStage"
import { EvidenceScannerBelt } from "./_components/landing/EvidenceScannerBelt"
import { AgentStack3D } from "./_components/landing/AgentStack3D"
import { LandingFooter } from "./_components/landing/LandingFooter"

export default function Landing() {
  const { navigate } = useRouter()

  return (
    <div className="ai-landing">
      <LandingHeader onNavigate={navigate} />
      <main>
        <HeroKineticStage onNavigate={navigate} />
        <LiquidShowcaseStage onNavigate={navigate} />
        <EvidenceScannerBelt />
        <AgentStack3D />
      </main>
      <LandingFooter onNavigate={navigate} />
    </div>
  )
}
