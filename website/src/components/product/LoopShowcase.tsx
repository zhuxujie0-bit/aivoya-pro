import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { ArrowRight, Check, Link2 } from 'lucide-react';
import { cn } from '@/lib/utils';

gsap.registerPlugin(ScrollTrigger, useGSAP);

type Module = {
  letter: string;
  name: string;
  bullets: string[];
  metric: string;
};

const MODULES: Module[] = [
  {
    letter: 'A',
    name: '产品资料接入',
    bullets: [
      '图片 / 视频 / PDF / Office / 网页 / ZIP',
      '产品手册、技术文档、认证资料、案例资料',
      '构建统一产品资料库',
    ],
    metric: '支持 6 类资料格式',
  },
  {
    letter: 'B',
    name: '产品理解与知识引擎',
    bullets: [
      'OCR / 语义抽取 / 结构化推理',
      '事实证据、能力优势、客户收益',
      '应用场景、适用角色、限制条件、可信度',
      '证据溯源链',
    ],
    metric: '每条知识可溯源',
  },
  {
    letter: 'C',
    name: '动态价值图谱',
    bullets: [
      '技术参数 → 采购价值',
      '工艺能力 → 供应链价值',
      '功能特点 → 渠道与终端价值',
      '面向工程师 / 采购负责人 / 企业高管 / 经销商差异化表达',
    ],
    metric: '4 类角色 × 3 层价值',
  },
  {
    letter: 'D',
    name: '全球客户发现与意图匹配',
    bullets: [
      'Google Search / Google Maps / LinkedIn / Apollo',
      '按国家、行业、角色、采购场景搜索',
      '输出可解释客户机会（匹配理由 / 渠道角色 / 切入点）',
    ],
    metric: '12,847 累计发现',
  },
  {
    letter: 'E',
    name: '线索可信验证引擎',
    bullets: [
      '电话有效性核验',
      '邮箱可达性与风险评级',
      '反向海关数据 / 中国供应商关系 / 进口记录',
      '输出线索可信度 / 采购成熟度 / 触达优先级',
    ],
    metric: '3,296 已验证线索',
  },
  {
    letter: 'F',
    name: '渠道原生内容生成',
    bullets: [
      'Email / LinkedIn / WhatsApp / Landing Page',
      '文案 / 图片 / 视频 / 数字人 / 海报',
      '一客一策 · 一渠道一表达',
    ],
    metric: '5 类内容形态',
  },
  {
    letter: 'G',
    name: '多智能体增长工作流',
    bullets: [
      '8 个 Agent 围绕同一企业知识底座协同',
      '产品分析 / 市场研究 / 客户搜索 / 价值匹配',
      '内容创作 / 合规检查 / 触达执行 / 效果优化',
    ],
    metric: '8 Agent × 7×24',
  },
  {
    letter: 'H',
    name: '多渠道触达与执行',
    bullets: [
      '邮件发送 / LinkedIn 私信 / WhatsApp 触达',
      '发送频率控制 / 审核机制 / A/B 测试',
      '支持自动化任务编排',
    ],
    metric: '本月触达 1,842',
  },
  {
    letter: 'I',
    name: '统一回复与销售协同',
    bullets: [
      '统一收件箱 / 会话汇总',
      'AI 翻译 / 总结 / 回复建议',
      '线索转人工 / 协作跟进 / 审核回滚',
    ],
    metric: '回复率 18.6%',
  },
  {
    letter: 'J',
    name: '数据回流与自进化',
    bullets: [
      '打开 / 点击 / 回复 / 询盘 / 成交',
      '归因到客户 / 渠道 / 内容 / 素材 / 价值点',
      '自动优化匹配规则、话术、素材组合、触达节奏',
    ],
    metric: '闭环自进化',
  },
];

const RING_R = 26;

/** 字母徽章：激活时琥珀圆环 stroke-dashoffset 绘出 */
function LetterBadge({ letter, active, size = 56 }: { letter: string; active: boolean; size?: number }) {
  const c = 2 * Math.PI * RING_R;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 56 56" className="h-full w-full -rotate-90">
        <circle cx="28" cy="28" r={RING_R} fill="none" stroke="rgba(250,248,242,0.12)" strokeWidth="2" />
        <circle
          cx="28"
          cy="28"
          r={RING_R}
          fill="none"
          stroke="#D97B2B"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={active ? 0 : c}
          style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-xl font-bold text-amber-400">
        {letter}
      </span>
    </div>
  );
}

type CardProps = {
  mod: Module;
  active: boolean;
  withAnchor?: boolean;
  copied: string | null;
  onCopy: (letter: string) => void;
};

