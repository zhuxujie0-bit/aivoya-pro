import { motion } from 'framer-motion';
import { FileCheck, Mountain, UserCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Principle = { icon: LucideIcon; title: string; desc: string };

const PRINCIPLES: Principle[] = [
  {
    icon: FileCheck,
    title: '证据优先',
    desc: '没有证据的话一句也不对客户说；系统的每句表达都可溯源。',
  },
  {
    icon: UserCheck,
    title: '人来拍板',
    desc: 'AI 负责规模与速度，人负责判断与授权；每条外发内容可审核、可回滚。',
  },
  {
    icon: Mountain,
    title: '长期主义',
    desc: '不追短期群发数字，只沉淀企业自己的知识底座与增长资产。',
  },
];

export default function PrinciplesSection() {
  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Principles" title="三件事，我们不妥协" />
        <div className="grid gap-6 md:grid-cols-3 md:gap-8">
          {PRINCIPLES.map((p, i) => (
            <motion.div
              key={p.title}
              className="group relative overflow-hidden rounded-2xl border border-forest-900/10 bg-white/70 p-8 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-float"
              initial={{ opacity: 0, y: 40 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-20% 0px' }}
              transition={{ duration: 0.6, delay: i * 0.1, ease: EASE }}
            >
              {/* 顶部琥珀线：hover 绘出 */}
              <span
                aria-hidden
                className="hairline-amber absolute inset-x-0 top-0 h-[2px] origin-left scale-x-0 transition-transform duration-500 group-hover:scale-x-100"
              />
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-forest-900/[0.06] text-forest-900 transition-colors duration-300 group-hover:bg-amber-500/15 group-hover:text-amber-500">
                <p.icon size={22} />
              </span>
              <h3 className="mt-6 text-xl font-bold text-ink-900 md:text-2xl md:leading-[1.35]">
                {p.title}
              </h3>
              <p className="mt-3 text-[15px] leading-[1.75] text-ink-600">{p.desc}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
