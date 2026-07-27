import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const PARAGRAPHS = [
  '国有全世界最完整的制造体系，但大量优质工厂的全球获客方式，还停留在展会名片和平台竞价。',
  '获客难的根因不是「没有渠道」，而是产品价值没有被结构化地理解和表达——参数躺在 PDF 里，工艺藏在车间里，客户收益说不清。',
  'Aivoya 从「产品理解」这个原点出发，用 AI Agent 把理解、表达、获客、协同连成闭环——让增长成为一套可运行的系统，而不是一次次运气的叠加。',
];

export default function MissionSection() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  });
  // 左栏竖字 watermark 随滚动微量视差（y -8%）
  const watermarkY = useTransform(scrollYProgress, [0, 1], ['8%', '-8%']);

  return (
    <section ref={ref} className="bg-ivory-50 py-20 md:py-28">
      <div className="mx-auto grid max-w-[1200px] gap-12 px-6 md:grid-cols-[240px_1fr] md:gap-20 lg:px-8">
        {/* 左栏：Eyebrow + 竖排水印大字 */}
        <div className="relative">
          <motion.p
            className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-500 md:text-[13px]"
            initial={{ opacity: 0, y: 8 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-20% 0px' }}
            transition={{ duration: 0.5, ease: EASE }}
          >
            <span className="h-2 w-2 shrink-0 bg-amber-500" aria-hidden />
            Why We Exist
          </motion.p>
          <motion.span
            aria-hidden
            className="pointer-events-none mt-10 hidden select-none font-black leading-none text-forest-900/[0.06] [writing-mode:vertical-rl] md:block md:text-[150px]"
            style={{ y: watermarkY }}
          >
            初心
          </motion.span>
        </div>

        {/* 右栏：三段正文（首段首字下沉） */}
        <div className="max-w-[720px] space-y-9">
          {PARAGRAPHS.map((p, i) => (
            <motion.p
              key={i}
              className="text-[16px] leading-[1.8] text-ink-600 md:text-[18px]"
              initial={{ opacity: 0, y: 32 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-20% 0px' }}
              transition={{ duration: 0.7, ease: EASE }}
            >
              {i === 0 ? (
                <>
                  <motion.span
                    aria-hidden
                    className="float-left mb-1 mr-4 mt-1.5 text-[64px] font-black leading-[0.8] text-amber-500"
                    initial={{ scale: 1.2 }}
                    whileInView={{ scale: 1 }}
                    viewport={{ once: true, margin: '-20% 0px' }}
                    transition={{ duration: 0.7, ease: EASE }}
                  >
                    中
                  </motion.span>
                  {p}
                </>
              ) : (
                p
              )}
            </motion.p>
          ))}
        </div>
      </div>
    </section>
  );
}
