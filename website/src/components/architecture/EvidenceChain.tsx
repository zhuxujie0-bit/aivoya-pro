import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion';
import type { MotionValue } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import { Brain, FileText, FolderUp, Quote, X } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type ChainNode = {
  icon: LucideIcon;
  step: string;
  label: string;
  content: ReactNode;
  tip: string;
  finalOpacity: number;
  clickable?: boolean;
};

const NODES: ChainNode[] = [
  {
    icon: Quote,
    step: '01',
    label: '对外表达',
    content: '「月产能 80 万件，交期 15 天」',
    tip: 'Agent 生成并外发给客户的真实触达话术',
    finalOpacity: 1,
  },
  {
    icon: Brain,
    step: '02',
    label: '结构化知识',
    content: '产能知识条目',
    tip: '从证据中抽取、被 8 个 Agent 共享的结构化知识条目',
    finalOpacity: 0.92,
  },
  {
    icon: FileText,
    step: '03',
    label: '证据文档',
    content: '《产线审计报告 2025Q3.pdf》第 12 页',
    tip: '知识条目挂接的原始证据文档 · 点击查看模拟预览',
    finalOpacity: 0.84,
    clickable: true,
  },
  {
    icon: FolderUp,
    step: '04',
    label: '原始资料',
    content: '上传批次 #A-1042 · 2025-11-03',
    tip: '企业上传的原始资料批次，接入即建档、全程留痕',
    finalOpacity: 0.76,
  },
];

/** 单个链路节点（scroll scrub 点亮） */
function ChainNodeCard({
  node,
  index,
  progress,
  lit,
  onOpenPdf,
}: {
  node: ChainNode;
  index: number;
  progress: MotionValue<number>;
  lit: boolean;
  onOpenPdf: () => void;
}) {
  const start = index * 0.22;
  const opacity = useTransform(progress, [start, start + 0.14], [0.35, node.finalOpacity]);
  const dotOn = useTransform(progress, [start, start + 0.08], [0, 1]);
  const Icon = node.icon;

  const inner = (
    <>
      {/* hover tooltip */}
      <span className="pointer-events-none absolute -top-3 left-1/2 z-20 w-max max-w-[230px] -translate-x-1/2 -translate-y-full rounded-lg border border-ivory-50/15 bg-forest-800 px-3 py-2 text-center text-[11px] leading-relaxed text-sage-300 opacity-0 shadow-float transition-opacity duration-300 group-hover:opacity-100">
        {node.tip}
      </span>
      <div className="flex items-center gap-2.5">
        <span className="relative flex h-3 w-3 shrink-0">
          <span className="absolute inset-0 rounded-full bg-sage-500/40" />
          <motion.span
            className="absolute inset-0 rounded-full bg-amber-500 shadow-[0_0_12px_rgba(217,123,43,0.7)]"
            style={{ opacity: dotOn }}
          />
        </span>
        <span className="font-mono text-[10px] tracking-[0.18em] text-sage-300/70">
          {node.step}
        </span>
        <span className="text-[14px] font-bold text-ivory-50">{node.label}</span>
        <Icon size={16} className="ml-auto shrink-0 text-amber-400/80" />
      </div>
      <p className="mt-3 text-[13px] leading-[1.7] text-sage-300">{node.content}</p>
      {index === 1 && (
        <AnimatePresence>
          {lit && (
            <motion.span
              className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 font-mono text-[11px] font-medium text-amber-400"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 16 }}
            >
              可信度 0.97
            </motion.span>
          )}
        </AnimatePresence>
      )}
      {node.clickable && (
        <p className="mt-3 font-mono text-[10px] tracking-wider text-amber-400/80">
          点击查看文档预览 →
        </p>
      )}
    </>
  );

  const className = cn(
    'group relative h-full rounded-2xl border p-5 transition-colors duration-300',
    node.clickable
      ? 'cursor-pointer border-amber-500/30 bg-forest-800/60 hover:border-amber-500/60'
      : 'border-ivory-50/15 bg-forest-800/50 hover:border-ivory-50/30',
  );

  return (
    <motion.div className="h-full" style={{ opacity }}>
      {node.clickable ? (
        <button type="button" onClick={onOpenPdf} className={cn(className, 'w-full text-left')}>
          {inner}
        </button>
      ) : (
        <div className={className}>{inner}</div>
      )}
    </motion.div>
  );
}

