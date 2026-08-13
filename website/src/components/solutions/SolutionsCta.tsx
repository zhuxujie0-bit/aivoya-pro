import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useDemoModal } from '@/components/DemoModal';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

/** S6 终章 CTA（布局与动画同首页 S10 规范） */
export default function SolutionsCta() {
  const { open } = useDemoModal();
  return (
    <section className="noise-overlay relative overflow-hidden bg-forest-900 py-24 md:py-32">
      <img
        src="/logo-aivoya-light.svg"
        alt=""
        aria-hidden
        className="animate-spin-slower pointer-events-none absolute left-1/2 top-1/2 h-[480px] w-[480px] -translate-x-1/2 -translate-y-1/2 opacity-[0.08]"
      />
      <div className="relative mx-auto max-w-[760px] px-6 text-center">
        <motion.h2
          className="text-[30px] font-bold leading-[1.3] text-ivory-50 md:text-[44px] md:leading-[1.2]"
          initial={{ opacity: 0, y: 40 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          你的行业，也值得一套专属增长打法
        </motion.h2>
        <motion.p
          className="mt-5 text-base leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE }}
        >
          30 分钟演示，看看你的行业剧本如何跑通从发现到成交
        </motion.p>
        <motion.div
          className="mt-10 flex flex-col items-center gap-5"
          initial={{ opacity: 0, scale: 0.9 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.55, delay: 0.25, ease: [0.34, 1.56, 0.64, 1] }}
        >
          <motion.button
            type="button"
            onClick={open}
            whileTap={{ scale: 0.97 }}
            className="animate-pulse-glow rounded-full bg-amber-500 px-10 py-4 text-base font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
          >
            预约演示 →
          </motion.button>
          <Link
            to="/architecture"
            className="text-[14px] font-medium text-sage-300 transition-colors hover:text-ivory-50"
          >
            看看产品架构
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
