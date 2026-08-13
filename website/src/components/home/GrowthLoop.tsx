import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { ArrowRight, MoveDown } from 'lucide-react';

gsap.registerPlugin(ScrollTrigger, useGSAP);

const MODULES = [
  { letter: 'A', name: '产品资料接入', desc: 'PDF、样本、工艺文档一键接入' },
  { letter: 'B', name: '产品理解与知识引擎', desc: 'OCR / 语义抽取 / 结构化推理' },
  { letter: 'C', name: '动态价值图谱', desc: '产品能力映射到客户价值' },
  { letter: 'D', name: '全球客户发现与意图匹配', desc: '国家 × 行业 × 角色 × 采购场景' },
  { letter: 'E', name: '线索可信验证引擎', desc: '电话、邮箱、海关数据三重核验' },
  { letter: 'F', name: '渠道原生内容生成', desc: '一客一策、一渠道一表达' },
  { letter: 'G', name: '多智能体增长工作流', desc: '8 个 Agent 协同执行' },
  { letter: 'H', name: '多渠道触达与执行', desc: '邮件、LinkedIn、WhatsApp' },
  { letter: 'I', name: '统一回复与销售协同', desc: '所有回复汇入同一工作台' },
  { letter: 'J', name: '数据回流与自进化', desc: '全量归因，越用越聪明' },
];

/**
 * S4 增长闭环预览 — A→J pinned 横向滚动（GSAP 专用组件，不与 Framer Motion 混用）。
 * 移动端 / prefers-reduced-motion 降级为纵向堆叠。
 */
