import { Link } from 'react-router-dom';

type PlaceholderProps = {
  eyebrow: string;
  title: string;
  description: string;
};

/** 子页面占位（由页面子代理实现后替换） */
export default function Placeholder({ eyebrow, title, description }: PlaceholderProps) {
  return (
    <section className="flex min-h-[60dvh] items-center bg-ivory-50 py-24">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-500 md:text-[13px]">
          <span className="h-2 w-2 bg-amber-500" aria-hidden />
          {eyebrow}
        </p>
        <h1 className="mt-5 text-[34px] font-bold leading-[1.25] tracking-[-0.01em] text-ink-900 md:text-[56px] md:leading-[1.15]">
          {title}
        </h1>
        <p className="mt-5 max-w-[560px] text-base leading-[1.8] text-ink-600 md:text-lg">{description}</p>
        <Link
          to="/"
          className="mt-9 inline-block rounded-full border border-forest-900/20 px-7 py-3 text-[14px] font-medium text-ink-600 transition-colors duration-300 hover:bg-forest-900 hover:text-ivory-50"
        >
          返回首页
        </Link>
      </div>
    </section>
  );
}
