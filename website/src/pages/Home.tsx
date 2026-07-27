import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Bot,
  Brain,
  CheckCircle2,
  Database,
  Eye,
  GitBranch,
  Globe2,
  Lock,
  Mail,
  RefreshCcw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import SectionHeading from '@/components/SectionHeading';
import CountUp from '@/components/CountUp';
import { useDemoModal } from '@/components/DemoModal';
import Loader from '@/components/home/Loader';
import Hero from '@/components/home/Hero';
import GrowthLoop from '@/components/home/GrowthLoop';
import AgentConstellation from '@/components/home/AgentConstellation';
import ProductTour from '@/components/home/ProductTour';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

/* ---------------- S2 痛点对比 ---------------- */
const PAINS = [
  '展会与 B2B 平台依赖，线索贵且泛',
  '产品资料散落在 PDF 与业务员的脑子里',
  '群发邮件无差别轰炸，回复率低于 2%',
];
const AIVOYA_WAY = [
  'AI 主动在全球公开数据中按「国家 × 行业 × 角色 × 采购场景」发现买家',
  '产品知识被结构化、可溯源、被 8 个 Agent 共同使用',
  '一客一策、一渠道一表达，综合回复率 18.6%',
];

function ProblemSection() {
  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="The Problem" title="好产品出海，不该卡在『没人看见』" />
        <div className="relative grid gap-10 md:grid-cols-2 md:gap-16">
          {/* 中间对比竖线 */}
          <motion.span
            className="absolute left-1/2 top-0 hidden h-full w-px origin-top bg-forest-900/10 md:block"
            aria-hidden
            initial={{ scaleY: 0 }}
            whileInView={{ scaleY: 1 }}
            viewport={{ once: true, margin: '-22% 0px' }}
            transition={{ duration: 0.8, ease: EASE }}
          />
          {/* 左列：传统出海获客 */}
          <div>
            <h3 className="mb-6 text-lg font-bold text-ink-600">传统出海获客</h3>
            <div className="space-y-4">
              {PAINS.map((p, i) => (
                <motion.div
                  key={p}
                  className="flex items-start gap-3 rounded-2xl border border-sage-500/30 bg-sage-100/40 p-5 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-card"
                  initial={{ opacity: 0, x: -40 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, margin: '-22% 0px' }}
                  transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }}
                >
                  <XCircle size={20} className="mt-0.5 shrink-0 text-sage-500" />
                  <p className="text-[15px] leading-relaxed text-ink-600">{p}</p>
                </motion.div>
              ))}
            </div>
          </div>
          {/* 右列：Aivoya 的方式 */}
          <div>
            <h3 className="mb-6 text-lg font-bold text-forest-900">Aivoya 的方式</h3>
            <div className="space-y-4">
              {AIVOYA_WAY.map((p, i) => (
                <motion.div
                  key={p}
                  className="group relative overflow-hidden rounded-2xl border border-forest-900/10 bg-white p-5 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-float"
                  initial={{ opacity: 0, x: 40 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, margin: '-22% 0px' }}
                  transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }}
                >
                  <span className="absolute left-0 top-0 h-[2px] w-full origin-left scale-x-0 bg-gradient-to-r from-amber-500 to-gold-500 transition-transform duration-500 group-hover:scale-x-100" aria-hidden />
                  <div className="flex items-start gap-3">
                    <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-amber-500" />
                    <p className="text-[15px] leading-relaxed text-ink-900">{p}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- S3 四大支柱 ---------------- */
const PILLARS = [
  { icon: Brain, name: '产品理解', desc: 'OCR / 语义抽取 / 结构化推理，把产品资料变成有证据链的知识底座。' },
  { icon: ShieldCheck, name: '可信验证', desc: '电话、邮箱、海关数据三重核验，每条线索都有可信度评级。' },
  { icon: Bot, name: '多智能体', desc: '8 个 Agent 围绕同一企业知识底座协同作业，7×24 不间断。' },
  { icon: RefreshCcw, name: '数据回流', desc: '打开、点击、回复、询盘、成交全量归因，系统自己越用越聪明。' },
];

function PillarsSection() {
  return (
    <section className="bg-grid-light bg-ivory-100 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Four Pillars" title="四大支柱，撑起整个增长闭环" />
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((p, i) => (
            <motion.div
              key={p.name}
              className="group relative overflow-hidden rounded-2xl border border-forest-900/10 bg-white/70 p-6 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-float"
              initial={{ opacity: 0, y: 48 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-20% 0px' }}
              transition={{ duration: 0.6, delay: i * 0.1, ease: EASE }}
            >
              <span className="absolute left-0 top-0 h-[2px] w-full origin-left scale-x-0 bg-gradient-to-r from-amber-500 to-gold-500 transition-transform duration-500 group-hover:scale-x-100" aria-hidden />
              <motion.span
                className="pointer-events-none absolute -right-2 -top-5 select-none font-display text-[72px] font-bold leading-none text-forest-900/[0.08]"
                aria-hidden
                initial={{ scale: 1.3, opacity: 0 }}
                whileInView={{ scale: 1, opacity: 1 }}
                viewport={{ once: true, margin: '-20% 0px' }}
                transition={{ duration: 0.7, delay: i * 0.1, ease: EASE }}
              >
                0{i + 1}
              </motion.span>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-forest-900 text-amber-400 transition-transform duration-500 group-hover:rotate-[360deg]">
                <p.icon size={22} />
              </div>
              <h3 className="mt-5 text-xl font-bold text-ink-900">{p.name}</h3>
              <p className="mt-2.5 text-[14px] leading-[1.75] text-ink-600">{p.desc}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- S7 数据成果 ---------------- */
const KPIS = [
  { value: 12847, label: '累计发现客户', delta: '+21.4%' },
  { value: 3296, label: '已验证线索' },
  { value: 1842, label: '本月触达' },
  { value: 18.6, label: '综合回复率', decimals: 1, suffix: '%', delta: '+2.1pt' },
  { value: 67, label: '活跃询盘' },
  { value: 486, label: '本月成交', prefix: '$', suffix: 'K', delta: '6 笔订单 · +34.0%' },
];

const FUNNEL = [
  { stage: '发现', value: 12847, color: '#123A2E' },
  { stage: '验证', value: 3296, color: '#2A5B48', rate: '25.7%' },
  { stage: '触达', value: 1842, color: '#4E7A63', rate: '55.9%' },
  { stage: '打开', value: 1000, color: '#8FAF9C', rate: '54.3%' },
  { stage: '回复', value: 342, color: '#C98A2D', rate: '34.2%' },
  { stage: '询盘', value: 67, color: '#D97B2B', rate: '19.6%' },
];
const LOG_MAX = Math.log(FUNNEL[0].value);
const LOG_MIN = Math.log(FUNNEL[FUNNEL.length - 1].value);

function ProofSection() {
  return (
    <section className="noise-overlay bg-forest-950 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading dark eyebrow="Proof in Numbers" title="增长，用数字说话" />

        {/* KPI 网格 */}
        <div className="grid gap-px overflow-hidden rounded-2xl border border-ivory-50/10 bg-ivory-50/10 sm:grid-cols-2 lg:grid-cols-3">
          {KPIS.map((k, i) => (
            <motion.div
              key={k.label}
              className="bg-forest-950 p-7"
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-15% 0px' }}
              transition={{ duration: 0.6, delay: i * 0.08, ease: EASE }}
            >
              <p className="font-display text-[40px] font-bold leading-none text-amber-400 md:text-[56px]">
                <CountUp
                  value={k.value}
                  decimals={k.decimals ?? 0}
                  prefix={k.prefix ?? ''}
                  suffix={k.suffix ?? ''}
                  delay={i * 0.08}
                />
              </p>
              <p className="mt-3 flex items-center gap-2 text-[14px] text-sage-300">
                {k.label}
                {k.delta && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                    {k.delta}
                  </span>
                )}
              </p>
            </motion.div>
          ))}
        </div>

        {/* 增长漏斗 */}
        <div className="mt-14 space-y-3">
          {FUNNEL.map((f, i) => {
            const w = 22 + ((Math.log(f.value) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 78;
            return (
              <div key={f.stage} className="group flex items-center gap-4">
                <span className="w-10 shrink-0 text-right text-[13px] font-medium text-sage-300">
                  {f.stage}
                </span>
                <div className="relative h-11 flex-1">
                  <motion.div
                    className="flex h-full items-center justify-between rounded-lg px-4 transition-all duration-300 group-hover:brightness-125"
                    style={{ width: `${w}%`, backgroundColor: f.color, transformOrigin: 'left' }}
                    initial={{ scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true, margin: '-15% 0px' }}
                    transition={{ duration: 0.9, delay: i * 0.15, ease: EASE }}
                  >
                    <span className="font-display text-[14px] font-bold text-ivory-50">
                      {f.value.toLocaleString('en-US')}
                    </span>
                  </motion.div>
                  {f.rate && (
                    <motion.span
                      className="absolute top-1/2 -translate-y-1/2 font-mono text-[12px] text-amber-400/90"
                      style={{ left: `calc(${w}% + 12px)` }}
                      initial={{ opacity: 0 }}
                      whileInView={{ opacity: 1 }}
                      viewport={{ once: true, margin: '-15% 0px' }}
                      transition={{ duration: 0.5, delay: 0.5 + i * 0.15 }}
                    >
                      ↓ {f.rate}
                    </motion.span>
                  )}
                  {/* hover tooltip */}
                  <span className="pointer-events-none absolute -top-7 left-16 whitespace-nowrap rounded-md bg-forest-800 px-2 py-1 font-mono text-[11px] text-ivory-50 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                    {f.stage} {f.value.toLocaleString('en-US')}
                    {f.rate ? ` · 转化率 ${f.rate}` : ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-8 text-[12px] text-sage-300/60">以上为演示环境数据。</p>
      </div>
    </section>
  );
}

/* ---------------- S8 客户案例 ---------------- */
function CaseSection() {
  return (
    <section className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <SectionHeading eyebrow="Customer Story" title="他们把二十年工艺，交给了 AI" />
        <div className="grid items-center gap-12 lg:grid-cols-2">
          {/* 左：案例卡 */}
          <motion.div
            className="relative overflow-hidden rounded-2xl border border-forest-900/10 bg-white p-8 shadow-card"
            initial={{ opacity: 0, x: -40 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true, margin: '-20% 0px' }}
            transition={{ duration: 0.7, ease: EASE }}
          >
            <span className="absolute left-0 top-0 h-[3px] w-full bg-gradient-to-r from-amber-500 to-gold-500" aria-hidden />
            <motion.span
              className="pointer-events-none absolute -top-6 right-4 select-none font-display text-[140px] font-bold leading-none text-amber-500/[0.15]"
              aria-hidden
              initial={{ scale: 1.4, opacity: 0 }}
              whileInView={{ scale: 1, opacity: 1 }}
              viewport={{ once: true, margin: '-20% 0px' }}
              transition={{ duration: 0.8, ease: EASE }}
            >
              “
            </motion.span>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-xl font-bold text-ink-900">宁波精成汽车部件</h3>
              <span className="rounded-full bg-sage-100 px-3 py-1 text-[12px] font-medium text-forest-800">
                汽车零部件 · 精密冲压
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {['精冲齿板', '安全带锁扣组件', '新能源电池连接排'].map((chip) => (
                <span key={chip} className="rounded-full border border-forest-900/15 px-3 py-1 text-[12px] text-ink-600">
                  {chip}
                </span>
              ))}
            </div>
            <blockquote className="mt-6 text-[17px] leading-[1.8] text-ink-900">
              我们把二十年的工艺文档交给 Aivoya，三个月后，德国和墨西哥的买家开始主动回复我们。
            </blockquote>
            <div className="mt-6 flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-[16px] font-bold text-ivory-50">
                睿
              </span>
              <div>
                <p className="text-[14px] font-bold text-ink-900">张睿</p>
                <p className="text-[12px] text-ink-400">国际业务总监</p>
              </div>
            </div>
          </motion.div>

          {/* 右：结果数字 */}
          <div className="space-y-8">
            {[
              { value: 7, label: '国目标市场' },
              { value: 18.6, label: '综合回复率', decimals: 1, suffix: '%' },
              { value: 486, label: '本月成交', prefix: '$', suffix: 'K' },
            ].map((r, i) => (
              <motion.div
                key={r.label}
                className="flex items-baseline gap-4 border-b border-forest-900/10 pb-6"
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-20% 0px' }}
                transition={{ duration: 0.6, delay: i * 0.12, ease: EASE }}
              >
                <p className="font-display text-[44px] font-bold leading-none text-forest-900 md:text-[56px]">
                  <CountUp value={r.value} decimals={r.decimals ?? 0} prefix={r.prefix ?? ''} suffix={r.suffix ?? ''} />
                </p>
                <p className="text-[15px] text-ink-600">{r.label}</p>
              </motion.div>
            ))}
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-20% 0px' }}
              transition={{ duration: 0.6, delay: 0.4, ease: EASE }}
            >
              <Link
                to="/solutions#case"
                className="group inline-flex items-center gap-2 text-[15px] font-bold text-amber-600 transition-colors hover:text-amber-500"
              >
                阅读完整解决方案
                <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
              </Link>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- S9 企业级底座条 ---------------- */
const ENTERPRISE = [
  { icon: Mail, label: '邮件化 API 适配' },
  { icon: Lock, label: '权限隔离' },
  { icon: GitBranch, label: '证据溯源' },
  { icon: Eye, label: '全链路可观测' },
  { icon: RefreshCcw, label: '异常回退' },
  { icon: Globe2, label: '海外数据合规' },
  { icon: Database, label: '知识安全' },
  { icon: Server, label: '私有化部署' },
];

function EnterpriseStrip() {
  return (
    <section className="border-y border-forest-900/10 bg-ivory-100 py-12">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <motion.div
          className="flex flex-col items-start gap-6"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-15% 0px' }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-sage-500">
            <span className="h-2 w-2 bg-amber-500" aria-hidden />
            Enterprise Ready
          </p>
          <motion.ul
            className="flex w-full flex-wrap items-center gap-x-0 gap-y-4"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: '-15% 0px' }}
            variants={{ show: { transition: { staggerChildren: 0.05 } } }}
          >
            {ENTERPRISE.map((e, i) => (
              <motion.li
                key={e.label}
                className="group flex items-center"
                variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } } }}
              >
                <span className="flex items-center gap-2 px-4 first:pl-0">
                  <e.icon size={16} className="text-sage-500 transition-colors duration-300 group-hover:text-amber-500" />
                  <span className="whitespace-nowrap text-[13px] font-medium text-ink-600">{e.label}</span>
                </span>
                {i < ENTERPRISE.length - 1 && <span className="h-4 w-px bg-forest-900/10" aria-hidden />}
              </motion.li>
            ))}
          </motion.ul>
          <Link
            to="/architecture"
            className="group inline-flex items-center gap-2 text-[14px] font-bold text-forest-900 transition-colors hover:text-amber-600"
          >
            了解架构与合规
            <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
          </Link>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------------- S10 终章 CTA ---------------- */
function FinalCTA() {
  const { open } = useDemoModal();
  return (
    <section className="noise-overlay relative overflow-hidden bg-forest-900 py-24 md:py-32">
      <img
        src="/logo-aivoya-light.svg"
        alt=""
        aria-hidden
        className="animate-spin-slower pointer-events-none absolute left-1/2 top-1/2 h-[480px] w-[480px] -translate-x-1/2 -translate-y-1/2 opacity-[0.08]"
      />
      <div className="relative mx-auto max-w-[760px] px-6 text-center">
        <motion.h2
          className="text-[30px] font-bold leading-[1.3] text-ivory-50 md:text-[44px] md:leading-[1.2]"
          initial={{ opacity: 0, y: 40 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          让中国制造，被全球客户看见
        </motion.h2>
        <motion.p
          className="mt-5 text-base leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.6, delay: 0.15, ease: EASE }}
        >
          30 分钟演示，看看你的产品在 7 国市场如何被找到
        </motion.p>
        <motion.div
          className="mt-10 flex flex-col items-center gap-5"
          initial={{ opacity: 0, scale: 0.9 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: '-20% 0px' }}
          transition={{ duration: 0.55, delay: 0.25, ease: [0.34, 1.56, 0.64, 1] }}
        >
          <motion.button
            type="button"
            onClick={open}
            whileTap={{ scale: 0.97 }}
            className="animate-pulse-glow rounded-full bg-amber-500 px-10 py-4 text-base font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
          >
            预约演示 →
          </motion.button>
          <Link to="/product" className="text-[14px] font-medium text-sage-300 transition-colors hover:text-ivory-50">
            或先逛逛产品
          </Link>
        </motion.div>
      </div>
    </section>
  );
}

/* ---------------- 页面组装 ---------------- */
export default function Home() {
  const [showLoader] = useState(
    () => typeof window !== 'undefined' && !window.sessionStorage.getItem('aivoya-loader-seen'),
  );
  const [loaderDone, setLoaderDone] = useState(!showLoader);

  const handleLoaderComplete = useCallback(() => {
    window.sessionStorage.setItem('aivoya-loader-seen', '1');
    setLoaderDone(true);
  }, []);

  return (
    <>
      {showLoader && !loaderDone && <Loader onComplete={handleLoaderComplete} />}
      <Hero ready={loaderDone} />
      <ProblemSection />
      <PillarsSection />
      <GrowthLoop />
      <AgentConstellation />
      <ProductTour />
      <ProofSection />
      <CaseSection />
      <EnterpriseStrip />
      <FinalCTA />
    </>
  );
}
