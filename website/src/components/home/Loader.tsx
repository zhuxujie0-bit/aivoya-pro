import { useEffect } from 'react';
import { motion } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];
const WORD = 'Aivoya GROWTH OS';

/** S0 首屏 Loader：罗盘旋转一圈 → 字级淡入 → 整幕上滑收起（仅首次访问） */
export default function Loader({ onComplete }: { onComplete: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onComplete, 2150);
    return () => window.clearTimeout(t);
  }, [onComplete]);

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-forest-950"
      initial={{ clipPath: 'inset(0 0 0 0)' }}
      animate={{ clipPath: 'inset(0 0 100% 0)' }}
      transition={{ delay: 1.4, duration: 0.7, ease: [0.76, 0, 0.24, 1] }}
    >
      <motion.img
        src="/logo-aivoya-light.svg"
        alt="Aivoya"
        className="h-20 w-20"
        initial={{ rotate: 0 }}
        animate={{ rotate: 360 }}
        transition={{ duration: 0.9, ease: 'linear' }}
      />
      <motion.p
        className="mt-8 font-display text-lg font-semibold tracking-[0.28em] text-ivory-50"
        initial="hidden"
        animate="show"
        variants={{ show: { transition: { staggerChildren: 0.03, delayChildren: 0.5 } } }}
      >
        {WORD.split('').map((ch, i) => (
          <motion.span
            key={`${ch}-${i}`}
            className="inline-block"
            variants={{
              hidden: { opacity: 0 },
              show: { opacity: 1, transition: { duration: 0.3, ease: EASE } },
            }}
          >
            {ch === ' ' ? ' ' : ch}
          </motion.span>
        ))}
      </motion.p>
      <div className="absolute bottom-16 h-[2px] w-40 overflow-hidden rounded-full bg-ivory-50/10">
        <motion.div
          className="h-full bg-amber-500"
          initial={{ width: '0%' }}
          animate={{ width: '100%' }}
          transition={{ duration: 0.9, ease: 'easeInOut', delay: 0.3 }}
        />
      </div>
    </motion.div>
  );
}
