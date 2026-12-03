import type { Metadata } from "next";
import { cookies } from "next/headers";
import { NlmLandingHeader } from "@/components/landing-nlm/landing-header";
import { NlmHeroSection } from "@/components/landing-nlm/hero-section";
import { NlmFeaturesSection } from "@/components/landing-nlm/features-section";
import { NlmPrivacySection } from "@/components/landing-nlm/privacy-section";
import { NlmUseCasesSection } from "@/components/landing-nlm/use-cases-section";
import { NlmLandingFooter } from "@/components/landing-nlm/landing-footer";
import { landingCopy, type LandingLanguage } from "@/lib/landing-copy";
import { landingDetails } from "@/lib/landing-details";
import { landingStructuredData, localizedMetadata, serializeStructuredData } from "@/lib/seo";

type Props = { searchParams: Promise<{ lang?: string | string[] }> };

async function getLanguage(searchParams: Props["searchParams"]): Promise<LandingLanguage> {
  const { lang } = await searchParams;
  const requested = Array.isArray(lang) ? lang[0] : lang;
  if (requested === "en" || requested === "zh") return requested;
  return (await cookies()).get("financial-bot-language")?.value === "en" ? "en" : "zh";
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const language = await getLanguage(searchParams);
  const copy = landingCopy[language];
  return localizedMetadata({ path: "/landing", language, title: copy.title, description: copy.description });
}

export default async function LandingPage({ searchParams }: Props) {
  const language = await getLanguage(searchParams);
  const copy = landingCopy[language];
  const detail = landingDetails[language];
  const structuredData = landingStructuredData(language, copy.description);
  const faqData = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: language === "zh" ? "zh-CN" : "en",
    mainEntity: detail.faqs.map((item) => ({
      "@type": "Question",
      name: item.title,
      acceptedAnswer: { "@type": "Answer", text: item.body },
    })),
  };

  return (
    <div id="top" className="nlm-surface min-h-screen bg-transparent text-gray-950" lang={language === "zh" ? "zh-CN" : "en"}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeStructuredData([structuredData, faqData]) }} />
      <NlmLandingHeader language={language} />
      <main id="main-landing">
        <NlmHeroSection language={language} />
        <NlmFeaturesSection language={language} />
        <NlmPrivacySection language={language} />
        <NlmUseCasesSection language={language} />
      </main>
      <NlmLandingFooter language={language} />
    </div>
  );
}
