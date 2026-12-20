"use client"

import { useRouter } from "@/lib/router"
import "./landing.css"
import { LandingHeader } from "./LandingHeader"
import { HeroKineticStage } from "./HeroKineticStage"
import { LiquidShowcaseStage } from "./LiquidShowcaseStage"
import { EvidenceScannerBelt } from "./EvidenceScannerBelt"
import { AgentStack3D } from "./AgentStack3D"
import { LandingFooter } from "./LandingFooter"
import { LandingQuestions } from "./LandingQuestions"

export function LandingClient() {
  const { navigate } = useRouter()

  return (
    <div className="ai-landing">
      <LandingHeader onNavigate={navigate} />
      <main id="landing-main" tabIndex={-1}>
        <HeroKineticStage onNavigate={navigate} />
        <LiquidShowcaseStage onNavigate={navigate} />
        <EvidenceScannerBelt />
        <AgentStack3D />
        <LandingQuestions />
      </main>
      <LandingFooter onNavigate={navigate} />
    </div>
  )
}
