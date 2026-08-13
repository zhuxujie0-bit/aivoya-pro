import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize2, X } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

/** S2 一张图总览 — 架构全图 + Lightbox */
export default function OverviewSection() {
  const [lightbox, setLightbox] = useState(false);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(false);
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [lightbox]);

  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Overview" title="Aivoya 产品架构全图" />
        <motion.div
          initial={{ opacity: 0, y: 48 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <button
            type="button"
            onClick={() => setLightbox(true)}
            aria-label="全屏查看架构全图"
            className="group relative block w-full overflow-hidden rounded-3xl border border-forest-900/10 bg-white p-3 shadow-card transition-shadow duration-300 hover:shadow-float md:p-4"
          >
            <img
              src="/screenshots/architecture.png"
              alt="Aivoya 产品架构全图（A–J 模块）"
              className="w-full rounded-2xl transition-transform duration-500 ease-out group-hover:scale-[1.02]"
              loading="lazy"
            />
            <span className="absolute right-6 top-6 flex h-9 w-9 items-center justify-center rounded-full bg-forest-950/60 text-ivory-50 opacity-0 backdrop-blur-sm transition-opacity duration-300 group-hover:opacity-100">
              <Maximize2 size={16} />
            </span>
          </button>
          <p className="mt-5 text-center text-[13px] font-medium text-ink-400">
            以产品理解为原点 · 以客户价值为语言 · 以 AI Agent 为执行单元
          </p>
        </motion.div>
      </div>

      {/* Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            className="fixed inset-0 z-[95] flex items-center justify-center p-4 md:p-10"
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
              className="relative z-10 max-h-full w-full max-w-[1200px] overflow-auto rounded-3xl bg-white p-3 md:p-4"
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <img
                src="/screenshots/architecture.png"
                alt="Aivoya 产品架构全图（A–J 模块）"
                className="w-full rounded-2xl"
              />
            </motion.div>
            <button
              type="button"
              onClick={() => setLightbox(false)}
              aria-label="关闭"
              className="absolute right-5 top-5 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-ivory-50/10 text-ivory-50 backdrop-blur-sm transition-colors hover:bg-ivory-50/20"
            >
              <X size={20} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
