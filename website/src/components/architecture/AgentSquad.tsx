import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import {
  FileSearch,
  Globe2,
  PenLine,
  Search,
  Send,
  ShieldCheck,
  Target,
  TrendingUp,
} from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import CountUp from '@/components/CountUp';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Agent = {
  icon: LucideIcon;
  name: string;
  duty: string;
  io: string;
};

const AGENTS: Agent[] = [
  { icon: FileSearch, name: '产品分析 Agent', duty: '把资料变成结构化产品知识。', io: '资料库 → 产品知识 + 证据链' },
  { icon: Globe2, name: '市场研究 Agent', duty: '洞察目标国别市场与行业趋势。', io: '市场问题 → 国别/行业研究' },
  { icon: Search, name: '客户搜索 Agent', duty: '按国家、行业、角色、采购场景发现买家。', io: '搜索策略 → 可解释客户机会' },
  { icon: Target, name: '价值匹配 Agent', duty: '把产品价值对准每个客户的场景。', io: '客户画像 → 价值匹配方案' },
  { icon: PenLine, name: '内容创作 Agent', duty: '生成渠道原生的文案 / 图片 / 视频。', io: '匹配方案 → 一客一策内容' },
  { icon: ShieldCheck, name: '合规检查 Agent', duty: '内容合规与渠道规则双重把关。', io: '待发内容 → 合规通过/驳回' },
  { icon: Send, name: '触达执行 Agent', duty: '按节奏编排执行多渠道触达。', io: '授权任务 → 触达执行 + 频控' },
  { icon: TrendingUp, name: '效果优化 Agent', duty: '归因分析并自动优化下一轮。', io: '回流数据 → 优化策略' },
];

/** S4 8 Agent 详解（#agents） */
export default function AgentSquad() {
  return (
    <section id="agents" className="scroll-mt-[96px] bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Agent Squad" title="八个智能体，各守一环" />

        {/* 状态条 */}
        <motion.div
          className="mb-10 flex flex-wrap items-center gap-3"
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-15% 0px' }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <span className="flex items-center gap-2 rounded-full bg-sage-100 px-4 py-1.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-forest-600 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-forest-600" />
            </span>
            <span className="text-[13px] font-bold text-forest-900">8 Agent 运行中</span>
          </span>
          <span className="rounded-full border border-forest-900/10 bg-white px-4 py-1.5 text-[13px] text-ink-600">
            今天已执行{' '}
            <CountUp value={1284} className="font-display font-bold text-amber-500" />
            {' '}次任务
          </span>
        </motion.div>

        {/* 4×2 卡片网格 */}
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {AGENTS.map((agent, i) => {
            const Icon = agent.icon;
            return (
              <motion.div
                key={agent.name}
                className="group rounded-2xl border border-forest-900/10 bg-white/70 p-6 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-float"
                initial={{ opacity: 0, y: 32 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-12% 0px' }}
                transition={{ duration: 0.55, delay: i * 0.08, ease: EASE }}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-sage-100 text-forest-800 transition-colors duration-300 group-hover:bg-amber-500 group-hover:text-ivory-50">
                  <Icon size={20} />
                </span>
                <h3 className="mt-4 text-[17px] font-bold text-ink-900">{agent.name}</h3>
                <p className="mt-1.5 text-[13px] leading-[1.7] text-ink-600">{agent.duty}</p>
                <p className="mt-4 rounded-lg bg-ivory-200/60 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-ink-400 transition-colors duration-300 group-hover:bg-amber-500/10 group-hover:text-amber-600">
                  {agent.io}
                </p>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
