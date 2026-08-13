import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import AgentTicker from '@/components/AgentTicker';
import { useDemoModal } from '@/components/DemoModal';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const PRODUCT_LINKS = [
  { label: '增长闭环', to: '/product' },
  { label: '多智能体工作流', to: '/product#workflow' },
  { label: '产品资料库', to: '/product#library' },
  { label: '统一回复', to: '/product#inbox' },
];

const COMPANY_LINKS = [
  { label: '关于我们', to: '/about' },
  { label: '解决方案', to: '/solutions' },
  { label: '架构与合规', to: '/architecture' },
];

export default function Footer() {
  const { open } = useDemoModal();
  return (
    <footer className="noise-overlay relative bg-forest-950">
      {/* 顶部琥珀渐变细线 */}
      <div className="hairline-amber h-[2px] w-full" aria-hidden />
      <div className="mx-auto max-w-[1200px] px-6 pb-10 pt-16 lg:px-8">
        <motion.div
          className="grid gap-12 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, margin: '-15% 0px' }}
          variants={{ show: { transition: { staggerChildren: 0.1 } } }}
        >
          {/* 品牌 */}
          <motion.div variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } } }}>
            <div className="flex items-center gap-2.5">
              <img src="/logo-aivoya-light.svg" alt="Aivoya" className="h-9 w-9" />
              <span className="font-display text-xl font-bold text-ivory-50">Aivoya</span>
            </div>
            <p className="mt-4 max-w-[280px] text-[15px] font-medium leading-relaxed text-sage-300">
              让中国制造，被全球客户看见
            </p>
            <AgentTicker variant="vertical" className="mt-6 max-w-[320px] rounded-xl border border-ivory-50/10 bg-forest-900/60 px-3 py-2.5" />
          </motion.div>

          {/* 产品 */}
          <motion.div variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } } }}>
            <h4 className="font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400">产品</h4>
            <ul className="mt-5 space-y-3">
              {PRODUCT_LINKS.map((l) => (
                <li key={l.label}>
                  <Link to={l.to} className="text-[14px] text-sage-300 transition-colors hover:text-ivory-50">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </motion.div>

          {/* 公司 */}
          <motion.div variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } } }}>
            <h4 className="font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400">公司</h4>
            <ul className="mt-5 space-y-3">
              {COMPANY_LINKS.map((l) => (
                <li key={l.label}>
                  <Link to={l.to} className="text-[14px] text-sage-300 transition-colors hover:text-ivory-50">
                    {l.label}
                  </Link>
                </li>
              ))}
              <li>
                <button type="button" onClick={open} className="text-[14px] text-sage-300 transition-colors hover:text-ivory-50">
                  预约演示
                </button>
              </li>
            </ul>
          </motion.div>

          {/* 联系 */}
          <motion.div variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: EASE } } }}>
            <h4 className="font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400">联系</h4>
            <p className="mt-5 text-[14px] leading-relaxed text-sage-300">
              宁波引擎数智人工智能有限公司
            </p>
            <a href="mailto:hello@engintel.ai" className="mt-2 block font-mono text-[13px] text-sage-300 transition-colors hover:text-amber-400">
              hello@engintel.ai
            </a>
            <button
              type="button"
              onClick={open}
              className="mt-5 rounded-full border border-ivory-50/25 px-5 py-2 text-[13px] font-medium text-ivory-50 transition-colors hover:bg-ivory-50/10"
            >
              演示合作入口 →
            </button>
          </motion.div>
        </motion.div>

        {/* 底栏 */}
        <div className="mt-14 flex flex-col items-center justify-between gap-3 border-t border-ivory-50/10 pt-6 md:flex-row">
          <p className="text-[12px] text-sage-300/70">
            © 2026 宁波引擎数智人工智能有限公司 · Ningbo Engintel AI Co., Ltd.
          </p>
          <p className="font-mono text-[11px] tracking-wider text-sage-300/50">GROWTH OS · V3.2</p>
          <p className="text-[12px] text-sage-300/50">浙ICP备2026039734号-2</p>
        </div>
      </div>
    </footer>
  );
}
