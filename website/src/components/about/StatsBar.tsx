import { motion } from 'framer-motion';
import CountUp from '@/components/CountUp';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const NUM_CLASS =
  'font-display text-[40px] font-bold leading-none tracking-tight text-forest-900 md:text-[56px]';

export default function StatsBar() {
  return (
    <section className="border-y border-forest-900/10 bg-ivory-100 py-14 md:py-16">
      <motion.div
        className="mx-auto grid max-w-[1200px] grid-cols-2 gap-y-10 px-6 md:grid-cols-4 lg:px-8"
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-20% 0px' }}
        transition={{ duration: 0.7, ease: EASE }}
      >
        <div className="text-center">
          <CountUp value={8} delay={0} className={NUM_CLASS} />
          <p className="mt-3 text-[13px] font-medium text-ink-400">个协同 Agent</p>
        </div>
        <div className="text-center">
          <CountUp value={7} delay={0.1} className={NUM_CLASS} />
          <p className="mt-3 text-[13px] font-medium text-ink-400">国目标市场</p>
        </div>
        <div className="text-center">
          <CountUp value={18.6} decimals={1} suffix="%" delay={0.2} className={NUM_CLASS} />
          <p className="mt-3 text-[13px] font-medium text-ink-400">综合回复率</p>
        </div>
        <div className="text-center">
          <span className={NUM_CLASS}>V3.2</span>
          <p className="mt-3 text-[13px] font-medium text-ink-400">当前版本</p>
        </div>
      </motion.div>
    </section>
  );
}