export default function GrowthLoop() {
  const sectionRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(min-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
        const track = trackRef.current!;
        const getDistance = () => track.scrollWidth - window.innerWidth;
        const tween = gsap.to(track, {
          x: () => -getDistance(),
          ease: 'none',
          scrollTrigger: {
            trigger: sectionRef.current,
            start: 'top top',
            end: '+=150%',
            pin: true,
            scrub: 0.8,
            invalidateOnRefresh: true,
            onUpdate: (self) => {
              const idx = Math.min(
                MODULES.length - 1,
                Math.round(self.progress * (MODULES.length - 1)),
              );
              setActive(idx);
              if (progressRef.current) {
                progressRef.current.style.transform = `scaleX(${self.progress})`;
              }
            },
          },
        });
        // 标题入场（pin 前完成）
        gsap.from('[data-loop-title]', {
          y: 40,
          opacity: 0,
          duration: 0.6,
          ease: 'power3.out',
          scrollTrigger: { trigger: sectionRef.current, start: 'top 78%' },
        });
        return () => {
          tween.scrollTrigger?.kill();
          tween.kill();
        };
      });
      return () => mm.revert();
    },
    { scope: sectionRef },
  );

  return (
    <section
      id="growth-loop"
      ref={sectionRef}
      className="noise-overlay relative overflow-hidden bg-forest-900 py-20 md:py-28"
    >
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8" data-loop-title>
        <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]">
          <span className="h-2 w-2 bg-amber-400" aria-hidden />
          Growth Loop
        </p>
        <h2 className="mt-5 text-[30px] font-bold leading-[1.3] text-ivory-50 md:text-[44px] md:leading-[1.2]">
          十个模块，一条闭环
        </h2>
        <p className="mt-4 max-w-[560px] text-[15px] leading-[1.8] text-sage-300">
          从资料接入到数据回流，A→J 十个模块首尾相扣，每一次触达都让系统更懂你的产品与客户。
        </p>
      </div>

      {/* 桌面：pinned 横向滚动带 */}
      <div className="mt-14 hidden md:block">
        <div ref={trackRef} className="flex w-max items-stretch gap-0 pl-[max(1.5rem,calc((100vw-1200px)/2+2rem))] pr-24">
          {MODULES.map((m, i) => (
            <div key={m.letter} className="flex items-center">
              <div
                className={`group relative w-[320px] shrink-0 rounded-2xl border p-6 transition-all duration-300 ${
                  active === i
                    ? 'border-amber-500/60 bg-forest-800/80 shadow-[0_0_40px_rgba(217,123,43,0.12)]'
                    : 'border-ivory-50/10 bg-forest-800/60 hover:border-amber-500/40'
                } hover:scale-[1.03]`}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-amber-500/70 font-display text-xl font-bold text-amber-400">
                  {m.letter}
                </div>
                <h3 className="mt-5 text-[17px] font-bold leading-snug text-ivory-50">{m.name}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-sage-300">{m.desc}</p>
                <p className="pointer-events-none absolute -bottom-9 left-0 whitespace-nowrap text-[12px] text-amber-400/90 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                  {m.letter} · {m.desc}
                </p>
              </div>
              {/* 琥珀虚线箭头 */}
              {i < MODULES.length && (
                <div className="mx-2 flex w-10 shrink-0 items-center" aria-hidden>
                  <span className="h-0 flex-1 border-t border-dashed border-amber-500/50" />
                  <ArrowRight size={14} className="text-amber-500/70" />
                </div>
              )}
              {/* J 之后的回环虚线 */}
              {i === MODULES.length - 1 && (
                <div className="relative mx-2 flex w-16 shrink-0 items-center" aria-hidden>
                  <svg viewBox="0 0 64 120" className="h-[120px] w-16 overflow-visible">
                    <path
                      d="M4 60 C 4 110, 60 110, 60 60 C 60 10, 20 10, 8 24"
                      fill="none"
                      stroke="#D97B2B"
                      strokeWidth="1.5"
                      strokeDasharray="5 5"
                      opacity="0.6"
                    />
                  </svg>
                  <span className="absolute -bottom-2 left-1/2 w-40 -translate-x-1/2 text-center text-[11px] text-amber-400/80">
                    数据回流，闭环自进化
                  </span>
                </div>
              )}
            </div>
          ))}
          {/* 末尾 CTA 卡 */}
          <Link
            to="/product"
            className="ml-6 flex w-[280px] shrink-0 flex-col items-start justify-center rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6 transition-colors hover:bg-amber-500/20"
          >
            <span className="text-[17px] font-bold text-ivory-50">查看完整产品架构</span>
            <span className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-amber-400">
              前往产品页 <ArrowRight size={15} />
            </span>
          </Link>
        </div>
        {/* 进度线 */}
        <div className="mx-auto mt-16 h-[2px] max-w-[1200px] overflow-hidden rounded-full bg-ivory-50/10 px-0">
          <div ref={progressRef} className="h-full origin-left bg-amber-500" style={{ transform: 'scaleX(0)' }} />
        </div>
      </div>

      {/* 移动端：纵向堆叠 */}
      <div className="mx-auto mt-12 max-w-[1200px] px-6 md:hidden">
        <div className="flex flex-col items-stretch gap-3">
          {MODULES.map((m, i) => (
            <div key={m.letter}>
              <div className="flex items-center gap-4 rounded-2xl border border-ivory-50/10 bg-forest-800/60 p-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-amber-500/70 font-display text-base font-bold text-amber-400">
                  {m.letter}
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-ivory-50">{m.name}</h3>
                  <p className="mt-0.5 text-[12px] text-sage-300">{m.desc}</p>
                </div>
              </div>
              {i < MODULES.length - 1 && (
                <div className="flex justify-center py-1 text-amber-500/60" aria-hidden>
                  <MoveDown size={14} />
                </div>
              )}
            </div>
          ))}
          <Link
            to="/product"
            className="mt-3 flex items-center justify-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-[15px] font-bold text-ivory-50"
          >
            查看完整产品架构 <ArrowRight size={15} className="text-amber-400" />
          </Link>
        </div>
      </div>
    </section>
  );
}
