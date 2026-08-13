import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Version = {
  v: string;
  title: string;
  desc: string;
  note: string;
  current?: boolean;
};

const VERSIONS: Version[] = [
  {
    v: 'V1.0',
    title: '获客自动化',
    desc: '多渠道开发信自动化与线索管理——解决的第一个问题是「发得出去」。',
    note: '第一封开发信，是创始人在车间里写完的。',
  },
  {
    v: 'V2.0',
    title: '知识引擎',
    desc: '产品理解与动态价值图谱上线——从「群发工具」进化为「懂产品的系统」。',
    note: '我们把 300 份产品 PDF 喂给了第一张知识图谱。',
  },
  {
    v: 'V2.5',
    title: '可信验证',
    desc: '海关数据 + 联系方式三重核验——每条线索都有可信度。',
    note: '三重核验上线那晚，团队删掉了 40% 的「线索」。',
  },
  {
    v: 'V3.2',
    title: '增长操作系统',
    desc: '8 Agent 协同工作流 + 数据回流自进化——闭环完成，系统开始自我优化。',
    note: '闭环跑通的第一天，系统自己优化了触达节奏。',
    current: true,
  },
];

const CARD_W = 300;
const GAP = 32;

export default function TimelineSection() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const [maxDrag, setMaxDrag] = useState(0);

  // 测量可拖拽距离（内容宽于视口才允许拖拽）
  useLayoutEffect(() => {
    const measure = () => {
      const vp = viewportRef.current;
      const track = trackRef.current;
      if (!vp || !track) return;
      setMaxDrag(Math.max(0, track.scrollWidth - vp.clientWidth));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    if (maxDrag === 0) x.set(0);
  }, [maxDrag, x]);

  // 惯性结束后的节点吸附
  const snapToNearest = () => {
    if (maxDrag === 0) return;
    const step = CARD_W + GAP;
    const idx = Math.round(-x.get() / step);
    const target = Math.min(Math.max(-idx * step, -maxDrag), 0);
    animate(x, target, { type: 'spring', stiffness: 260, damping: 32 });
  };

  const draggable = maxDrag > 0;

  return (
    <section className="noise-overlay bg-forest-900 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading dark eyebrow="Journey" title="从 V1.0 到 V3.2" />
      </div>

      {/* 可拖拽时间线（移动端主要浏览方式；desktop 整排展示） */}
      <div
        ref={viewportRef}
        className={cn('mx-auto max-w-[1440px] overflow-hidden px-6 lg:px-8', draggable && 'cursor-grab active:cursor-grabbing')}
      >
        <motion.div
          ref={trackRef}
          className="relative flex w-max gap-8 pt-10"
          style={{ x }}
          drag={draggable ? 'x' : false}
          dragConstraints={{ left: -maxDrag, right: 0 }}
          dragElastic={0.08}
          dragTransition={{ power: 0.3, timeConstant: 200 }}
          onDragEnd={snapToNearest}
        >
          {/* 时间线主轴：scaleX 0→1 */}
          <motion.span
            aria-hidden
            className="absolute left-0 top-0 h-px w-full origin-left bg-ivory-50/15"
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, margin: '-25% 0px' }}
            transition={{ duration: 1.2, ease: EASE }}
          />
          {VERSIONS.map((item, i) => (
            <div key={item.v} className="group relative w-[300px] shrink-0 select-none">
              {/* 节点圆点：stagger 弹出 */}
              <motion.span
                aria-hidden
                className={cn(
                  'absolute -top-10 left-6 block h-3 w-3 rounded-full border-2',
                  item.current
                    ? 'border-amber-500 bg-amber-500'
                    : 'border-sage-300/60 bg-forest-900',
                )}
                initial={{ scale: 0 }}
                whileInView={{ scale: 1 }}
                viewport={{ once: true, margin: '-25% 0px' }}
                transition={{
                  delay: 0.3 + i * 0.15,
                  type: 'spring',
                  stiffness: 400,
                  damping: 18,
                }}
              />
              {/* V3.2 节点琥珀光晕：3s 呼吸常驻 */}
              {item.current && (
                <motion.span
                  aria-hidden
                  className="absolute -top-[46px] left-[18px] h-6 w-6 rounded-full bg-amber-500/40 blur-md"
                  animate={{ opacity: [0.35, 0.75, 0.35], scale: [1, 1.35, 1] }}
                  transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
                />
              )}
              {/* 幕后注 tooltip */}
              <span className="pointer-events-none absolute -top-[74px] left-6 z-20 w-max max-w-[260px] whitespace-normal rounded-lg border border-ivory-50/15 bg-forest-950/95 px-3 py-1.5 text-[12px] leading-snug text-sage-300 opacity-0 shadow-float transition-opacity duration-300 group-hover:opacity-100">
                {item.note}
              </span>
              {/* 节点卡：y 24 淡入 */}
              <motion.div
                className={cn(
                  'rounded-2xl border p-6 transition-colors duration-300',
                  item.current
                    ? 'border-amber-500/40 bg-forest-800/80'
                    : 'border-ivory-50/10 bg-forest-800/60 hover:border-amber-500/50',
                )}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-25% 0px' }}
                transition={{ duration: 0.6, delay: 0.3 + i * 0.15, ease: EASE }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      'font-display text-xl font-bold tracking-tight',
                      item.current ? 'text-amber-400' : 'text-ivory-50',
                    )}
                  >
                    {item.v}
                  </span>
                  {item.current && (
                    <span className="rounded-full bg-amber-500 px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.12em] text-forest-950">
                      CURRENT
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-lg font-bold text-ivory-50">{item.title}</h3>
                <p className="mt-2.5 text-[13px] leading-[1.75] text-sage-300">{item.desc}</p>
              </motion.div>
            </div>
          ))}
        </motion.div>
      </div>

      {/* 拖拽提示（仅可拖拽时显示） */}
      {draggable && (
        <p className="mt-8 text-center font-mono text-[11px] tracking-[0.18em] text-sage-300/50">
          ← DRAG TO EXPLORE →
        </p>
      )}
    </section>
  );
}
