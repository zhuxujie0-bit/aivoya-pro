import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { Check } from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import CountUp from '@/components/CountUp';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Industry = {
  name: string;
  image: string;
  featured?: boolean;
  scenes: string[];
  modules: string[];
};

const INDUSTRIES: Industry[] = [
  {
    name: '汽车零部件',
    image: '/industry-autoparts.jpg',
    featured: true,
    scenes: [
      '精密冲压件、安全系统组件、新能源连接件出海',
      'OEM / Tier1 与售后市场双轨获客',
    ],
    modules: ['D 客户发现', 'E 海关数据验证', 'F 技术型内容'],
  },
  {
    name: '装备制造',
    image: '/industry-machinery.jpg',
    scenes: [
      '大型设备长决策链，面向工程师与采购委员会的分层内容',
      '展会线索二次激活',
    ],
    modules: ['C 价值图谱', 'I 销售协同'],
  },
  {
    name: '电子元器件',
    image: '/industry-electronics.jpg',
    scenes: [
      'SKU 多、参数密，技术参数自动转采购价值',
      '渠道商与终端品牌双线触达',
    ],
    modules: ['B 知识引擎', 'C 价值图谱'],
  },
  {
    name: '新能源',
    image: '/industry-newenergy.jpg',
    scenes: [
      '电池模组、连接排、储能部件',
      '认证资料（UL / IEC）进知识库，合规内容先行',
    ],
    modules: ['A 资料接入', '合规检查 Agent'],
  },
];

/** 行业图片：滚动视差（图 y ±6%）+ hover 缓慢 scale 1.05 */
function ParallaxImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], ['-6%', '6%']);
  return (
    <div ref={ref} className={cn('relative overflow-hidden', className)}>
      <motion.div style={{ y }} className="absolute inset-x-0 -top-[12%] h-[124%]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="h-full w-full object-cover transition-transform [transition-duration:600ms] ease-out group-hover:scale-105"
        />
      </motion.div>
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-forest-950/30 via-transparent to-transparent"
        aria-hidden
      />
    </div>
  );
}

function ModuleChips({ modules }: { modules: string[] }) {
  return (
    <div className="mt-5">
      <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-400">适配模块</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {modules.map((m, i) => (
          <span
            key={m}
            style={{ transitionDelay: `${i * 50}ms` }}
            className="rounded-full border border-forest-900/15 px-3 py-1 text-[12px] font-medium text-ink-400 transition-colors duration-300 group-hover:border-amber-500/50 group-hover:bg-amber-500/10 group-hover:text-amber-600"
          >
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}

function SceneList({ scenes }: { scenes: string[] }) {
  return (
    <ul className="mt-4 space-y-2.5">
      {scenes.map((s) => (
        <li key={s} className="flex items-start gap-2.5 text-[14px] leading-[1.75] text-ink-600">
          <Check size={15} className="mt-1 shrink-0 text-amber-500" />
          {s}
        </li>
      ))}
    </ul>
  );
}

/** S2 行业方案 — 2×2 卡片网格（首张大卡跨 2 列） */
export default function IndustryGrid() {
  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="By Industry" title="从制造到出海，按行业定制" />
        <div className="grid gap-6 md:grid-cols-2">
          {INDUSTRIES.map((ind, i) => (
            <motion.article
              key={ind.name}
              className={cn(
                'group relative overflow-hidden rounded-2xl border border-forest-900/10 bg-white shadow-card transition-all duration-300 hover:-translate-y-1.5 hover:shadow-float',
                ind.featured && 'md:col-span-2',
              )}
              initial={{ opacity: 0, y: 40 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-25% 0px' }}
              transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }}
            >
              {/* hover 底部琥珀渐变条 */}
              <span
                className="absolute bottom-0 left-0 z-10 h-[2px] w-full origin-left scale-x-0 bg-gradient-to-r from-amber-500 to-gold-500 transition-transform duration-500 group-hover:scale-x-100"
                aria-hidden
              />
              {ind.featured ? (
                <div className="grid md:grid-cols-2">
                  <ParallaxImage src={ind.image} alt={ind.name} className="h-60 md:h-full md:min-h-[340px]" />
                  <div className="flex flex-col p-7 md:p-9">
                    <div className="flex items-center gap-3">
                      <h3 className="text-xl font-bold text-ink-900 md:text-2xl">{ind.name}</h3>
                      <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-600">
                        Featured
                      </span>
                    </div>
                    <SceneList scenes={ind.scenes} />
                    <ModuleChips modules={ind.modules} />
                    {/* 真实案例数据条 */}
                    <a
                      href="#case"
                      className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl bg-forest-900 px-5 py-4 pt-4 text-[13px] text-sage-300 transition-colors hover:bg-forest-800 md:mt-7"
                    >
                      <span className="font-bold text-ivory-50">精成汽配</span>
                      <span>
                        回复率{' '}
                        <CountUp
                          value={18.6}
                          decimals={1}
                          suffix="%"
                          className="font-display font-bold text-amber-400"
                        />
                      </span>
                      <span>
                        <CountUp
                          value={486}
                          prefix="$"
                          suffix="K"
                          className="font-display font-bold text-amber-400"
                        />
                        /月成交
                      </span>
                    </a>
                  </div>
                </div>
              ) : (
                <>
                  <ParallaxImage src={ind.image} alt={ind.name} className="h-52" />
                  <div className="p-6 md:p-7">
                    <h3 className="text-xl font-bold text-ink-900">{ind.name}</h3>
                    <SceneList scenes={ind.scenes} />
                    <ModuleChips modules={ind.modules} />
                  </div>
                </>
              )}
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}
