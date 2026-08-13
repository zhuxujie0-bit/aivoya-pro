import { memo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CheckCircle2, Inbox, Linkedin, Mail, MessageCircle, Sparkles, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type Conversation = {
  id: string;
  name: string;
  role: string;
  avatarBg: string;
  channel: LucideIcon;
  channelName: string;
  time: string;
  summary: string;
  detail: string;
  suggestion: string;
};

const CONVERSATIONS: Conversation[] = [
  {
    id: 'klaus',
    name: 'Klaus Weber',
    role: '德国汽配进口商',
    avatarBg: 'bg-forest-800',
    channel: Mail,
    channelName: 'Email',
    time: '10:42',
    summary: '对精冲齿板询价，询问 DIN 认证与 MOQ，意向明确。',
    detail:
      'Klaus 引用其 Q3 进口记录询问精冲齿板报价，重点关注 DIN 8 级精度认证、MOQ 与交期；该客户 7 天内 3 次打开、2 次点击，采购成熟度高，建议 24 小时内给出正式报价。',
    suggestion:
      'Dear Klaus, thanks for your interest in our fine-blanked gear plates. Attached: DIN 8-grade certificate + Tier-1 reference list. MOQ 5K pcs, lead time 21 days. Shall we schedule a 15-min call this week?',
  },
  {
    id: 'sofia',
    name: 'Sofía Ramírez',
    role: '墨西哥经销商',
    avatarBg: 'bg-amber-500',
    channel: MessageCircle,
    channelName: 'WhatsApp',
    time: '09:18',
    summary: '询问新能源电池连接排样品与西语资料，希望看视频。',
    detail:
      'Sofía 通过 WhatsApp 回复了开场白，询问电池连接排的样品政策与西语技术资料，并希望先看产线视频；渠道角色为区域经销商，切入点应以样品 + 本地仓交期为主。',
    suggestion:
      'Hola Sofía, gracias por tu interés. Te envío el video de 40s de nuestra línea de estampado fino y la ficha técnica en español. Muestras disponibles en 7 días con envío aéreo. ¿Te parece bien?',
  },
  {
    id: 'mike',
    name: 'Mike Johnson',
    role: '美国采购商',
    avatarBg: 'bg-sage-500',
    channel: Linkedin,
    channelName: 'LinkedIn',
    time: '08:55',
    summary: '对安全带锁扣组件交期有疑虑，需要安抚与证明。',
    detail:
      'Mike 在 LinkedIn 私信中担心旺季交期稳定性，语气偏谨慎；建议提供近 12 个月准时交付率（98.2%）与北美仓备货方案，并转人工由销售总监跟进。',
    suggestion:
      'Hi Mike, fair concern. Our on-time delivery rate over the past 12 months is 98.2%, and we keep safety-stock for buckle assemblies in a LA warehouse. Happy to walk you through the capacity plan on a quick call.',
  },
];

const POINTS = [
  { title: '统一收件箱 / 会话汇总', desc: 'Email、LinkedIn、WhatsApp 回复汇入同一工作台，会话自动汇总成时间线。' },
  { title: 'AI 翻译 / 总结 / 回复建议', desc: '每条会话自动翻译、提炼意图，并给出可直接发送的建议回复。' },
  { title: '线索转人工 / 协作跟进', desc: '高意向线索一键转人工，@同事协作跟进，上下文不丢失。' },
  { title: '审核回滚', desc: '每条外发内容可人工授权；发出后仍可在窗口期内回滚。' },
];

/** 「AI 建议回复」按钮：2.4s 呼吸微光（隔离为 memo 微组件） */
const SuggestButton = memo(function SuggestButton({
  onClick,
  active,
}: {
  onClick: () => void;
  active: boolean;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={{ scale: 0.97 }}
      animate={{
        boxShadow: [
          '0 0 0 0 rgba(217,123,43,0)',
          '0 0 0 6px rgba(217,123,43,0.18)',
          '0 0 0 0 rgba(217,123,43,0)',
        ],
      }}
      transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold transition-colors',
        active ? 'bg-amber-600 text-ivory-50' : 'bg-amber-500 text-ivory-50 hover:bg-amber-400',
      )}
    >
      <Sparkles size={13} />
      AI 建议回复
    </motion.button>
  );
});

