import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import ArchHero from '@/components/architecture/ArchHero';
import OverviewSection from '@/components/architecture/OverviewSection';
import SystemLayers from '@/components/architecture/SystemLayers';
import AgentSquad from '@/components/architecture/AgentSquad';
import EvidenceChain from '@/components/architecture/EvidenceChain';
import FoundationSection from '@/components/architecture/FoundationSection';
import ArchCTA from '@/components/architecture/ArchCTA';

const PAGE_TITLE = '架构 · Aivoya — 五层架构、八个智能体、一条证据链';

export default function Architecture() {
  const location = useLocation();

  // SEO title
  useEffect(() => {
    const prev = document.title;
    document.title = PAGE_TITLE;
    return () => {
      document.title = prev;
    };
  }, []);

  // 支持 #agents 锚点（首页 8 Agent 星群跳转 /architecture#agents）
  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [location.hash]);

  return (
    <>
      <ArchHero />
      <OverviewSection />
      <SystemLayers />
      <AgentSquad />
      <EvidenceChain />
      <FoundationSection />
      <ArchCTA />
    </>
  );
}
