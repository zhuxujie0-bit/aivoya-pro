import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Clock, Mail, MapPin } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const CONTACTS: { icon: LucideIcon; text: string }[] = [
  { icon: MapPin, text: '浙江 · 宁波' },
  { icon: Mail, text: 'hello@engintel.ai' },
  { icon: Clock, text: '工作日 9:00–18:00 CST，预约后 1 个工作日内响应' },
];

const INPUT_CLASS =
  'peer w-full rounded-xl border border-forest-900/15 bg-white/70 px-3.5 pb-2 pt-6 text-sm text-ink-900 outline-none transition-colors duration-200 placeholder-transparent focus:border-amber-500/60';

const LABEL_CLASS =
  'pointer-events-none absolute left-3.5 top-[17px] text-[13px] text-ink-400 transition-all duration-200 peer-focus:top-[7px] peer-focus:text-[11px] peer-focus:text-amber-600 peer-[:not(:placeholder-shown)]:top-[7px] peer-[:not(:placeholder-shown)]:text-[11px]';

function FloatingField({
  id,
  label,
  type = 'text',
  required = false,
  textarea = false,
}: {
  id: string;
  label: string;
  type?: string;
  required?: boolean;
  textarea?: boolean;
}) {
  return (
    <div className="relative">
      {textarea ? (
        <textarea
          id={id}
          rows={2}
          placeholder=" "
          className={`${INPUT_CLASS} resize-none`}
        />
      ) : (
        <input id={id} type={type} required={required} placeholder=" " className={INPUT_CLASS} />
      )}
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
    </div>
  );
}

function DemoForm() {
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    // 提交中 loading 圆环，0.8s 后进入成功态
    window.setTimeout(() => {
      setSubmitting(false);
      setSubmitted(true);
    }, 800);
  };

  if (submitted) {
    return (
      <motion.div
        className="flex min-h-[380px] flex-col items-center justify-center text-center"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15">
          <Check size={28} className="text-amber-500" />
        </span>
        <p className="mt-5 text-lg font-bold text-ink-900">已收到</p>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          增长顾问将在 1 个工作日内联系你
        </p>
      </motion.div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col">
      <h3 className="text-xl font-bold text-ink-900">预约演示</h3>
      <p className="mt-1 text-[13px] text-ink-400">留下信息，增长顾问 1 个工作日内联系你</p>
      <div className="mt-5 flex-1 space-y-4">
        <FloatingField id="about-company" label="公司名称" required />
        <FloatingField id="about-name" label="姓名" required />
        <FloatingField id="about-email" label="工作邮箱" type="email" required />
        <FloatingField id="about-product" label="主营产品" textarea />
      </div>
      <motion.button
        type="submit"
        disabled={submitting}
        whileTap={{ scale: 0.97 }}
        className="group mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-amber-500 px-7 py-3.5 text-sm font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400 disabled:cursor-wait disabled:opacity-80"
      >
        {submitting ? (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-ivory-50/40 border-t-ivory-50" />
            提交中
          </>
        ) : (
          <>
            预约演示
            <span className="inline-block transition-transform duration-300 group-hover:translate-x-1">
              →
            </span>
          </>
        )}
      </motion.button>
    </form>
  );
}

export default function ContactSection() {
  return (
    <section className="noise-overlay bg-forest-950 py-20 md:py-28">
      <div className="mx-auto grid max-w-[1200px] items-center gap-14 px-6 md:grid-cols-2 md:gap-16 lg:px-8">
        {/* 左栏 */}
        <motion.div
          initial={{ opacity: 0, x: -32 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, margin: '-22% 0px' }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]">
            <span className="h-2 w-2 shrink-0 bg-amber-400" aria-hidden />
            Contact
          </p>
          <h2 className="mt-5 text-[30px] font-bold leading-[1.3] tracking-[-0.01em] text-ivory-50 md:text-[44px] md:leading-[1.2]">
            聊聊你的全球化增长
          </h2>
          <ul className="mt-9 space-y-5">
            {CONTACTS.map((c) => (
              <li key={c.text} className="flex items-center gap-3.5 text-[15px] text-sage-300">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-ivory-50/10 bg-forest-800/60 text-amber-500">
                  <c.icon size={17} />
                </span>
                <span className={c.icon === Mail ? 'font-mono' : undefined}>{c.text}</span>
              </li>
            ))}
          </ul>
          <p className="mt-10 border-t border-ivory-50/10 pt-6 text-[13px] leading-relaxed text-sage-300/70">
            宁波引擎数智人工智能有限公司
            <span className="mx-2 text-sage-300/40">·</span>
            Ningbo Engintel AI Co., Ltd.
          </p>
        </motion.div>

        {/* 右栏：内嵌预约表单白卡 */}
        <motion.div
          className="rounded-3xl bg-ivory-50 p-7 shadow-float md:p-8"
          initial={{ opacity: 0, x: 32 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, margin: '-22% 0px' }}
          transition={{ duration: 0.7, delay: 0.1, ease: EASE }}
        >
          <DemoForm />
        </motion.div>
      </div>
    </section>
  );
}
