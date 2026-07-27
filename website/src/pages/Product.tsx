import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import ProductHero from '@/components/product/ProductHero';
import LoopShowcase from '@/components/product/LoopShowcase';
import Gallery from '@/components/product/Gallery';
import ChannelContent from '@/components/product/ChannelContent';
import InboxCollab from '@/components/product/InboxCollab';
import EnterpriseStrip from '@/components/product/EnterpriseStrip';
import ProductCTA from '@/components/product/ProductCTA';

const DEFAULT_TITLE = 'Aivoya · GROWTH OS — 让中国制造，被全球客户看见';
const PRODUCT_TITLE = '产品 · Aivoya GROWTH OS — A 到 J 的智能增长闭环';

/**
 * 产品页：S1 Hero → S2 A–J 闭环详解（pinned 横向）→ S3 产品实拍画廊
 * → S4 渠道原生内容 → S5 统一回复协同 → S6 企业级底座 → S7 CTA。
 */
export default function Product() {
  const location = useLocation();

  // SEO 标题
  useEffect(() => {
    document.title = PRODUCT_TITLE;
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);

  // 跨页 hash 锚点（如 /product#inbox）：等 Layout 回顶后再定位
  useEffect(() => {
    if (!location.hash) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector(location.hash);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 90);
    return () => window.clearTimeout(t);
  }, [location.hash]);

  return (
    <>
      <ProductHero />
      <LoopShowcase />
      <Gallery />
      <ChannelContent />
      <InboxCollab />
      <EnterpriseStrip />
      <ProductCTA />
    </>
  );
}
