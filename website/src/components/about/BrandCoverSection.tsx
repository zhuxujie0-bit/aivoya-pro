import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Expand, X } from 'lucide-react';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];
const BACK_OUT = [0.34, 1.56, 0.64, 1] as [number, number, number, number];

const PILLARS = ['产品理解', '可信验证', '多智能体', '数据回流'];

export default function BrandCoverSection() {
  const [lightbox, setLightbox] = useState(false);

  return (
    <section className="bg-ivory-50 pb-20 md:pb-28">
      <div className="mx-auto grid max-w-[1200px] items-center gap-10 px-6 md:grid-cols-[1.35fr_1fr] md:gap-14 lg:px-8">
        {/* 品牌封面卡：rotateX 6°→0 + y 48 淡入；hover scale 1.02；点击 lightbox */}
        <div style={{ perspective: 1200 }}>
          <motion.button
            type="button"
            onClick={() => setLightbox(true)}
            aria-label="放大查看品牌封面"
            className="group relative block w-full cursor-pointer overflow-hidden rounded-3xl border border-forest-900/10 shadow-float"
            initial={{ rotateX: 6, y: 48, opacity: 0 }}
            whileInView={{ rotateX: 0, y: 0, opacity: 1 }}
            viewport={{ once: true, margin: '-20% 0px' }}
            whileHover={{ scale: 1.02 }}
            transition={{ duration: 0.8, ease: EASE }}
            style={{ transformStyle: 'preserve-3d' }}
          >
            <img
              src="/screenshots/brand-cover.png"
              alt="Aivoya 品牌封面 — 商业计划书"
              className="block w-full"
            />
            <span className="absolute bottom-4 right-4 flex h-9 w-9 items-center justify-center rounded-full bg-forest-950/55 text-ivory-50 opacity-0 backdrop-blur-sm transition-opacity duration-300 group-hover:opacity-100">
              <Expand size={16} />
            </span>
          </motion.button>
        </div>

        {/* 右侧说明卡 */}
        <motion.div
          className="rounded-3xl border border-forest-900/10 bg-white/70 p-8 shadow-card"
          initial={{ opacity: 0, y: 32 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.7, delay: 0.1, ease: EASE }}
        >
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-ink-400">
            Brand Story
          </p>
          <h3 className="mt-3 text-2xl font-bold leading-[1.35] text-ink-900">
            Aivoya 之名
          </h3>
          <p className="mt-4 text-[15px] leading-[1.8] text-ink-600">
            <span className="font-display font-bold text-forest-900">Aivoya</span> ={' '}
            <span className="font-display font-semibold text-amber-500">AI</span> +{' '}
            <span className="font-display font-semibold text-amber-500">Voyage</span>
            （航行）——「以 AI 为引擎的全球远航」。
          </p>
          <p className="mt-3 text-[15px] leading-[1.8] text-ink-600">
            GROWTH OS 当前版本{' '}
            <span className="font-display font-bold text-forest-900">V3.2</span>
            ，由四大支柱支撑起整套增长系统。
          </p>
          {/* 四大支柱 chips：stagger 0.06 弹入 */}
          <motion.div
            className="mt-6 flex flex-wrap gap-2.5"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: '-20% 0px' }}
            variants={{ show: { transition: { staggerChildren: 0.06, delayChildren: 0.25 } } }}
          >
            {PILLARS.map((c) => (
              <motion.span
                key={c}
                className="rounded-full border border-forest-900/15 bg-ivory-100 px-4 py-1.5 text-[13px] font-medium text-forest-900"
                variants={{
                  hidden: { scale: 0.8, opacity: 0 },
                  show: {
                    scale: 1,
                    opacity: 1,
                    transition: { duration: 0.45, ease: BACK_OUT },
                  },
                }}
              >
                {c}
              </motion.span>
            ))}
          </motion.div>
        </motion.div>
      </div>

      {/* Lightbox */}
      <AnimatePresence>
        {lightbox && (
          <motion.div
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 md:p-10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            onClick={() => setLightbox(false)}
          >
            <div className="absolute inset-0 bg-forest-950/80 backdrop-blur-sm" />
            <motion.img
              src="/screenshots/brand-cover.png"
              alt="Aivoya 品牌封面 — 商业计划书"
              className="relative z-10 max-h-full w-auto max-w-full rounded-2xl shadow-float"
              initial={{ scale: 0.94, y: 24, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.94, y: 24, opacity: 0 }}
              transition={{ duration: 0.45, ease: EASE }}
            />
            <button
              type="button"
              aria-label="关闭"
              className="absolute right-5 top-5 z-20 rounded-full bg-ivory-50/10 p-2 text-ivory-50 transition-colors hover:bg-ivory-50/20"
              onClick={() => setLightbox(false)}
            >
              <X size={20} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
