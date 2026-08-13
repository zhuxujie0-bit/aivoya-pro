import { motion } from 'framer-motion';
import AgentTicker from '@/components/AgentTicker';
import { useDemoModal } from '@/components/DemoModal';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const EYEBROW = 'PRODUCT · GROWTH OS V3.2';
const TITLE_WORDS = ['以产品理解', '为原点，', '以 AI Agent', '为执行单元'];

/** S1 页面 Hero — 深色紧凑 72vh，琥珀轨道弧线装饰（无 3D） */
export default function ProductHero() {
  const { open } = useDemoModal();

  return (
    <section className="noise-overlay relative -mt-[72px] flex min-h-[72dvh] flex-col overflow-hidden bg-gradient-to-b from-forest-900 to-forest-950 pt-[72px]">
      {/* 琥珀轨道弧线装饰（30s/圈慢转） */}
      <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div
          className="absolute h-[760px] w-[760px] rounded-full border border-amber-500/10"
          style={{ animation: 'spin-slow 30s linear infinite' }}
        >
          <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-amber-500/60" />
          <span className="absolute bottom-8 right-16 h-1.5 w-1.5 rounded-full bg-gold-500/40" />
        </div>
        <div
          className="absolute h-[520px] w-[520px] rounded-full border border-dashed border-amber-500/[0.14]"
          style={{ animation: 'spin-slow 30s linear infinite reverse' }}
        >
          <span className="absolute left-1/2 top-0 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400/50" />
        </div>
        <div className="absolute h-[980px] w-[980px] rounded-full border border-ivory-50/[0.05]" />
      </div>

      {/* 居中文案 */}
      <div className="relative mx-auto flex w-full max-w-[880px] flex-1 flex-col items-center justify-center px-6 py-20 text-center lg:px-8">
        <motion.p
          className="flex flex-wrap items-center justify-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]"
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.02 } } }}
        >
          <span className="h-2 w-2 shrink-0 bg-amber-400" aria-hidden />
          {EYEBROW.split('').map((l, i) => (
            <motion.span
              key={`${l}-${i}`}
              variants={{
                hidden: { opacity: 0, y: 8 },
                show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE } },
              }}
            >
              {l === ' ' ? ' ' : l}
            </motion.span>
          ))}
        </motion.p>

        <motion.h1
          className="mt-6 flex flex-wrap justify-center gap-x-[0.35em] text-balance text-[34px] font-bold leading-[1.25] tracking-[-0.01em] text-ivory-50 md:text-[56px] md:leading-[1.15]"
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } } }}
        >
          {TITLE_WORDS.map((w) => (
            <span key={w} className="overflow-hidden">
              <motion.span
                className="inline-block"
                variants={{
                  hidden: { opacity: 0, y: 48 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } },
                }}
              >
                {w}
              </motion.span>
            </span>
          ))}
        </motion.h1>

        <motion.p
          className="mt-6 max-w-[640px] text-base leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.3, ease: EASE }}
        >
          把理解产品、提炼价值、发现客户、生成内容、发起触达、统一回复、数据优化，连成一条智能增长闭环。
        </motion.p>

        <motion.div
          className="mt-9 flex flex-col items-center gap-4 sm:flex-row"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.3, ease: EASE }}
        >
          <motion.button
            type="button"
            onClick={open}
            whileTap={{ scale: 0.97 }}
            className="rounded-full bg-amber-500 px-7 py-3.5 text-[15px] font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
          >
            预约演示 →
          </motion.button>
          <motion.a
            href="#gallery"
            whileTap={{ scale: 0.97 }}
            className="rounded-full border border-ivory-50/25 px-7 py-3.5 text-[15px] font-medium text-ivory-50 transition-colors hover:bg-ivory-50/10"
          >
            看产品实拍
          </motion.a>
        </motion.div>
      </div>

      {/* 底部 AgentTicker 横条（纵向轮播） */}
      <motion.div
        className="relative border-t border-ivory-50/10 bg-forest-950/40"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, delay: 0.55 }}
      >
        <div className="mx-auto max-w-[1200px] px-6 py-4 lg:px-8">
          <AgentTicker variant="vertical" />
        </div>
      </motion.div>
    </section>
  );
}
