import { useRef } from 'react';
import { motion, useScroll, useSpring } from 'framer-motion';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const NODES = [
  {
    week: '第 1 周',
    title: '知识底座',
    text: '导入产品手册、技术文档、认证与案例资料 → 产品分析 Agent 输出结构化知识与证据链。',
  },
  {
    week: '第 2–3 周',
    title: '发现与验证',
    text: '客户搜索 Agent 按 7 国 × 汽配进口场景发现买家 → 海关数据 + 邮箱三重核验，沉淀 3,296 条可信线索。',
  },
  {
    week: '第 4–8 周',
    title: '触达与协同',
    text: '一客一策内容经合规检查 + 人工授权后多渠道发出；统一收件箱 AI 摘要，回复率爬升至 18.6%。',
  },
  {
    week: '第 9–12 周',
    title: '回流与成交',
    text: '询盘 67，成交 6 笔 $486K；数据回流自动优化话术与触达节奏，环比 +34.0%。',
  },
];

/** S5 案例深度 — 精成汽配 90 天时间线（深色，中央竖线左右交替） */
export default function CaseTimeline() {
  const lineRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: lineRef,
    offset: ['start 0.8', 'end 0.7'],
  });
  // scrub 0.5 等效：弹簧平滑跟随滚动进度
  const lineScale = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 26,
    restDelta: 0.001,
  });

  return (
    <section id="case" className="noise-overlay scroll-mt-[72px] bg-forest-950 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          dark
          eyebrow="Case Study"
          title="精成汽配：90 天，从资料库到 $486K 成交"
        />

        <div ref={lineRef} className="relative">
          {/* 竖线底轨：桌面中央 / 移动左侧 */}
          <div
            className="absolute bottom-0 left-[15px] top-0 w-px bg-ivory-50/10 md:left-1/2 md:-translate-x-1/2"
            aria-hidden
          />
          {/* 竖线生长（scaleY scrub） */}
          <motion.div
            className="absolute bottom-0 left-[15px] top-0 w-px origin-top bg-gradient-to-b from-amber-500 to-gold-500 md:left-1/2 md:-translate-x-1/2"
            style={{ scaleY: lineScale }}
            aria-hidden
          />

          <div className="space-y-10 md:space-y-16">
            {NODES.map((node, i) => {
              const leftSide = i % 2 === 0;
              return (
                <div key={node.week} className="relative md:grid md:grid-cols-2 md:gap-24">
                  {/* 节点圆点：经过时琥珀点亮 + 脉冲一次 */}
                  <motion.span
                    className="absolute left-[15px] top-8 z-10 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-forest-950 md:left-1/2"
                    initial={{ scale: 0, backgroundColor: '#1B4A3A' }}
                    whileInView={{
                      scale: [0, 1, 1.6, 1],
                      backgroundColor: '#D97B2B',
                    }}
                    viewport={{ once: true, margin: '-20% 0px' }}
                    transition={{ duration: 0.6, times: [0, 0.4, 0.7, 1], ease: EASE }}
                    aria-hidden
                  />
                  <motion.div
                    className={cn(
                      'group ml-12 rounded-2xl border border-ivory-50/10 bg-forest-800/60 p-6 transition-colors duration-300 hover:border-amber-500/50 md:ml-0 md:p-7',
                      leftSide ? 'md:col-start-1' : 'md:col-start-2',
                    )}
                    initial={{ opacity: 0, x: leftSide ? -48 : 48 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true, margin: '-20% 0px' }}
                    transition={{ duration: 0.65, ease: EASE }}
                  >
                    <p className="font-mono text-[12px] tracking-[0.18em] text-amber-400">
                      {node.week}
                    </p>
                    <h3 className="mt-2.5 text-xl font-bold text-ivory-50">
                      {node.title}
                    </h3>
                    <p className="mt-3 text-[14px] leading-[1.8] text-sage-300">{node.text}</p>
                  </motion.div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 客户引言大卡 */}
        <motion.figure
          className="relative mx-auto mt-20 max-w-[760px] overflow-hidden rounded-3xl border border-ivory-50/10 bg-forest-800/60 p-8 md:p-10"
          initial={{ opacity: 0, y: 40 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <span
            className="absolute left-0 top-0 h-[3px] w-full bg-gradient-to-r from-amber-500 to-gold-500"
            aria-hidden
          />
          <span
            className="pointer-events-none absolute -top-6 right-6 select-none font-display text-[140px] font-bold leading-none text-amber-500/15"
            aria-hidden
          >
            “
          </span>
          <blockquote className="text-[17px] leading-[1.8] text-ivory-50 md:text-xl">
            我们把二十年的工艺文档交给 Aivoya，三个月后，德国和墨西哥的买家开始主动回复我们。
          </blockquote>
          <figcaption className="mt-7 flex items-center gap-3.5">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500 text-[17px] font-bold text-ivory-50">
              睿
            </span>
            <div>
              <p className="text-[15px] font-bold text-ivory-50">张睿</p>
              <p className="text-[12px] text-sage-300">国际业务总监 · 宁波精成汽车部件</p>
            </div>
          </figcaption>
        </motion.figure>
      </div>
    </section>
  );
}
