import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';

export const TICKER_EVENTS = [
  '[10:38:06] 内容创作 Agent 生成 WhatsApp 西语版开场白 ×6',
  '[10:37:41] 客户搜索 Agent 在德国新发现 23 家汽配进口商',
  '[10:36:58] 合规检查 Agent 通过 12 条待发内容',
  '[10:35:12] 线索验证 Agent 完成 86 条邮箱可达性核验',
  '[10:33:47] 效果优化 Agent 将 LinkedIn 触达节奏上调 15%',
];

function LiveBadge() {
  return (
    <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-ivory-50/15 px-2 py-0.5">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
      </span>
      <span className="font-mono text-[10px] font-medium tracking-widest text-ivory-50/90">LIVE</span>
    </span>
  );
}

function TickerLine({ text }: { text: string }) {
  const ts = text.match(/^\[[^\]]+\]/)?.[0] ?? '';
  const rest = text.slice(ts.length);
  return (
    <span className="whitespace-nowrap font-mono text-[13px]">
      <span className="text-amber-400">{ts}</span>
      <span className="text-sage-300">{rest}</span>
    </span>
  );
}

type AgentTickerProps = {
  variant?: 'marquee' | 'vertical';
  className?: string;
};

/** 全站共享的 Agent 实时事件滚动条 */
export default function AgentTicker({ variant = 'marquee', className }: AgentTickerProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (variant !== 'vertical') return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % TICKER_EVENTS.length), 4000);
    return () => window.clearInterval(t);
  }, [variant]);

  if (variant === 'vertical') {
    return (
      <div className={cn('flex items-center gap-3 overflow-hidden', className)}>
        <LiveBadge />
        <div className="relative h-5 flex-1 overflow-hidden">
          <AnimatePresence mode="wait">
            <motion.div
              key={index}
              className="absolute inset-0 flex items-center"
              initial={{ y: 16, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -16, opacity: 0 }}
              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            >
              <TickerLine text={TICKER_EVENTS[index]} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    );
  }

  const doubled = [...TICKER_EVENTS, ...TICKER_EVENTS];
  return (
    <div className={cn('flex items-center gap-4 overflow-hidden', className)}>
      <LiveBadge />
      <div className="relative flex-1 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_6%,black_94%,transparent)]">
        <div className="animate-marquee-x flex w-max items-center gap-10">
          {doubled.map((e, i) => (
            <TickerLine key={`${e}-${i}`} text={e} />
          ))}
        </div>
      </div>
    </div>
  );
}
