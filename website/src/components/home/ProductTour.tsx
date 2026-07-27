import { useRef, useState } from 'react';
import { AnimatePresence, motion, useScroll, useTransform } from 'framer-motion';
import { X } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const TABS = [
  { id: 'dashboard', label: '增长工作台', src: '/screenshots/dashboard.png' },
  { id: 'library', label: '产品资料库', src: '/screenshots/library.png' },
  { id: 'funnel', label: '增长漏斗', src: '/screenshots/funnel.png' },
  { id: 'login', label: '演示登录', src: '/screenshots/login.png' },
];

/** S6 产品实拍 — 浏览器框 + Tab 切换 + lightbox */
export default function ProductTour() {
  const [active, setActive] = useState(0);
  const [lightbox, setLightbox] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);

  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ['start end', 'end start'] });
  const parallaxY = useTransform(scrollYProgress, [0, 1], ['2%', '-4%']);

  const current = TABS[active];

  return (
    <section ref={sectionRef} className="bg-ivory-100 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          eyebrow="Product Tour"
          title="不是概念，是每天都在运行的系统"
          description="这就是你的增长工作台——从发现客户到回复询盘，每一步都在同一个系统里发生。"
        />

        {/* Tab 切换器 */}
        <div className="mb-10 flex flex-wrap justify-center gap-2">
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
                  layoutId="tour-tab-pill"
                  className="absolute inset-0 rounded-full bg-forest-900"
                  transition={{ duration: 0.4, ease: EASE }}
                />
              )}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>

        {/* 浏览器框 + 层叠背景 */}
        <motion.div style={{ y: parallaxY }} className="relative mx-auto max-w-[1000px]">
          <motion.div
            className="absolute -right-4 -top-4 h-full w-full rounded-3xl border border-amber-500/40 bg-forest-900"
            aria-hidden
            initial={{ opacity: 0, x: -24 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: '-15% 0px' }}
            transition={{ duration: 0.8, delay: 0.55, ease: EASE }}
          />
          <motion.div
            className="group relative overflow-hidden rounded-3xl border border-forest-900/10 bg-white shadow-float"
            initial={{ opacity: 0, y: 64, rotateX: 8, transformPerspective: 1200 }}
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
        </motion.div>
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
