import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import SolutionsHero from '@/components/solutions/SolutionsHero';
import IndustryGrid from '@/components/solutions/IndustryGrid';
import RoleTabs from '@/components/solutions/RoleTabs';
import ChannelMix from '@/components/solutions/ChannelMix';
import CaseTimeline from '@/components/solutions/CaseTimeline';
import SolutionsCta from '@/components/solutions/SolutionsCta';

/**
 * 解决方案页（/solutions）
 * 叙事主线：行业 → 角色 → 渠道 → 案例 → CTA
 */
export default function Solutions() {
  const location = useLocation();

  // SEO
  useEffect(() => {
    document.title = '解决方案 · Aivoya — 按行业与角色定制的全球增长打法';
  }, []);

  // 支持 /solutions#case 锚点滚动（Layout 回顶后补偿）
  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    const t = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [location.hash]);

  return (
    <>
      <SolutionsHero />
      <IndustryGrid />
      <RoleTabs />
      <ChannelMix />
      <CaseTimeline />
      <SolutionsCta />
    </>
  );
}
