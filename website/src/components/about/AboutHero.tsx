import { useMemo } from 'react';
import { motion } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];
const POWER3_OUT = [0.22, 1, 0.36, 1] as [number, number, number, number];

const H1_WORDS = ['我们相信，', '好产品', '值得被世界看见'];

/** Engintel 三环（与 logo-engintel.svg 同几何），从 3 个角度旋转进入并交织成环 */
function RingEntrance() {
  const rings = [
    { el: 'circle' as const, from: -160, delay: 0 },
    { el: 'ellipse-l' as const, from: 140, delay: 0.12 },
    { el: 'ellipse-r' as const, from: -100, delay: 0.24 },
  ];
  return (
    <motion.svg
      viewBox="0 0 64 64"
      className="absolute inset-0 h-full w-full"
      fill="none"
      aria-hidden
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={{ delay: 1.35, duration: 0.4 }}
    >
      {rings.map((r) => (
        <motion.g
          key={r.el}
          stroke="#D97B2B"
          strokeWidth={4}
          initial={{ rotate: r.from, opacity: 0 }}
          animate={{ rotate: 0, opacity: 1 }}
          transition={{ duration: 1.2, delay: r.delay, ease: POWER3_OUT }}
          style={{ transformOrigin: '32px 32px' }}
        >
          {r.el === 'circle' && <circle cx="32" cy="32" r="22" />}
          {r.el === 'ellipse-l' && (
            <ellipse cx="32" cy="32" rx="22" ry="9.5" transform="rotate(-30 32 32)" />
          )}
          {r.el === 'ellipse-r' && (
            <ellipse cx="32" cy="32" rx="22" ry="9.5" transform="rotate(30 32 32)" />
          )}
        </motion.g>
      ))}
      <motion.circle
        cx="32"
        cy="32"
        r="4.5"
        fill="#D97B2B"
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 1.0, duration: 0.4, ease: POWER3_OUT }}
        style={{ transformOrigin: '32px 32px' }}
      />
    </motion.svg>
  );
}

/** 背景装饰：橙色环形放大虚影（40s/圈常转）+ 深绿粒子细点 */
function HeroBackdrop() {
  const dots = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => {
        const seed = (i * 2654435761) % 1000;
        return {
          left: `${(seed % 97) + 1.5}%`,
          top: `${((seed * 7) % 88) + 6}%`,
          size: 2 + (seed % 3),
          opacity: 0.25 + ((seed % 5) / 5) * 0.4,
          delay: (seed % 40) / 10,
        };
      }),
    [],
  );
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {/* 橙色环形放大虚影 720px · opacity 0.05 */}
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="animate-spin-slower absolute left-1/2 top-1/2 h-[720px] w-[720px] -translate-x-1/2 -translate-y-1/2 opacity-5"
      >
        <g stroke="#D97B2B" strokeWidth={1.2}>
          <circle cx="32" cy="32" r="22" />
          <ellipse cx="32" cy="32" rx="22" ry="9.5" transform="rotate(-30 32 32)" />
          <ellipse cx="32" cy="32" rx="22" ry="9.5" transform="rotate(30 32 32)" />
        </g>
      </svg>
      {/* 深绿粒子细点 */}
      {dots.map((d, i) => (
        <motion.span
          key={i}
          className="absolute rounded-full bg-sage-500"
          style={{
            left: d.left,
            top: d.top,
            width: d.size,
            height: d.size,
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, d.opacity, d.opacity * 0.4, d.opacity] }}
          transition={{
            delay: d.delay,
            duration: 6,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
        />
      ))}
    </div>
  );
}

export default function AboutHero() {
  return (
    <section className="noise-overlay relative -mt-[72px] overflow-hidden bg-forest-950">
      <HeroBackdrop />
      <div className="relative z-10 mx-auto flex min-h-[70dvh] max-w-[1200px] flex-col items-center justify-center px-6 pb-20 pt-[152px] text-center lg:px-8">
        {/* Engintel 三环 Logo（96px） */}
        <div className="relative h-24 w-24">
          <RingEntrance />
          <motion.div
            className="absolute inset-0 overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.15, duration: 0.5 }}
          >
            <img
              src="/logo-engintel.svg"
              alt="Engintel"
              className="h-24 w-[360px] max-w-none"
            />
          </motion.div>
        </div>

        {/* 字标 */}
        <motion.p
          className="mt-7 text-[15px] font-medium tracking-wide"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.0, duration: 0.6, ease: EASE }}
        >
          <span className="font-display font-bold text-ivory-50">Engintel</span>
          <span className="mx-2.5 text-sage-300/50">·</span>
          <span className="text-sage-300">宁波引擎数智人工智能有限公司</span>
        </motion.p>

        {/* H1 词级上移 48px */}
        <h1 className="mt-8 max-w-[900px] text-balance text-[34px] font-black leading-[1.25] tracking-[-0.01em] text-ivory-50 md:text-[56px] md:leading-[1.15]">
          {H1_WORDS.map((w, i) => (
            <span key={w} className="inline-block overflow-hidden pb-1 align-bottom">
              <motion.span
                className="inline-block"
                initial={{ y: 48, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ delay: 1.2 + i * 0.12, duration: 0.7, ease: EASE }}
              >
                {w}
              </motion.span>
            </span>
          ))}
        </h1>

        {/* 副文案 */}
        <motion.p
          className="mt-7 max-w-[680px] text-[15px] leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.5, duration: 0.7, ease: EASE }}
        >
          Aivoya 是引擎数智打造的 AI 客户增长操作系统——一群懂制造、懂
          AI、懂跨境增长的人，为中国企业全球化修一条更聪明的路。
        </motion.p>
      </div>
      {/* 底部琥珀渐变细线 */}
      <span className="hairline-amber absolute inset-x-0 bottom-0 h-[2px] opacity-60" aria-hidden />
    </section>
  );
}
