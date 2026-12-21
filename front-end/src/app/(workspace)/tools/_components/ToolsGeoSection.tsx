import NextLink from "next/link"
import { ArrowUpRight } from "lucide-react"
import { serializeJsonLd, SITE_URL } from "@/lib/seo/site"

export interface ToolsGeoFaq {
  question: string
  answer: string
}

export interface ToolsGeoProps {
  appName: string
  appDescription: string
  canonicalUrl: string
  heading: string
  answerFirstSummary: string
  faqs: ToolsGeoFaq[]
  relatedLinks?: Array<{ label: string; href: string }>
}

/**
 * Frameless, zero-clutter Answer-First GEO + SoftwareApplication/FAQPage JSON-LD block
 * rendered cleanly below the interactive workbench to capture #1 Google & LLM answers
 * (ChatGPT, Perplexity, Gemini, Claude) without disturbing above-the-fold Operate UX.
 */
export function ToolsGeoSection({
  appName,
  appDescription,
  canonicalUrl,
  heading,
  answerFirstSummary,
  faqs,
  relatedLinks = [],
}: ToolsGeoProps) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: appName,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        inLanguage: "vi-VN",
        url: canonicalUrl,
        description: appDescription,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "VND",
        },
        publisher: {
          "@type": "Organization",
          "@id": `${SITE_URL}/#organization`,
          name: "AIInvest Việt Nam",
          url: SITE_URL,
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  }

  return (
    <section
      aria-labelledby="tools-geo-heading"
      className="border-t border-line bg-paper/20 px-5 py-6 lg:px-6 space-y-5"
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <div className="max-w-4xl space-y-2">
        <h2 id="tools-geo-heading" className="text-[14.5px] font-semibold text-ink">
          {heading}
        </h2>
        <p className="text-[13px] leading-[1.7] text-ink-2">{answerFirstSummary}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-4 border-t border-line/70 pt-4">
        {faqs.map((item) => (
          <div key={item.question} className="space-y-1">
            <h3 className="text-[13px] font-semibold text-ink leading-snug">{item.question}</h3>
            <p className="text-[12.5px] leading-relaxed text-secondary">{item.answer}</p>
          </div>
        ))}
      </div>

      {relatedLinks.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line/70 pt-3.5 text-[12px]">
          <span className="text-muted">Liên kết phân tích liên quan:</span>
          {relatedLinks.map((link) => (
            <NextLink
              key={link.href}
              href={link.href}
              className="inline-flex items-center gap-0.5 font-medium text-mineral hover:underline"
            >
              <span>{link.label}</span>
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          ))}
        </div>
      )}
    </section>
  )
}
