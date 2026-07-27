import { createContext, useCallback, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X } from 'lucide-react';

type DemoModalContextValue = { open: () => void; close: () => void };
const DemoModalContext = createContext<DemoModalContextValue>({ open: () => {}, close: () => {} });

export function useDemoModal() {
  return useContext(DemoModalContext);
}

const BENEFITS = [
  '看你的产品在 7 国市场的真实搜索可见度',
  '现场跑通一条从发现到触达的增长链路',
  '获得一份专属的行业买家画像样例',
];

export function DemoModalProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  return (
    <DemoModalContext.Provider value={{ open, close }}>
      {children}
      <DemoModal isOpen={isOpen} onClose={close} />
    </DemoModalContext.Provider>
  );
}

function DemoModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitted(true);
  };

  const handleClose = () => {
    onClose();
    window.setTimeout(() => setSubmitted(false), 400);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
        >
          <div
            className="absolute inset-0 bg-forest-950/60 backdrop-blur-sm"
            onClick={handleClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="预约演示"
            className="relative z-10 w-full max-w-[560px] overflow-hidden rounded-3xl bg-ivory-50 shadow-float"
            initial={{ scale: 0.94, y: 24, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.94, y: 24, opacity: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <button
              type="button"
              onClick={handleClose}
              aria-label="关闭"
              className="absolute right-4 top-4 z-20 rounded-full p-1.5 text-ink-400 transition-colors hover:bg-forest-900/5 hover:text-ink-900"
            >
              <X size={18} />
            </button>
            <div className="flex min-h-[420px]">
              {/* 左 40% 深绿侧栏 */}
              <div className="noise-overlay hidden w-[40%] flex-col justify-between bg-gradient-to-b from-forest-900 to-forest-950 p-6 sm:flex">
                <img src="/logo-aivoya-light.svg" alt="Aivoya" className="h-10 w-10" />
                <div>
                  <p className="text-[15px] font-bold leading-relaxed text-ivory-50">
                    30 分钟，看你的产品在 7 国市场如何被找到
                  </p>
                  <ul className="mt-5 space-y-3">
                    {BENEFITS.map((b) => (
                      <li key={b} className="flex items-start gap-2 text-[12px] leading-relaxed text-sage-300">
                        <Check size={14} className="mt-0.5 shrink-0 text-amber-500" />
                        {b}
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="font-mono text-[10px] tracking-wider text-sage-300/60">GROWTH OS · V3.2</p>
              </div>
              {/* 右 60% 表单 */}
              <div className="flex-1 p-6 sm:p-7">
                {submitted ? (
                  <motion.div
                    className="flex h-full flex-col items-center justify-center text-center"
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
                ) : (
                  <form onSubmit={handleSubmit} className="flex h-full flex-col">
                    <h3 className="text-xl font-bold text-ink-900">预约演示</h3>
                    <p className="mt-1 text-[13px] text-ink-400">留下信息，增长顾问 1 个工作日内联系你</p>
                    <div className="mt-5 flex-1 space-y-4">
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-medium text-ink-600">公司名称</span>
                        <input
                          required
                          type="text"
                          placeholder="宁波引擎数智人工智能有限公司"
                          className="w-full rounded-xl border border-forest-900/15 bg-white/70 px-3.5 py-2.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400/60 focus:border-amber-500/60"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-medium text-ink-600">姓名</span>
                        <input
                          required
                          type="text"
                          placeholder="你的称呼"
                          className="w-full rounded-xl border border-forest-900/15 bg-white/70 px-3.5 py-2.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400/60 focus:border-amber-500/60"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-medium text-ink-600">工作邮箱</span>
                        <input
                          required
                          type="email"
                          placeholder="name@company.com"
                          className="w-full rounded-xl border border-forest-900/15 bg-white/70 px-3.5 py-2.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400/60 focus:border-amber-500/60"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[13px] font-medium text-ink-600">主营产品</span>
                        <textarea
                          rows={2}
                          placeholder="例如：汽车精密冲压件、新能源电池连接排"
                          className="w-full resize-none rounded-xl border border-forest-900/15 bg-white/70 px-3.5 py-2.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400/60 focus:border-amber-500/60"
                        />
                      </label>
                    </div>
                    <motion.button
                      type="submit"
                      whileTap={{ scale: 0.97 }}
                      className="mt-5 w-full rounded-full bg-amber-500 px-7 py-3.5 text-sm font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
                    >
                      预约演示 →
                    </motion.button>
                  </form>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
