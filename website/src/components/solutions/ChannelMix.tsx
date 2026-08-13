import { motion } from 'framer-motion';
import { Linkedin, Mail, MessageCircle, RefreshCcw } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import CountUp from '@/components/CountUp';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const CHANNELS = [
  {
    name: 'Email',
    pct: 67.3,
    color: '#123A2E',
    replyRate: 16.2,
    insight: '承载正式开发信与批量触达',
    reached: 1240,
    icon: Mail,
  },
  {
    name: 'LinkedIn',
    pct: 21.0,
    color: '#4E7A63',
    replyRate: 21.4,
    insight: '用行业内容建立专业信任',
    reached: 386,
    icon: Linkedin,
  },
  {
    name: 'WhatsApp',
    pct: 11.7,
    color: '#C98A2D',
    replyRate: 24.8,
    insight: '高频即时，样品确认与跟单',
    reached: 216,
    icon: MessageCircle,
  },
];

/** S4 渠道组合与数据 — 横向条形图 + 洞察卡 */
export default function ChannelMix() {
  return (
    <section className="bg-grid-light bg-ivory-100 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Channel Mix" title="三个渠道，三种回复率" />

        <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
          {/* 左：横向条形图 */}
          <div className="space-y-6 self-center">
            {CHANNELS.map((c, i) => (
              <div key={c.name} className="group relative">
                {/* hover tooltip */}
                <span className="pointer-events-none absolute -top-3 left-28 z-10 whitespace-nowrap rounded-md bg-forest-900 px-2.5 py-1 font-mono text-[11px] text-ivory-50 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                  回复率 vs 行业均值 ~2%
                </span>
                <div className="flex items-center gap-4">
                  <span className="flex w-24 shrink-0 items-center gap-2 text-[14px] font-bold text-ink-900">
                    <c.icon size={16} className="shrink-0 text-sage-500" />
                    {c.name}
                  </span>
                  <div className="relative h-12 flex-1">
                    <motion.div
                      className="flex h-full items-center rounded-lg px-4 transition-all duration-300 group-hover:brightness-125"
                      style={{
                        width: `${c.pct}%`,
                        backgroundColor: c.color,
                        transformOrigin: 'left',
                      }}
                      initial={{ scaleX: 0 }}
                      whileInView={{ scaleX: 1 }}
                      viewport={{ once: true, margin: '-15% 0px' }}
                      transition={{ duration: 1, delay: i * 0.2, ease: EASE }}
                    >
                      <span className="whitespace-nowrap font-display text-[14px] font-bold text-ivory-50">
                        <CountUp
                          value={c.pct}
                          decimals={1}
                          suffix="%"
                          duration={1}
                          delay={i * 0.2}
                        />
                      </span>
                    </motion.div>
                    {/* 回复率 badge */}
                    <motion.span
                      className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-forest-900/10 bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-ink-600 shadow-card"
                      style={{ left: `calc(${c.pct}% + 12px)` }}
                      initial={{ opacity: 0 }}
                      whileInView={{ opacity: 1 }}
                      viewport={{ once: true, margin: '-15% 0px' }}
                      transition={{ duration: 0.5, delay: 0.5 + i * 0.2 }}
                    >
                      回复率 {c.replyRate}%
                    </motion.span>
                  </div>
                </div>
              </div>
            ))}
            <p className="flex items-start gap-2 pt-2 text-[13px] leading-relaxed text-ink-400">
              <RefreshCcw size={14} className="mt-0.5 shrink-0 text-sage-500" />
              数据回流后，效果优化 Agent 每月自动调整渠道配比。
            </p>
          </div>

          {/* 右：洞察卡 */}
          <div className="space-y-4">
            {CHANNELS.map((c, i) => (
              <motion.div
                key={c.name}
                className="group relative flex items-center gap-5 overflow-hidden rounded-2xl border border-forest-900/10 bg-white/70 p-5 transition-all duration-300 hover:-translate-y-1 hover:shadow-float md:p-6"
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-20% 0px' }}
                transition={{ duration: 0.6, delay: i * 0.1, ease: EASE }}
              >
                <span
                  className="absolute left-0 top-0 h-[2px] w-full origin-left scale-x-0 bg-gradient-to-r from-amber-500 to-gold-500 transition-transform duration-500 group-hover:scale-x-100"
                  aria-hidden
                />
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ivory-50"
                  style={{ backgroundColor: c.color }}
                >
                  <c.icon size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-bold text-ink-900">{c.name}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink-600">{c.insight}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-display text-[24px] font-bold leading-none text-forest-900">
                    <CountUp value={c.reached} delay={i * 0.1} />
                  </p>
                  <p className="mt-1 text-[11px] text-ink-400">本月触达</p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
