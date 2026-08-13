import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

type SectionHeadingProps = {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  dark?: boolean;
  align?: 'left' | 'center';
  className?: string;
};

/** 章节头：Eyebrow（字母级 stagger）+ H2（词级上移淡入）+ 可选说明段 */
export default function SectionHeading({
  eyebrow,
  title,
  description,
  dark = false,
  align = 'left',
  className,
}: SectionHeadingProps) {
  const letters = eyebrow.split('');
  return (
    <div
      className={cn(
        'mb-14 md:mb-16',
        align === 'center' && 'text-center',
        className,
      )}
    >
      <motion.p
        className={cn(
          'flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] md:text-[13px]',
          align === 'center' && 'justify-center',
          dark ? 'text-amber-400' : 'text-amber-500',
        )}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, margin: '-18% 0px' }}
        variants={{ show: { transition: { staggerChildren: 0.02 } } }}
      >
        <span className={cn('h-2 w-2 shrink-0', dark ? 'bg-amber-400' : 'bg-amber-500')} aria-hidden />
        {letters.map((l, i) => (
          <motion.span
            key={`${l}-${i}`}
            variants={{
              hidden: { opacity: 0, y: 8 },
              show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE } },
            }}
          >
            {l === ' ' ? ' ' : l}
          </motion.span>
        ))}
      </motion.p>
      <motion.h2
        className={cn(
          'mt-5 text-[30px] font-bold leading-[1.3] tracking-[-0.01em] md:text-[44px] md:leading-[1.2]',
          dark ? 'text-ivory-50' : 'text-ink-900',
        )}
        initial={{ opacity: 0, y: 40 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '-18% 0px' }}
        transition={{ duration: 0.6, ease: EASE, delay: 0.1 }}
      >
        {title}
      </motion.h2>
      {description && (
        <motion.p
          className={cn(
            'mt-5 max-w-[640px] text-[15px] leading-[1.8] md:text-base',
            align === 'center' && 'mx-auto',
            dark ? 'text-sage-300' : 'text-ink-600',
          )}
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-18% 0px' }}
          transition={{ duration: 0.6, ease: EASE, delay: 0.25 }}
        >
          {description}
        </motion.p>
      )}
    </div>
  );
}
