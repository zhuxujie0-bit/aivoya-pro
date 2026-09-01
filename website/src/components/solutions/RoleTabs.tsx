import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useInView } from 'framer-motion';
import SectionHeading from '@/components/SectionHeading';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const FACT = '精冲齿板 · 齿面精度 DIN 6 级 · 月产能 80 万件';

const ROLES = [
  {
    key: 'engineer',
    label: '工程师',
    keyword: '精度 · 公差 · 图纸',
    text: 'DIN 6 级齿面精度，直接替换现有供应商件无需改模——附图纸与公差链分析。',
  },
  {
    key: 'procurement',
    label: '采购负责人',
    keyword: '产能 · 成本 · 断供风险',
    text: '月产能 80 万件 + 双产线冗余，断供风险近乎为零；综合成本较欧系低 22%。',
  },
  {
    key: 'executive',
    label: '企业高管',
    keyword: '供应链入场券',
    text: '进入全球 Top10 安全带系统供应链的现成入场券，3 个月完成验厂到量产。',
  },
  {
    key: 'distributor',
    label: '经销商',
    keyword: '库存 · 周转 · 区域独家',
    text: '常备库存 + 48h 样品响应，售后市场高周转 SKU，区域独家可谈。',
  },
] as const;

/** 打字机：进入视口后 0.8s 打完原始产品事实 */
function useTypewriter(text: string, active: boolean, duration = 800) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const step = duration / text.length;
    const id = window.setInterval(() => {
      setN((v) => {
        if (v >= text.length) {
          window.clearInterval(id);
          return v;
        }
        return v + 1;
      });
    }, step);
    return () => window.clearInterval(id);
  }, [active, text, duration]);
  return text.slice(0, n);
}

/** S3 角色化价值 —「一套产品，四种语言」（深色交互 Tab） */
export default function RoleTabs() {
  const [active, setActive] = useState<(typeof ROLES)[number]>(ROLES[0]);
  const factRef = useRef<HTMLDivElement>(null);
  const factInView = useInView(factRef, { once: true, margin: '-20% 0px' });
  const typed = useTypewriter(FACT, factInView, 800);

  return (
    <section className="noise-overlay bg-forest-900 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading
          dark
          eyebrow="By Role"
          title="动态价值图谱：同一个参数，讲给四种人听"
        />

        <div className="grid gap-8 lg:grid-cols-[380px_1fr] lg:gap-12">
          {/* 左：原始产品事实（Mono 卡，打字机入场） */}
          <motion.div
            ref={factRef}
            className="h-fit rounded-2xl border border-ivory-50/10 bg-forest-950/80 p-6 md:p-7"
            initial={{ opacity: 0, y: 32 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-20% 0px' }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-sage-300/70">
              Product Fact · 原始产品事实
            </p>
            <p className="mt-4 min-h-[3.6em] font-mono text-[14px] leading-[1.8] text-amber-400">
              {typed}
              <span className="animate-caret-blink ml-0.5 text-amber-400/80">▍</span>
            </p>
            <p className="mt-5 border-t border-ivory-50/10 pt-4 text-[12px] leading-relaxed text-sage-300/70">
              同一条事实，经价值图谱重写为四种角色语言 ↓
            </p>
          </motion.div>

          {/* 右：角色 Tab + 对照面板 */}
          <div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {ROLES.map((role, i) => {
                const isActive = active.key === role.key;
                return (
                  <motion.button
                    key={role.key}
                    type="button"
                    onClick={() => setActive(role)}
                    className={cn(
                      'group relative rounded-xl border px-4 py-4 text-[15px] font-bold transition-colors duration-300',
                      isActive
                        ? 'border-amber-500/50 bg-forest-800/60 text-ivory-50'
                        : 'border-ivory-50/10 text-sage-300 hover:border-ivory-50/25 hover:text-ivory-50',
                    )}
                    initial={{ opacity: 0.3, y: 16 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true, margin: '-20% 0px' }}
                    transition={{ duration: 0.45, delay: 0.9 + i * 0.08, ease: EASE }}
                    whileTap={{ scale: 0.97 }}
                  >
                    {/* hover 关键词 tooltip */}
                    <span className="pointer-events-none absolute -top-9 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-ivory-50/10 bg-forest-950 px-2.5 py-1 font-mono text-[10px] font-normal text-amber-400 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                      {role.keyword}
                    </span>
                    {role.label}
                    {isActive && (
                      <motion.span
                        layoutId="role-tab-indicator"
                        className="absolute inset-x-4 bottom-0 h-[2px] bg-amber-500"
                        transition={{ duration: 0.35, ease: EASE }}
                        aria-hidden
                      />
                    )}
                  </motion.button>
                );
              })}
            </div>

            {/* 对照面板：交叉切换 y 16→0 + opacity（0.35s） */}
            <div className="relative mt-6 min-h-[220px] rounded-2xl border border-ivory-50/10 bg-forest-800/60 p-7 md:min-h-[190px] md:p-9">
              <AnimatePresence initial={false}>
                <motion.div
                  key={active.key}
                  className="absolute inset-0 p-7 md:p-9"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16 }}
                  transition={{ duration: 0.35, ease: EASE }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="text-xl font-bold text-ivory-50 md:text-2xl">
                      讲给{active.label}听
                    </h3>
                    <span className="rounded-full bg-amber-500/15 px-3 py-1 font-mono text-[11px] text-amber-400">
                      {active.keyword}
                    </span>
                  </div>
                  <p className="mt-4 max-w-[560px] text-[15px] leading-[1.8] text-sage-300 md:text-base">
                    {active.text}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