/** S5 统一回复与销售协同 — 左侧纯 CSS 收件箱 mock + 右侧要点 */
export default function InboxCollab() {
  const [openId, setOpenId] = useState<string | null>(null);
  const openConv = CONVERSATIONS.find((c) => c.id === openId) ?? null;

  return (
    <section id="inbox" className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto grid max-w-[1200px] items-center gap-12 px-6 lg:grid-cols-2 lg:gap-16 lg:px-8">
        {/* 左：统一收件箱 mock */}
        <motion.div
          className="overflow-hidden rounded-2xl border border-forest-900/10 bg-white shadow-card"
          initial={{ opacity: 0, y: 40 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-18% 0px' }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          {/* 头部 */}
          <div className="flex items-center justify-between border-b border-forest-900/10 bg-ivory-100 px-5 py-3.5">
            <span className="flex items-center gap-2 text-[14px] font-bold text-ink-900">
              <Inbox size={16} className="text-forest-800" />
              统一收件箱 · <span className="font-display text-amber-600">23</span> 条待处理
            </span>
            <span className="rounded-full bg-sage-100 px-2.5 py-1 text-[11px] font-medium text-forest-800">
              AI 已汇总
            </span>
          </div>

          {/* 会话列表 */}
          <div className="divide-y divide-forest-900/5">
            {CONVERSATIONS.map((c, i) => (
              <motion.div
                key={c.id}
                className="group relative px-5 py-4 transition-colors hover:bg-ivory-100/60"
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-12% 0px' }}
                transition={{ duration: 0.55, delay: 0.15 * i, ease: EASE }}
              >
                <div className="flex items-start gap-3.5">
                  {/* 头像 */}
                  <span
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[14px] font-bold text-ivory-50',
                      c.avatarBg,
                    )}
                  >
                    {c.name.charAt(0)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[14px] font-bold text-ink-900">{c.name}</span>
                        <span className="hidden shrink-0 text-[11px] text-ink-400 sm:inline">{c.role}</span>
                      </p>
                      <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-ink-400">
                        <c.channel size={12} className="text-sage-500" />
                        {c.channelName} · {c.time}
                      </span>
                    </div>
                    {/* AI 摘要（hover 展开全文） */}
                    <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-sage-500">AI 摘要</p>
                    <div className="max-h-[22px] overflow-hidden transition-[max-height] [transition-duration:400ms] ease-out group-hover:max-h-[140px]">
                      <p className="mt-0.5 truncate text-[13px] leading-relaxed text-ink-600 group-hover:whitespace-normal">
                        {c.summary}
                        <span className="text-ink-400"> {c.detail}</span>
                      </p>
                    </div>
                    <div className="mt-2.5">
                      <SuggestButton
                        active={openId === c.id}
                        onClick={() => setOpenId((cur) => (cur === c.id ? null : c.id))}
                      />
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </motion.div>

        {/* 右：要点 */}
        <div>
          <motion.h3
            className="text-[24px] font-bold leading-[1.35] text-ink-900 md:text-[32px]"
            initial={{ opacity: 0, y: 32 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-18% 0px' }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            AI 先行，人来拍板
          </motion.h3>
          <div className="mt-8 space-y-6">
            {POINTS.map((p, i) => (
              <motion.div
                key={p.title}
                className="flex items-start gap-3.5"
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '-18% 0px' }}
                transition={{ duration: 0.55, delay: 0.1 * i, ease: EASE }}
              >
                <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-amber-500" />
                <div>
                  <p className="text-[15px] font-bold text-ink-900">{p.title}</p>
                  <p className="mt-1 text-[14px] leading-[1.75] text-ink-600">{p.desc}</p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </div>

      {/* AI 建议回复弹卡 */}
      <AnimatePresence>
        {openConv && (
          <motion.div
            className="fixed inset-0 z-[85] flex items-end justify-center p-4 sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <div className="absolute inset-0 bg-forest-950/40 backdrop-blur-sm" onClick={() => setOpenId(null)} />
            <motion.div
              role="dialog"
              aria-label={`给 ${openConv.name} 的 AI 建议回复`}
              className="relative z-10 w-full max-w-[520px] rounded-2xl border border-forest-900/10 bg-white p-6 shadow-float"
              initial={{ scale: 0.94, y: 16, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.94, y: 16, opacity: 0 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setOpenId(null)}
                className="absolute right-4 top-4 rounded-full p-1.5 text-ink-400 transition-colors hover:bg-forest-900/5 hover:text-ink-900"
              >
                <X size={16} />
              </button>
              <p className="flex items-center gap-2 text-[13px] font-bold text-ink-900">
                <Sparkles size={14} className="text-amber-500" />
                AI 建议回复 · 给 {openConv.name}
              </p>
              <p className="mt-1 font-mono text-[11px] text-ink-400">
                {openConv.channelName} · 基于会话上下文与产品知识底座生成
              </p>
              <div className="mt-4 rounded-xl bg-ivory-100 p-4 font-mono text-[13px] leading-relaxed text-ink-600">
                {openConv.suggestion}
              </div>
              <p className="mt-4 text-[12px] text-ink-400">发送前需人工授权 · 可在窗口期内回滚</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
