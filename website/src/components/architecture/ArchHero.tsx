import { motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

/** H1 词级拆分 */
const TITLE_SEGMENTS = ['一套', '为全球化增长', '设计的', '系统架构'];

/** S1 页面 Hero — 深色蓝图网格（紧凑 64dvh 全出血） */
export default function ArchHero() {
  return (
    <section className="noise-overlay relative -mt-[72px] flex min-h-[64dvh] flex-col overflow-hidden bg-forest-950 pt-[72px]">
      {/* 等距网格线（蓝图感） */}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(250,248,242,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(250,248,242,0.04) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1 }}
      />
      {/* 底部渐隐，衔接下一区块 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-b from-transparent to-forest-950"
      />

      <div className="relative mx-auto flex w-full max-w-[1200px] flex-1 flex-col items-center justify-center px-6 py-16 text-center lg:px-8">
        {/* Eyebrow */}
        <motion.p
          className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE }}
        >
          <span className="h-2 w-2 bg-amber-400" aria-hidden />
          Architecture
        </motion.p>

        {/* H1 词级上移 48px */}
        <h1 className="mt-6 text-[34px] font-bold leading-[1.25] tracking-[-0.01em] text-ivory-50 md:text-[56px] md:leading-[1.15]">
          {TITLE_SEGMENTS.map((seg, i) => (
            <span key={seg} className="inline-block overflow-hidden align-bottom">
              <motion.span
                className="inline-block"
                initial={{ opacity: 0, y: 48 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.25 + i * 0.09, ease: EASE }}
              >
                {seg}
              </motion.span>
            </span>
          ))}
        </h1>

        {/* 副文案 */}
        <motion.p
          className="mt-6 max-w-[680px] text-[15px] leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.25 + 0.25, ease: EASE }}
        >
          从资料接入到数据回流，五层架构、八个智能体、一条证据链——每一环都可观测、可追溯、可回退。
        </motion.p>
      </div>

      {/* 底部滚动提示 */}
      <motion.div
        className="relative flex justify-center pb-8"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, delay: 1 }}
      >
        <motion.span
          animate={{ y: [0, 8, 0] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
          className="text-sage-300/70"
        >
          <ChevronDown size={22} />
        </motion.span>
      </motion.div>
    </section>
  );
}
