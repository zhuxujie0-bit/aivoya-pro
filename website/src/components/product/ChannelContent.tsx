import { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Linkedin, Mail, MessageCircle, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Channel = {
  id: string;
  name: string;
  icon: LucideIcon;
  desc: string;
  rate: string;
  sampleLabel: string;
  sample: string[];
};

const CHANNELS: Channel[] = [
  {
    id: 'email',
    name: 'Email',
    icon: Mail,
    desc: '正式开发信，引用对方进口记录与产品参数',
    rate: '16.2%',
    sampleLabel: '开发信 · EN',
    sample: [
      'Subject: Fine-blanked gear plates — matched to your Q3 imports',
      'Hi Klaus, your team imported 420K pcs of precision stamping',
      'parts last quarter. Our DIN 8-grade fine-blanking line already',
      'supplies 3 German Tier-1s. 2-page spec attached →',
    ],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    icon: Linkedin,
    desc: '行业洞察切入的私信 + 公司页内容',
    rate: '21.4%',
    sampleLabel: '私信 · EN',
    sample: [
      'Klaus, your post on EV platform lightweighting resonated.',
      'We just published a teardown: how fine-blanking cuts 11%',
      'of bracket weight without tooling changes.',
      'Happy to send the PDF — no strings. — Rui',
    ],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    icon: MessageCircle,
    desc: '西语/英语即时开场白 + 产品短视频',
    rate: '24.8%',
    sampleLabel: '开场白 · ES',
    sample: [
      'Hola Sofía, soy Rui de Ningbo Engintel.',
      'Vi que distribuyen componentes de suspensión en MX —',
      'tenemos un video de 40s de nuestra línea de estampado fino.',
      '¿Se lo envío por aquí?',
    ],
  },
];

const FORMAT_CHIPS = ['文案', '图片', '视频', '数字人', '海报', 'Landing Page'];

/** S4 渠道原生内容 — 一客一策，一渠道一表达（深色区块） */
export default function ChannelContent() {
  const [reduce] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [active, setActive] = useState(0);
  const [visibleLines, setVisibleLines] = useState(0);

  // 切换渠道时重置打字进度（渲染期派生状态，避免级联 effect）
  const [prevActive, setPrevActive] = useState(active);
  if (prevActive !== active) {
    setPrevActive(active);
    setVisibleLines(0);
  }

  const channel = CHANNELS[active];
  const shownLines = reduce ? channel.sample.length : visibleLines;

  // 打字机效果：逐行出现（每行 0.3s，最多 4 行）
  useEffect(() => {
    if (reduce) return;
    let i = 0;
    const total = CHANNELS[active].sample.length;
    const t = window.setInterval(() => {
      i += 1;
      setVisibleLines(i);
      if (i >= total) window.clearInterval(t);
    }, 300);
    return () => window.clearInterval(t);
  }, [active, reduce]);

  return (
    <section className="noise-overlay relative overflow-hidden bg-forest-900 py-20 md:py-28">
      <div className="mx-auto grid max-w-[1200px] items-center gap-12 px-6 lg:grid-cols-[1fr_1.2fr] lg:gap-16 lg:px-8">
        {/* 左：文案 */}
        <div>
          <motion.p
            className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]"
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-18% 0px' }}
            transition={{ duration: 0.5, ease: EASE }}
          >
            <span className="h-2 w-2 bg-amber-400" aria-hidden />
            Channel Native
          </motion.p>
          <motion.h3
            className="mt-5 text-[24px] font-bold leading-[1.35] text-ivory-50 md:text-[32px]"
            initial={{ opacity: 0, y: 32 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-18% 0px' }}
            transition={{ duration: 0.6, delay: 0.08, ease: EASE }}
          >
            一客一策，一渠道一表达
          </motion.h3>
          <motion.p
            className="mt-4 text-[15px] leading-[1.8] text-sage-300"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-18% 0px' }}
            transition={{ duration: 0.6, delay: 0.16, ease: EASE }}
          >
            同一家客户，在 Email、LinkedIn、WhatsApp 上是三种打开方式。内容创作 Agent
            基于同一知识底座，为每个渠道生成原生表达，合规检查 Agent 逐条放行。
          </motion.p>
          <motion.div
            className="mt-6 flex flex-wrap gap-2"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-18% 0px' }}
            transition={{ duration: 0.6, delay: 0.24, ease: EASE }}
          >
            {FORMAT_CHIPS.map((c) => (
              <span
                key={c}
                className="rounded-full border border-ivory-50/15 px-3.5 py-1.5 text-[12px] font-medium text-sage-300 transition-colors hover:border-amber-500/40 hover:text-amber-400"
              >
                {c}
              </span>
            ))}
          </motion.div>
        </div>

        {/* 右：渠道卡 + 示例预览 */}
        <div>
          <div className="grid grid-cols-3 gap-3">
            {CHANNELS.map((ch, i) => (
              <motion.button
                key={ch.id}
                type="button"
                onClick={() => setActive(i)}
                className={cn(
                  'rounded-2xl border p-4 text-left transition-all duration-300 md:p-5',
                  active === i
                    ? 'border-amber-500/60 bg-forest-800 shadow-[0_0_32px_rgba(217,123,43,0.12)]'
                    : 'border-ivory-50/10 bg-forest-800/60 hover:border-amber-500/40',
                )}
                initial={{ opacity: 0, y: 32 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-18% 0px' }}
                transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }}
              >
                <ch.icon
                  size={20}
                  className={cn('transition-colors', active === i ? 'text-amber-400' : 'text-sage-300')}
                />
                <p className="mt-3 text-[15px] font-bold text-ivory-50">{ch.name}</p>
                <p className="mt-1.5 hidden text-[12px] leading-relaxed text-sage-300 md:block">{ch.desc}</p>
                <p className="mt-3 font-mono text-[11px] text-sage-300/70">
                  回复率 <span className="font-display text-[14px] font-bold text-amber-400">{ch.rate}</span>
                </p>
              </motion.button>
            ))}
          </div>

          {/* 示例片段（打字机逐行） */}
          <AnimatePresence mode="wait">
            <motion.div
              key={channel.id}
              className="group relative mt-4 rounded-2xl border border-ivory-50/10 bg-forest-950/70 p-5 md:p-6"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35, ease: EASE }}
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-sage-300/70">
                  <channel.icon size={13} className="text-amber-400" />
                  {channel.name} · {channel.sampleLabel}
                </span>
                <span className="flex gap-1.5" aria-hidden>
                  <i className="h-2 w-2 rounded-full bg-ivory-50/15" />
                  <i className="h-2 w-2 rounded-full bg-ivory-50/15" />
                  <i className="h-2 w-2 rounded-full bg-amber-500/50" />
                </span>
              </div>
              <div className="min-h-[104px] space-y-1.5 font-mono text-[12px] leading-relaxed text-sage-300 md:text-[13px]">
                {channel.sample.slice(0, shownLines).map((line, i) => (
                  <motion.p
                    key={`${channel.id}-${i}`}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.25, ease: EASE }}
                  >
                    {line}
                  </motion.p>
                ))}
                {visibleLines < channel.sample.length && (
                  <span className="inline-block h-4 w-2 animate-caret-blink bg-amber-500/80" aria-hidden />
                )}
              </div>
              {/* hover badge */}
              <div className="pointer-events-none absolute -top-3 right-4 flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-forest-900 px-3 py-1 text-[11px] font-medium text-amber-400 opacity-0 shadow-card transition-opacity duration-300 group-hover:opacity-100">
                <ShieldCheck size={12} />
                由内容创作 Agent 生成 · 合规检查 Agent 已通过
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
