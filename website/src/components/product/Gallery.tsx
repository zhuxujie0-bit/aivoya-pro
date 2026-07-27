import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Tab = {
  id: string;
  label: string;
  src: string;
  desc: string;
  notes: { text: string; top: string }[];
};

const TABS: Tab[] = [
  {
    id: 'dashboard',
    label: '增长工作台',
    src: '/screenshots/dashboard.png',
    desc: 'KPI 卡片、增长漏斗、渠道构成，一屏掌握本月增长。',
    notes: [
      { text: '6 项核心指标，较上月变化一目了然', top: '14%' },
      { text: '漏斗与渠道构成同屏联动，归因可追', top: '56%' },
    ],
  },
  {
    id: 'library',
    label: '产品资料库',
    src: '/screenshots/library.png',
    desc: '上传即解析，每份资料变成可检索的知识档案。',
    notes: [
      { text: 'PDF / 图片 / 网页拖入即自动解析', top: '18%' },
      { text: '每份资料沉淀为带证据链的知识档案', top: '58%' },
    ],
  },
  {
    id: 'funnel',
    label: '增长漏斗',
    src: '/screenshots/funnel.png',
    desc: '从发现到询盘，每一级转化清晰可见、可归因。',
    notes: [
      { text: '六级漏斗，级间转化率逐级标注', top: '20%' },
      { text: '每一级都能归因到渠道与内容', top: '60%' },
    ],
  },
  {
    id: 'login',
    label: '演示登录',
    src: '/screenshots/login.png',
    desc: '预置精成汽配完整演示数据，一键体验。',
    notes: [
      { text: '深绿地球视觉，与官网同一套语言', top: '24%' },
      { text: '演示模式预置完整数据，开箱即看', top: '62%' },
    ],
  },
];

/** S3 产品实拍画廊 — Tab + 浏览器框截图 + 浮动注释卡 + lightbox */
export default function Gallery() {
  const location = useLocation();
  const [active, setActive] = useState(() => (location.hash === '#library' ? 1 : 0));
  const [lightbox, setLightbox] = useState(false);

  // Footer「产品资料库」锚点 → 自动切到资料库 Tab（渲染期派生状态）
  const [lastHash, setLastHash] = useState(location.hash);
  if (location.hash !== lastHash) {
    setLastHash(location.hash);
    if (location.hash === '#library') setActive(1);
  }

  const current = TABS[active];

  return (
    <section id="gallery" className="bg-grid-light bg-ivory-100 py-20 md:py-28">
      <span id="library" className="absolute" aria-hidden />
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          eyebrow="Inside the Product"
          title="四个界面，看完整的日常"
          description="从工作台到资料库、漏斗与演示环境——这不是效果图，是客户每天都在用的系统。"
        />

        {/* Tab 切换器 */}
        <div className="mb-6 flex flex-wrap justify-center gap-2">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActive(i)}
              className={cn(
                'relative rounded-full px-5 py-2.5 text-[14px] font-medium transition-colors duration-300',
                active === i ? 'text-ivory-50' : 'text-ink-600 hover:text-forest-900',
              )}
            >
              {active === i && (
                <motion.span
                  layoutId="product-gallery-tab"
                  className="absolute inset-0 rounded-full bg-forest-900"
                  transition={{ duration: 0.4, ease: EASE }}
                />
              )}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Tab 说明 */}
        <div className="mb-10 flex h-6 items-center justify-center">
          <AnimatePresence mode="wait">
            <motion.p
              key={current.id}
              className="text-center text-[14px] text-ink-600"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              {current.desc}
            </motion.p>
          </AnimatePresence>
        </div>

        {/* 浏览器框 + 浮动注释卡 */}
        <div className="relative mx-auto max-w-[1000px]">
          <motion.div
            className="group relative overflow-hidden rounded-3xl border border-forest-900/10 bg-white shadow-float"
            initial={{ opacity: 0, y: 56, rotateX: 6, transformPerspective: 1200 }}
            whileInView={{ opacity: 1, y: 0, rotateX: 0 }}
            viewport={{ once: true, margin: '-15% 0px' }}
            transition={{ duration: 1, ease: EASE }}
          >
            {/* 仿浏览器栏 */}
            <div className="flex items-center gap-3 border-b border-forest-900/10 bg-ivory-100 px-5 py-3">
              <span className="flex gap-1.5">
                <i className="h-3 w-3 rounded-full bg-[#E15A5A]" />
                <i className="h-3 w-3 rounded-full bg-[#E4A04A]" />
                <i className="h-3 w-3 rounded-full bg-[#4E7A63]" />
              </span>
              <span className="flex-1 rounded-full bg-white px-4 py-1 text-center font-mono text-[12px] text-ink-400">
                app.aivoya.cn
              </span>
            </div>
            <button
              type="button"
              className="block w-full cursor-zoom-in"
              onClick={() => setLightbox(true)}
              aria-label={`全屏查看${current.label}截图`}
            >
              <AnimatePresence mode="wait">
                <motion.img
                  key={current.id}
                  src={current.src}
                  alt={`${current.label}截图`}
                  className="w-full transition-transform duration-500 group-hover:scale-[1.02]"
                  initial={{ opacity: 0, scale: 1.02 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.4, ease: EASE }}
                />
              </AnimatePresence>
            </button>
          </motion.div>

          {/* 浮动注释卡（2 张，右侧滑入） */}
          <div className="pointer-events-none absolute inset-0 hidden lg:block" aria-hidden={false}>
            <AnimatePresence mode="wait">
              <motion.div key={current.id} className="absolute inset-0">
                {current.notes.map((n, i) => (
                  <motion.div
                    key={n.text}
                    className="pointer-events-auto absolute -right-40 flex w-56 items-center gap-0"
                    style={{ top: n.top }}
                    initial={{ opacity: 0, x: 24 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 24 }}
                    transition={{ duration: 0.5, delay: 0.35 + i * 0.2, ease: EASE }}
                  >
                    <span className="h-px w-8 shrink-0 bg-amber-500/60" aria-hidden />
                    <span className="mt-0 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden />
                    <span className="ml-3 rounded-xl border border-forest-900/10 bg-white/95 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-600 shadow-card backdrop-blur">
                      {n.text}
                    </span>
                  </motion.div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            className="fixed inset-0 z-[90] flex items-center justify-center p-6"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div
              className="absolute inset-0 bg-forest-950/80 backdrop-blur-md"
              onClick={() => setLightbox(false)}
            />
            <motion.div
              className="relative z-10 max-h-full max-w-6xl overflow-hidden rounded-2xl shadow-float"
              initial={{ scale: 0.96 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.96 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <img src={current.src} alt={`${current.label}截图`} className="max-h-[85dvh] w-auto" />
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setLightbox(false)}
                className="absolute right-3 top-3 rounded-full bg-forest-950/60 p-2 text-ivory-50 backdrop-blur transition-colors hover:bg-forest-950/80"
              >
                <X size={18} />
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
