import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Brain,
  Compass,
  PenLine,
  Radar,
  Search,
  Send,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';
import { getAgentOrbitPosition } from './agentConstellationGeometry';

const BACK = [0.34, 1.56, 0.64, 1] as [number, number, number, number];

const AGENTS = [
  { name: '产品分析', icon: Brain, duty: '产品分析 Agent：把产品资料解析为结构化、可溯源的知识档案' },
  { name: '市场研究', icon: Compass, duty: '市场研究 Agent：持续扫描目标市场的规模、趋势与竞争格局' },
  { name: '客户搜索', icon: Search, duty: '客户搜索 Agent：按国家、行业、角色、采购场景，在全球公开数据中发现可解释的买家机会' },
  { name: '价值匹配', icon: Radar, duty: '价值匹配 Agent：把产品能力映射到每个买家的真实采购场景' },
  { name: '内容创作', icon: PenLine, duty: '内容创作 Agent：为每个渠道、每个买家生成原生语言的个性化内容' },
  { name: '合规检查', icon: ShieldCheck, duty: '合规检查 Agent：逐条核验待发内容的合规与事实一致性' },
  { name: '触达执行', icon: Send, duty: '触达执行 Agent：按最佳节奏在邮件、LinkedIn、WhatsApp 执行触达' },
  { name: '效果优化', icon: TrendingUp, duty: '效果优化 Agent：基于回流数据自动调优人群、内容与节奏' },
];

const DEFAULT_DESC = '8 个 Agent 围绕同一企业知识底座协同作业，7×24 不间断';

/** S5 8 Agent 星群（交互亮点） */
export default function AgentConstellation() {
  const navigate = useNavigate();
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          eyebrow="Agent Constellation"
          title="8 个 Agent，围绕同一个知识底座"
          align="center"
        />

        {/* 星群画布 */}
        <div className="relative mx-auto aspect-square w-full max-w-[640px] [container-type:inline-size]">
          {/* 扇区与节点共用旋转层，节点反向自转保持文字水平 */}
          <div className="absolute inset-0 animate-spin-slower" style={{ animationDuration: '720s' }}>
            <motion.svg
              viewBox="0 0 640 640"
              className="absolute inset-0 h-full w-full"
              initial={{ opacity: 0 }}
              whileInView={{ opacity: 1 }}
              viewport={{ once: true, margin: '-15% 0px' }}
              transition={{ duration: 1.2, delay: 0.5 }}
            >
              <motion.circle
                cx="320"
                cy="320"
                r="260"
                fill="none"
                stroke="#C98A2D"
                strokeWidth="1"
                strokeDasharray="1634"
                initial={{ strokeDashoffset: 1634 }}
                whileInView={{ strokeDashoffset: 0 }}
                viewport={{ once: true, margin: '-15% 0px' }}
                transition={{ duration: 1.2, ease: 'easeInOut', delay: 0.3 }}
                opacity="0.5"
              />
              {AGENTS.map((_, i) => {
                const angle = (i / AGENTS.length) * Math.PI * 2 - Math.PI / 2;
                const x = 320 + Math.cos(angle) * 260;
                const y = 320 + Math.sin(angle) * 260;
                return (
                  <line
                    key={i}
                    x1="320"
                    y1="320"
                    x2={x}
                    y2={y}
                    stroke={hovered === i ? '#D97B2B' : 'rgba(12,43,34,0.12)'}
                    strokeWidth={hovered === i ? 2 : 1}
                    className="transition-all duration-300"
                  />
                );
              })}
            </motion.svg>

            {AGENTS.map((a, i) => {
              const { leftPercent, topPercent } = getAgentOrbitPosition(i, AGENTS.length);
              const Icon = a.icon;
              return (
                <div
                  key={a.name}
                  className="absolute"
                  style={{
                    left: `${leftPercent}%`,
                    top: `${topPercent}%`,
                  }}
                >
                  <div className="-translate-x-1/2 -translate-y-1/2">
                    <div
                      className="animate-spin-slower"
                      style={{ animationDuration: '720s', animationDirection: 'reverse' }}
                    >
                      <motion.button
                        type="button"
                        onClick={() => navigate('/architecture#agents')}
                        onMouseEnter={() => setHovered(i)}
                        onMouseLeave={() => setHovered(null)}
                        className={cn(
                          'flex h-[clamp(52px,13.4375cqw,86px)] w-[clamp(52px,13.4375cqw,86px)] flex-col items-center justify-center gap-1 sm:gap-1.5 rounded-full border bg-white shadow-card transition-all duration-300',
                          hovered === i ? 'scale-110 border-amber-500/60 shadow-float' : 'border-forest-900/10',
                        )}
                        initial={{ scale: 0, opacity: 0 }}
                        whileInView={{ scale: 1, opacity: 1 }}
                        viewport={{ once: true, margin: '-15% 0px' }}
                        transition={{ type: 'tween', duration: 0.55, delay: 0.7 + i * 0.08, ease: BACK }}
                        aria-label={`${a.name} Agent，查看架构`}
                      >
                        <Icon size={20} className={hovered === i ? 'text-amber-500' : 'text-forest-800'} />
                        <span className="text-[10px] font-bold text-ink-900 sm:text-[11px]">{a.name}</span>
                      </motion.button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 核心 */}
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <motion.div
              className="flex h-[clamp(96px,28.125cqw,180px)] w-[clamp(96px,28.125cqw,180px)] flex-col items-center justify-center rounded-full bg-forest-900 text-center shadow-float"
              initial={{ scale: 0 }}
              whileInView={{ scale: 1 }}
              viewport={{ once: true, margin: '-15% 0px' }}
              transition={{ type: 'spring', stiffness: 200, damping: 16, duration: 0.7 }}
            >
              <div className="animate-breathe absolute inset-0 rounded-full bg-amber-500/10" aria-hidden />
              <p className="relative text-[12px] font-bold text-ivory-50 sm:text-[15px]">企业知识底座</p>
              <p className="relative mt-1 px-3 text-[9px] leading-relaxed text-sage-300 sm:mt-2 sm:px-6 sm:text-[11px]">
                产品理解 · 价值图谱 · 证据链
              </p>
            </motion.div>
          </div>
        </div>

        {/* 说明条 */}
        <div className="mx-auto mt-10 flex max-w-[720px] flex-col items-center gap-4 text-center">
          <span className="inline-flex items-center gap-2 rounded-full bg-sage-100 px-4 py-1.5 text-[13px] font-medium text-forest-800">
            <span className="relative flex h-2 w-2">
              <span className="absolute h-full w-full animate-ping rounded-full bg-forest-600 opacity-60" />
              <span className="relative h-2 w-2 rounded-full bg-forest-600" />
            </span>
            8 Agent 运行中
          </span>
          <p className="min-h-[24px] text-[14px] text-ink-600 transition-opacity duration-300">
            {hovered === null
              ? '今天已执行 1,284 次任务，12 条内容等待人工授权'
              : AGENTS[hovered].duty}
          </p>
          <p className="text-[12px] text-ink-400">{DEFAULT_DESC} · 点击节点查看架构详解</p>
        </div>
      </div>
    </section>
  );
}
