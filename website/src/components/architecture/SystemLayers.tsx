import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import { Bot, Brain, Check, Database, Layers, Send } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Layer = {
  icon: LucideIcon;
  name: string;
  en: string;
  desc: string;
  tags: string[];
  points: string[];
};

const LAYERS: Layer[] = [
  {
    icon: Layers,
    name: '接入层',
    en: 'Ingestion',
    desc: '多模态资料接入：图片 / 视频 / PDF / Office / 网页 / ZIP；邮件化 API 适配既有系统。',
    tags: ['图片', '视频', 'PDF', 'Office', '网页', 'ZIP', '邮件化 API'],
    points: [
      '图片 / 视频 / PDF / Office / 网页 / ZIP 全格式接入',
      '邮件化 API 适配既有业务系统，无需改造 IT 架构',
      '增量资料自动同步与版本管理',
      '接入即建档，来源批次全程留痕',
    ],
  },
  {
    icon: Brain,
    name: '知识层',
    en: 'Knowledge',
    desc: '产品理解与知识引擎 + 动态价值图谱：OCR、语义抽取、结构化推理；证据溯源链。',
    tags: ['OCR', '语义抽取', '结构化推理', '动态价值图谱', '证据溯源链'],
    points: [
      'OCR 与语义抽取，把资料转成结构化产品知识',
      '动态价值图谱，沉淀产品—场景—客户关系',
      '每条知识挂接证据溯源链，可信度可评级',
      '知识底座被 8 个 Agent 实时共享',
    ],
  },
  {
    icon: Bot,
    name: '智能体层',
    en: 'Agents',
    desc: '8 个 Agent 共享同一知识底座协同作业；任务编排、审核机制、异常回退。',
    tags: ['8 Agent 协同', '任务编排', '审核机制', '异常回退'],
    points: [
      '8 个 Agent 共享同一知识底座协同作业',
      '统一任务编排与调度，跨 Agent 接力执行',
      '外发内容审核机制，人工可随时介入',
      '异常任务自动熔断回退，不留脏数据',
    ],
  },
  {
    icon: Send,
    name: '执行层',
    en: 'Execution',
    desc: 'Email / LinkedIn / WhatsApp / Landing Page 多渠道触达；频率控制、A/B 测试、统一收件箱。',
    tags: ['Email', 'LinkedIn', 'WhatsApp', 'Landing Page', 'A/B 测试', '统一收件箱'],
    points: [
      'Email / LinkedIn / WhatsApp / Landing Page 多渠道触达',
      '发送频率控制与渠道节奏编排',
      '文案与落地页 A/B 测试',
      '所有渠道回复汇入统一收件箱',
    ],
  },
  {
    icon: Database,
    name: '数据层',
    en: 'Data',
    desc: '全事件回流归因（打开 / 点击 / 回复 / 询盘 / 成交）；全链路可观测；自动优化规则与素材。',
    tags: ['全事件回流', '归因分析', '可观测', '自动优化'],
    points: [
      '打开 / 点击 / 回复 / 询盘 / 成交全事件回流归因',
      '全链路可观测，每次决策均有日志',
      '自动优化规则与素材，越用越聪明',
      '数据回写知识层，驱动系统自进化',
    ],
  },
];

/** 层间竖向琥珀虚线箭头（stroke 依次绘出，每段 0.4s） */
function FlowArrow({ delay }: { delay: number }) {
  return (
    <div className="flex justify-center py-0.5" aria-hidden>
      <svg width="16" height="34" viewBox="0 0 16 34" fill="none">
        <motion.line
          x1="8"
          y1="2"
          x2="8"
          y2="27"
          stroke="#D97B2B"
          strokeOpacity="0.6"
          strokeWidth="1.5"
          strokeDasharray="4 4"
          initial={{ pathLength: 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true, margin: '-12% 0px' }}
          transition={{ duration: 0.4, delay, ease: 'linear' }}
        />
        <motion.path
          d="M4 25 L8 32 L12 25"
          stroke="#D97B2B"
          strokeOpacity="0.9"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, margin: '-12% 0px' }}
          transition={{ duration: 0.25, delay: delay + 0.35 }}
        />
      </svg>
    </div>
  );
}

