import { useEffect } from 'react';
import AboutHero from '@/components/about/AboutHero';
import MissionSection from '@/components/about/MissionSection';
import BrandCoverSection from '@/components/about/BrandCoverSection';
import TimelineSection from '@/components/about/TimelineSection';
import PrinciplesSection from '@/components/about/PrinciplesSection';
import StatsBar from '@/components/about/StatsBar';
import ContactSection from '@/components/about/ContactSection';

export default function About() {
  useEffect(() => {
    const prev = document.title;
    document.title = '关于 · Engintel 引擎数智 — Aivoya 背后的团队';
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <>
      <AboutHero />
      <MissionSection />
      <BrandCoverSection />
      <TimelineSection />
      <PrinciplesSection />
      <StatsBar />
      <ContactSection />
    </>
  );
}
