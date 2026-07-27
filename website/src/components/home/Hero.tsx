import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import AgentTicker from '@/components/AgentTicker';
import CountUp from '@/components/CountUp';
import { useDemoModal } from '@/components/DemoModal';

const Globe = lazy(() => import('@/components/Globe'));

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const TITLE_LINES = ['让中国制造，', '被全球客户看见'];
const STATS = [
  { value: 12847, label: '累计发现客户' },
  { value: 7, label: '国目标市场' },
  { value: 18.6, label: '综合回复率', decimals: 1, suffix: '%' },
];

function canUseWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** S1 Hero — 深绿粒子地球（100dvh 深色全出血） */
export default function Hero({ ready }: { ready: boolean }) {
  const { open } = useDemoModal();
  const sectionRef = useRef<HTMLElement>(null);
  const [webgl] = useState(canUseWebGL);
  const [globeActive, setGlobeActive] = useState(true);

  // 离开视口暂停 3D 渲染
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setGlobeActive(e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end start'],
  });
  const contentY = useTransform(scrollYProgress, [0, 0.6], ['0%', '15%']);
  const contentOpacity = useTransform(scrollYProgress, [0, 0.6], [1, 0]);

  const anim = (delay: number) => ({
    initial: { opacity: 0, y: 24 },
    animate: ready ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 },
    transition: { duration: 0.7, delay, ease: EASE },
  });

  return (
    <section
      ref={sectionRef}
      className="noise-overlay relative -mt-[72px] flex min-h-[100dvh] flex-col overflow-hidden bg-gradient-to-b from-forest-900 to-forest-950"
    >
      {/* 3D 背景层（居中偏右） */}
      <div className="absolute inset-y-0 right-0 w-full md:left-[28%] md:w-[72%]">
        {webgl ? (
          <Suspense
            fallback={
              <img src="/globe-fallback.png" alt="" className="h-full w-full object-cover opacity-70" />
            }
          >
            <Globe active={globeActive} />
          </Suspense>
        ) : (
          <>
            <img src="/globe-fallback.png" alt="" className="h-full w-full object-cover" />
            <div className="animate-breathe absolute inset-0 bg-[radial-gradient(circle_at_62%_52%,rgba(201,138,45,0.12),transparent_55%)]" />
          </>
        )}
      </div>
      {/* 左侧可读性渐变 */}
      <div className="absolute inset-0 bg-gradient-to-r from-forest-950/80 via-forest-950/30 to-transparent md:via-transparent" />

      {/* 内容层 */}
      <motion.div
        style={{ y: contentY, opacity: contentOpacity }}
        className="relative z-10 mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center px-6 pb-40 pt-[136px] lg:px-8"
      >
        <div className="max-w-[640px]">
          <motion.p
            className="font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]"
            {...anim(0.1)}
          >
            AI-Driven Global Growth OS
          </motion.p>
          <h1 className="mt-6 text-[40px] font-black leading-[1.2] tracking-[-0.01em] text-ivory-50 md:text-[76px] md:leading-[1.12]">
            {TITLE_LINES.map((line, li) => (
              <span key={line} className="block overflow-hidden">
                {line.split('').map((ch, i) => (
                  <motion.span
                    key={`${ch}-${i}`}
                    className="inline-block"
                    initial={{ opacity: 0, y: 60, rotateX: 40 }}
                    animate={ready ? { opacity: 1, y: 0, rotateX: 0 } : { opacity: 0, y: 60, rotateX: 40 }}
                    transition={{ duration: 1, delay: 0.35 + (li * line.length + i) * 0.045, ease: EASE }}
                  >
                    {ch}
                  </motion.span>
                ))}
                {li === 1 && (
                  <motion.svg
                    viewBox="0 0 260 14"
                    className="mt-1 block h-[10px] w-[5.2em] md:h-[14px]"
                    aria-hidden
                  >
                    <motion.path
                      d="M4 10 C 60 3, 140 2, 256 8"
                      fill="none"
                      stroke="#D97B2B"
                      strokeWidth="4"
                      strokeLinecap="round"
                      initial={{ pathLength: 0 }}
                      animate={ready ? { pathLength: 1 } : { pathLength: 0 }}
                      transition={{ duration: 0.8, delay: 1.5, ease: 'easeInOut' }}
                    />
                  </motion.svg>
                )}
              </span>
            ))}
          </h1>
          <motion.p className="mt-7 text-base leading-[1.8] text-sage-300 md:text-lg" {...anim(1.15)}>
            面向中国企业全球化的新一代 AI 客户增长基础设施——以产品理解为原点、以客户价值为语言、以
            AI Agent 为执行单元，重构中国企业获取全球客户的方式。
          </motion.p>
          <motion.div className="mt-9 flex flex-wrap items-center gap-4" {...anim(1.3)}>
            <motion.button
              type="button"
              onClick={open}
              whileTap={{ scale: 0.97 }}
              className="group rounded-full bg-amber-500 px-7 py-3.5 text-[15px] font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
            >
              预约演示{' '}
              <span className="inline-block transition-transform duration-300 group-hover:translate-x-1">→</span>
            </motion.button>
            <motion.a
              href="#growth-loop"
              whileTap={{ scale: 0.97 }}
              className="rounded-full border border-ivory-50/25 px-7 py-3.5 text-[15px] font-medium text-ivory-50 transition-colors hover:bg-ivory-50/10"
            >
              查看增长闭环
            </motion.a>
          </motion.div>

          {/* 数据条 */}
          <motion.div
            className="mt-14 flex divide-x divide-ivory-50/10 border-t border-ivory-50/10 pt-6"
            {...anim(1.45)}
          >
            {STATS.map((s, i) => (
              <div key={s.label} className="group flex-1 px-4 first:pl-0">
                <p className="font-display text-2xl font-bold text-ivory-50 transition-colors duration-300 group-hover:text-amber-400 md:text-3xl">
                  <CountUp value={s.value} decimals={s.decimals ?? 0} suffix={s.suffix ?? ''} delay={i * 0.08} />
                </p>
                <p className="mt-1 text-[12px] text-sage-300 md:text-[13px]">{s.label}</p>
              </div>
            ))}
          </motion.div>
        </div>
      </motion.div>

      {/* 底部 AgentTicker */}
      <motion.div
        className="absolute inset-x-0 bottom-0 z-10 border-t border-ivory-50/10 bg-forest-950/50 backdrop-blur-md"
        {...anim(1.6)}
      >
        <div className="mx-auto max-w-[1200px] px-6 py-3.5 lg:px-8">
          <AgentTicker variant="marquee" />
        </div>
      </motion.div>
    </section>
  );
}