/** 回环虚线（数据层 → 知识层）：绘出后持续流动 */
function LoopBack({ delay }: { delay: number }) {
  const [flowing, setFlowing] = useState(false);
  const d = 'M10 96 C 62 96 62 30 16 30';
  return (
    <div
      className="pointer-events-none absolute -right-3 top-0 hidden h-full w-[80px] lg:block"
      aria-hidden
    >
      <svg
        className="h-full w-full"
        viewBox="0 0 80 100"
        preserveAspectRatio="none"
        fill="none"
      >
        {!flowing ? (
          <motion.path
            d={d}
            stroke="#D97B2B"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeDasharray="7 7"
            vectorEffect="non-scaling-stroke"
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true, margin: '-12% 0px' }}
            transition={{ duration: 0.6, delay, ease: 'linear' }}
            onAnimationComplete={() => setFlowing(true)}
          />
        ) : (
          <motion.path
            d={d}
            stroke="#D97B2B"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeDasharray="7 7"
            vectorEffect="non-scaling-stroke"
            initial={{ strokeDashoffset: 0 }}
            animate={{ strokeDashoffset: [0, -28] }}
            transition={{ duration: 2, ease: 'linear', repeat: Infinity }}
          />
        )}
        {/* 箭头（指向知识层） */}
        <motion.path
          d="M24 24 L13 30 L24 36"
          stroke="#D97B2B"
          strokeOpacity="0.9"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, margin: '-12% 0px' }}
          transition={{ duration: 0.3, delay: delay + 0.55 }}
        />
      </svg>
      <motion.span
        className="absolute right-0 top-[60%] whitespace-nowrap rounded-full border border-amber-500/30 bg-forest-900 px-2.5 py-1 font-mono text-[10px] tracking-wider text-amber-400"
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true, margin: '-12% 0px' }}
        transition={{ duration: 0.4, delay: delay + 0.7 }}
      >
        数据回流 · 自进化
      </motion.span>
    </div>
  );
}

/** S3 五层系统架构 — 交互分层图 */
export default function SystemLayers() {
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const reduce = useReducedMotion();

  const active = pinned ?? hovered;
  // reduced-motion：直接展开全部内容
  const isOpen = (i: number) => (reduce ? true : active === i);
  const isDimmed = (i: number) => !reduce && active !== null && active !== i;

  return (
    <section className="noise-overlay bg-forest-900 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading dark eyebrow="System Layers" title="五层架构，数据向下流动、价值向上生长" />

        <div className="relative" onMouseLeave={() => setHovered(null)}>
          {/* 回环虚线：数据层 → 知识层 */}
          <LoopBack delay={0.6 + 4 * 0.4 + 0.4} />

          {LAYERS.map((layer, i) => {
            const Icon = layer.icon;
            const open = isOpen(i);
            return (
              <div key={layer.name}>
                {i > 0 && <FlowArrow delay={0.6 + (i - 1) * 0.4} />}
                <motion.div
                  initial={{ opacity: 0, x: -40 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, margin: '-12% 0px' }}
                  transition={{ duration: 0.6, delay: 0.1 + i * 0.12, ease: EASE }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={open}
                    onMouseEnter={() => setHovered(i)}
                    onClick={() => setPinned((p) => (p === i ? null : i))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPinned((p) => (p === i ? null : i));
                      }
                    }}
                    style={{ transitionDuration: '400ms' }}
                    className={cn(
                      'cursor-pointer rounded-2xl border p-5 outline-none transition-all md:p-6',
                      'focus-visible:border-amber-500/60',
                      open
                        ? 'border-amber-500/60 bg-forest-800'
                        : 'border-ivory-50/10 bg-forest-800/40 hover:border-amber-500/40 hover:bg-forest-800/70',
                      isDimmed(i) && 'opacity-50',
                    )}
                  >
                    <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-6">
                      {/* 图标 + 名称 */}
                      <div className="flex min-w-0 items-center gap-4 md:w-[300px] md:shrink-0">
                        <span
                          style={{ transitionDuration: '400ms' }}
                          className={cn(
                            'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl transition-colors',
                            open ? 'bg-amber-500 text-ivory-50' : 'bg-forest-700/70 text-amber-400',
                          )}
                        >
                          <Icon size={22} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[17px] font-bold text-ivory-50">
                            {layer.name}
                          </p>
                          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-sage-300/70">
                            Layer {i + 1} · {layer.en}
                          </p>
                        </div>
                      </div>
                      {/* 描述 */}
                      <p className="min-w-0 flex-1 text-[13px] leading-[1.75] text-sage-300">
                        {layer.desc}
                      </p>
                      {/* 技术标签 chips */}
                      <div className="flex flex-wrap gap-1.5 md:w-[240px] md:shrink-0 md:justify-end">
                        {layer.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-full border border-ivory-50/15 px-2.5 py-1 text-[11px] text-sage-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* 展开详细说明面板（max-height + opacity 过渡 0.4s） */}
                    <div
                      className={cn(
                        'overflow-hidden transition-all [transition-duration:400ms] ease-out',
                        open ? 'mt-5 max-h-[360px] opacity-100' : 'max-h-0 opacity-0',
                      )}
                    >
                      <div className="grid gap-2.5 border-t border-ivory-50/10 pt-5 sm:grid-cols-2">
                        {layer.points.map((pt) => (
                          <div key={pt} className="flex items-start gap-2.5">
                            <Check size={15} className="mt-0.5 shrink-0 text-amber-400" />
                            <p className="text-[13px] leading-relaxed text-ivory-50/90">{pt}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </motion.div>
              </div>
            );
          })}

          {/* 移动端回环标注 */}
          <p className="mt-6 text-center font-mono text-[11px] tracking-wider text-amber-400/90 lg:hidden">
            ↺ 数据回流 · 自进化（数据层 → 知识层）
          </p>
        </div>
      </div>
    </section>
  );
}