/** 桌面横向轨道卡（480px，深底浅文，hover 展开完整要点） */
function LoopCard({ mod, active, withAnchor = true, copied, onCopy }: CardProps) {
  const [head, ...rest] = mod.bullets;
  const first = [head, rest[0]].filter(Boolean) as string[];
  const extra = rest.slice(1);
  return (
    <div
      id={withAnchor ? `loop-${mod.letter.toLowerCase()}` : undefined}
      className={cn(
        'group relative flex w-[480px] shrink-0 flex-col rounded-2xl border p-8 transition-all duration-300',
        active
          ? '-translate-y-1 border-amber-500/60 bg-forest-800/80 shadow-[0_0_48px_rgba(217,123,43,0.14)]'
          : 'border-ivory-50/10 bg-forest-800/60 hover:border-amber-500/40',
      )}
    >
      {/* 右上角锚点复制 */}
      <button
        type="button"
        onClick={() => onCopy(mod.letter)}
        aria-label={`复制模块 ${mod.letter} 锚点链接`}
        className="absolute right-5 top-5 flex items-center gap-1.5 rounded-full border border-ivory-50/10 px-2.5 py-1 font-mono text-[11px] text-sage-300 opacity-60 transition-all hover:border-amber-500/40 hover:text-amber-400 group-hover:opacity-100"
      >
        {copied === mod.letter ? <Check size={12} /> : <Link2 size={12} />}
        {copied === mod.letter ? '已复制' : `#${mod.letter}`}
      </button>

      <LetterBadge letter={mod.letter} active={active} />
      <h3 className="mt-6 text-[22px] font-bold leading-snug text-ivory-50">
        <span className="mr-2 font-display text-amber-400">{mod.letter}</span>
        {mod.name}
      </h3>

      <ul className="mt-5 space-y-2.5">
        {first.map((b) => (
          <li key={b} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-sage-300">
            <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-amber-500/70" aria-hidden />
            {b}
          </li>
        ))}
      </ul>
      {/* hover 展开完整要点（max-height 过渡 0.4s） */}
      <div className="max-h-0 overflow-hidden transition-[max-height] [transition-duration:400ms] ease-out group-hover:max-h-[220px]">
        <ul className="space-y-2.5 pt-2.5">
          {extra.map((b) => (
            <li key={b} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-sage-300">
              <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-amber-500/70" aria-hidden />
              {b}
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-auto pt-6">
        <span className="inline-flex items-center gap-2 rounded-full bg-amber-500/10 px-3 py-1 font-mono text-[12px] font-medium text-amber-400">
          {mod.metric}
        </span>
      </p>
    </div>
  );
}

/** 移动端纵向时间线卡 */
function LoopCardMobile({ mod, copied, onCopy }: { mod: Module; copied: string | null; onCopy: (l: string) => void }) {
  return (
    <div data-loop-card-m className="relative pl-8">
      {/* 时间线节点 */}
      <span
        className="absolute -left-[5px] top-7 h-2.5 w-2.5 rounded-full border-2 border-amber-500 bg-forest-900"
        aria-hidden
      />
      <div className="group relative rounded-2xl border border-ivory-50/10 bg-forest-800/60 p-5">
        <button
          type="button"
          onClick={() => onCopy(mod.letter)}
          aria-label={`复制模块 ${mod.letter} 锚点链接`}
          className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full border border-ivory-50/10 px-2.5 py-1 font-mono text-[11px] text-sage-300"
        >
          {copied === mod.letter ? <Check size={12} /> : <Link2 size={12} />}
          {copied === mod.letter ? '已复制' : `#${mod.letter}`}
        </button>
        <div className="flex items-center gap-4">
          <LetterBadge letter={mod.letter} active size={44} />
          <h3 className="text-[16px] font-bold leading-snug text-ivory-50">{mod.name}</h3>
        </div>
        <ul className="mt-4 space-y-2">
          {mod.bullets.map((b) => (
            <li key={b} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-sage-300">
              <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-amber-500/70" aria-hidden />
              {b}
            </li>
          ))}
        </ul>
        <p className="mt-4">
          <span className="inline-flex items-center rounded-full bg-amber-500/10 px-3 py-1 font-mono text-[11px] font-medium text-amber-400">
            {mod.metric}
          </span>
        </p>
      </div>
    </div>
  );
}

/**
 * S2 增长闭环详解 — A→J 十模块 pinned 横向滚动（GSAP 专用组件，不与 Framer Motion 混用）。
 * 移动端 / prefers-reduced-motion 降级为纵向时间线。
 */
export default function LoopShowcase() {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  // 桌面 + 非减弱动效 才启用 pinned 横向滚动
  const [pinned, setPinned] = useState(
    () => window.matchMedia('(min-width: 768px) and (prefers-reduced-motion: no-preference)').matches,
  );
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px) and (prefers-reduced-motion: no-preference)');
    const update = () => setPinned(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const copyAnchor = (letter: string) => {
    const url = `${window.location.origin}${window.location.pathname}#loop-${letter.toLowerCase()}`;
    try {
      void navigator.clipboard?.writeText(url);
    } catch {
      /* 剪贴板不可用时静默 */
    }
    setCopied(letter);
    window.setTimeout(() => setCopied((c) => (c === letter ? null : c)), 1600);
  };

  // pinned 横向滚动 + 进度条 + 中心卡激活
  useGSAP(
    () => {
      if (!pinned) return;
      const track = trackRef.current!;
      const tween = gsap.to(track, {
        x: () => -(track.scrollWidth - window.innerWidth),
        ease: 'none',
        scrollTrigger: {
          trigger: sectionRef.current,
          start: 'top top',
          end: '+=200%', // pin 总高度 300vh
          pin: true,
          scrub: 0.8,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            setActive(Math.min(MODULES.length - 1, Math.round(self.progress * (MODULES.length - 1))));
            if (progressRef.current) {
              progressRef.current.style.transform = `scaleX(${self.progress})`;
            }
          },
        },
      });
      return () => {
        tween.scrollTrigger?.kill();
        tween.kill();
      };
    },
    { scope: sectionRef, dependencies: [pinned] },
  );

  // 标题入场 + 移动端卡片 stagger 入场
  useGSAP(
    () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      gsap.from('[data-loop-heading]', {
        y: 40,
        opacity: 0,
        duration: 0.6,
        ease: 'power3.out',
        scrollTrigger: { trigger: sectionRef.current, start: 'top 78%' },
      });
      if (!pinned) {
        gsap.utils.toArray<HTMLElement>('[data-loop-card-m]').forEach((el) => {
          gsap.from(el, {
            y: 40,
            opacity: 0,
            duration: 0.55,
            ease: 'power3.out',
            scrollTrigger: { trigger: el, start: 'top 88%' },
          });
        });
      }
    },
    { scope: sectionRef, dependencies: [pinned] },
  );

  const loopDrawn = active >= MODULES.length - 1;

  return (
    <section
      id="workflow"
      ref={sectionRef}
      className="noise-overlay relative overflow-hidden bg-gradient-to-b from-forest-900 to-forest-950 py-20 md:py-24"
    >
      {/* 顶部 2px 琥珀进度条 */}
      <div className="absolute inset-x-0 top-0 h-[2px] bg-ivory-50/10" aria-hidden>
        <div
          ref={progressRef}
          className="h-full origin-left bg-amber-500"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>

      {/* 固定小标题行 */}
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8" data-loop-heading>
        <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]">
          <span className="h-2 w-2 bg-amber-400" aria-hidden />
          The Loop
        </p>
        <h2 className="mt-5 text-[30px] font-bold leading-[1.3] text-ivory-50 md:text-[44px] md:leading-[1.2]">
          A 到 J，每个模块都为下一步输送弹药
        </h2>
        <p className="mt-4 max-w-[560px] text-[15px] leading-[1.8] text-sage-300">
          滚动查看十个模块：前一步的输出，正是下一步的输入。
        </p>
      </div>

      {/* 桌面：pinned 横向轨道 */}
      {pinned && (
        <div className="mt-12 hidden md:block">
          <div
            ref={trackRef}
            className="flex w-max items-stretch pl-[max(1.5rem,calc((100vw-1200px)/2+2rem))] pr-[12vw]"
          >
            {MODULES.map((m, i) => (
              <div key={m.letter} className="flex items-center">
                <LoopCard mod={m} active={active === i} copied={copied} onCopy={copyAnchor} />
                {/* 卡间琥珀虚线箭头 */}
                {i < MODULES.length - 1 && (
                  <div className="mx-3 flex w-12 shrink-0 items-center" aria-hidden>
                    <span className="h-0 flex-1 border-t border-dashed border-amber-500/50" />
                    <ArrowRight size={14} className="text-amber-500/70" />
                  </div>
                )}
              </div>
            ))}
            {/* J → A 回环虚线弧线（末端绘出，寓意闭环） */}
            <div className="relative ml-4 flex w-[260px] shrink-0 items-center" aria-hidden>
              <svg viewBox="0 0 260 200" className="h-[200px] w-[260px] overflow-visible">
                <defs>
                  <marker id="loop-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0 0 L10 5 L0 10 z" fill="#D97B2B" />
                  </marker>
                </defs>
                <path
                  d="M235 150 C 235 30, 30 20, 15 80"
                  fill="none"
                  stroke="#D97B2B"
                  strokeWidth="1.5"
                  strokeDasharray="6 6"
                  pathLength={100}
                  strokeDashoffset={loopDrawn ? 0 : 100}
                  markerEnd="url(#loop-arrow)"
                  opacity="0.8"
                  style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              </svg>
              <span className="absolute bottom-2 left-1/2 w-44 -translate-x-1/2 text-center text-[12px] text-amber-400/80">
                数据回流，回到 A · 闭环自进化
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 移动端 / 降级：纵向时间线 */}
      {!pinned && (
        <div className="mx-auto mt-12 max-w-[720px] px-6 lg:px-8">
          <div className="relative space-y-5 border-l border-amber-500/30 pl-2">
            {MODULES.map((m) => (
              <LoopCardMobile key={m.letter} mod={m} copied={copied} onCopy={copyAnchor} />
            ))}
            <p className="pl-8 pt-1 text-[12px] text-amber-400/80">J → A：数据回流，闭环自进化</p>
          </div>
        </div>
      )}
    </section>
  );
}
