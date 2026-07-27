import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import {
  Eye,
  Globe,
  Link2,
  Lock,
  Plug,
  Server,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Capability = {
  icon: LucideIcon;
  name: string;
  desc: string;
};

const CAPABILITIES: Capability[] = [
  { icon: Plug, name: '邮件化 API 适配', desc: '不改现有 IT 架构，以邮件为协议接入各类企业系统。' },
  { icon: Lock, name: '权限隔离', desc: '多角色、多团队数据权限严格隔离，最小授权。' },
  { icon: Link2, name: '证据溯源', desc: '知识与内容全链路挂接原始证据，随时可审计。' },
  { icon: Eye, name: '全链路可观测', desc: '每个 Agent 的每次决策与执行均有日志可查。' },
  { icon: Undo2, name: '异常回退', desc: '外发内容支持审核回滚，异常任务自动熔断回退。' },
  { icon: Globe, name: '海外数据合规', desc: '目标市场数据采集合规策略，尊重渠道规则与隐私法规。' },
  { icon: ShieldCheck, name: '知识安全', desc: '企业知识库加密存储，不用于任何外部模型训练。' },
  { icon: Server, name: '私有化部署', desc: '支持专有云 / 本地化部署，数据不出企业边界。' },
];

/** S6 企业级底座与合规 — 8 项能力网格 */
export default function FoundationSection() {
  return (
    <section className="bg-grid-light bg-ivory-100 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Enterprise Foundation" title="企业级底座，开箱即合规" />
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((cap, i) => {
            const Icon = cap.icon;
            return (
              <motion.div
                key={cap.name}
                className="group rounded-2xl border border-forest-900/10 bg-white/70 p-6 transition-all duration-300 hover:-translate-y-1 hover:border-amber-500/50 hover:shadow-float"
                initial={{ opacity: 0, scale: 0.96 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, margin: '-12% 0px' }}
                transition={{ duration: 0.5, delay: i * 0.06, ease: EASE }}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-sage-100 text-forest-800 transition-colors duration-300 group-hover:bg-amber-500/15 group-hover:text-amber-600">
                  <span
                    style={{ transitionDuration: '600ms' }}
                    className="transition-transform ease-out group-hover:rotate-[360deg]"
                  >
                    <Icon size={20} />
                  </span>
                </span>
                <h3 className="mt-4 text-[16px] font-bold text-ink-900">{cap.name}</h3>
                <p className="mt-1.5 text-[13px] leading-[1.7] text-ink-600">{cap.desc}</p>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