/** 节点间虚线段（scrub 绘出） */
function ChainLink({ index, progress }: { index: number; progress: MotionValue<number> }) {
  const pathLength = useTransform(
    progress,
    [index * 0.22 + 0.14, (index + 1) * 0.22],
    [0, 1],
  );
  return (
    <div className="flex items-center justify-center py-2 lg:py-0" aria-hidden>
      {/* 横向（桌面） */}
      <svg className="hidden h-3 w-full lg:block" viewBox="0 0 100 12" preserveAspectRatio="none" fill="none">
        <motion.line
          x1="2"
          y1="6"
          x2="90"
          y2="6"
          stroke="#D97B2B"
          strokeOpacity="0.6"
          strokeWidth="1.5"
          strokeDasharray="5 5"
          vectorEffect="non-scaling-stroke"
          style={{ pathLength }}
        />
        <path d="M88 2 L97 6 L88 10" stroke="#D97B2B" strokeOpacity="0.9" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* 竖向（移动） */}
      <svg className="h-8 w-3 lg:hidden" viewBox="0 0 12 32" fill="none">
        <motion.line
          x1="6"
          y1="2"
          x2="6"
          y2="24"
          stroke="#D97B2B"
          strokeOpacity="0.6"
          strokeWidth="1.5"
          strokeDasharray="5 5"
          style={{ pathLength }}
        />
        <path d="M2 22 L6 30 L10 22" stroke="#D97B2B" strokeOpacity="0.9" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/** S5 证据溯源链演示 */
export default function EvidenceChain() {
  const chainRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [pdfOpen, setPdfOpen] = useState(false);
  const [lit, setLit] = useState<boolean>(() => !!reduce);

  const { scrollYProgress } = useScroll({
    target: chainRef,
    offset: ['start 0.8', 'end 0.55'],
  });
  const full = useMotionValue(1);
  const progress = reduce ? full : scrollYProgress;

  useMotionValueEvent(scrollYProgress, 'change', (v) => {
    if (v >= 0.95) setLit(true);
  });
  useEffect(() => {
    if (!pdfOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPdfOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pdfOpen]);

  return (
    <section className="noise-overlay bg-forest-950 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          dark
          eyebrow="Evidence Chain"
          title="每一句对客户说的话，都能回溯到证据"
        />

        <div
          ref={chainRef}
          className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_56px_1fr_56px_1fr_56px_1fr] lg:items-stretch lg:gap-0"
        >
          {NODES.map((node, i) => (
            <div key={node.label} className="contents">
              <ChainNodeCard
                node={node}
                index={i}
                progress={progress}
                lit={lit || !!reduce}
                onOpenPdf={() => setPdfOpen(true)}
              />
              {i < NODES.length - 1 && <ChainLink index={i} progress={progress} />}
            </div>
          ))}
        </div>

        <motion.p
          className="mt-10 text-center text-[13px] text-sage-300/80"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6, delay: 0.2 }}
        >
          从话术回到源头：表达 → 知识 → 证据 → 原始资料，全链路可审计。
        </motion.p>
      </div>

      {/* 证据文档模拟预览 */}
      <AnimatePresence>
        {pdfOpen && (
          <motion.div
            className="fixed inset-0 z-[95] flex items-center justify-center p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div
              className="absolute inset-0 bg-forest-950/70 backdrop-blur-sm"
              onClick={() => setPdfOpen(false)}
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="证据文档预览"
              className="relative z-10 w-full max-w-[440px] overflow-hidden rounded-2xl bg-white shadow-float"
              initial={{ scale: 0.95, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 12 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              {/* 头部 */}
              <div className="flex items-center gap-2.5 bg-forest-900 px-5 py-3.5">
                <FileText size={16} className="shrink-0 text-amber-400" />
                <p className="truncate text-[13px] font-medium text-ivory-50">
                  产线审计报告 2025Q3.pdf
                </p>
                <span className="ml-auto shrink-0 font-mono text-[10px] text-sage-300">
                  p.12 / 36
                </span>
                <button
                  type="button"
                  onClick={() => setPdfOpen(false)}
                  aria-label="关闭"
                  className="shrink-0 rounded-full p-1 text-sage-300 transition-colors hover:bg-ivory-50/10 hover:text-ivory-50"
                >
                  <X size={16} />
                </button>
              </div>
              {/* PDF 页占位 */}
              <div className="space-y-3 p-6">
                <div className="h-3 w-2/5 rounded bg-ivory-200" />
                <div className="h-2 w-full rounded bg-ivory-200/80" />
                <div className="h-2 w-11/12 rounded bg-ivory-200/80" />
                <div className="h-2 w-full rounded bg-ivory-200/80" />
                {/* 被抽取的证据高亮 */}
                <div className="relative rounded-lg border border-amber-500/50 bg-amber-500/10 p-4">
                  <p className="text-[14px] font-bold leading-relaxed text-ink-900">
                    月产能 80 万件 · 标准交期 15 天
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-600">
                    精冲产线 ×6 · 三班制 · 产能利用率 92%（2025Q3 审计均值）
                  </p>
                  <span className="absolute -top-2.5 left-3 rounded-full bg-amber-500 px-2 py-0.5 font-mono text-[9px] font-medium tracking-wider text-ivory-50">
                    EXTRACTED · 可信度 0.97
                  </span>
                </div>
                <div className="h-2 w-full rounded bg-ivory-200/80" />
                <div className="h-2 w-3/5 rounded bg-ivory-200/80" />
              </div>
              <div className="border-t border-forest-900/10 px-6 py-3">
                <p className="font-mono text-[10px] tracking-wider text-ink-400">
                  来源批次 #A-1042 · 上传于 2025-11-03 · 已建档
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
