import { memo } from 'react';
import { motion } from 'framer-motion';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];
const BACK_OUT = [0.34, 1.56, 0.64, 1] as [number, number, number, number];

/* 世界地图点阵：60×26 等距网格，行号 → 陆地 span（粗略大陆轮廓） */
const MAP_ROWS: Array<[number, Array<[number, number]>]> = [
  [2, [[12, 20], [24, 27], [34, 56]]],
  [3, [[2, 6], [12, 24], [25, 27], [32, 35], [36, 58]]],
  [4, [[2, 7], [12, 25], [32, 36], [37, 59]]],
  [5, [[3, 6], [11, 26], [32, 34], [36, 59]]],
  [6, [[10, 25], [28, 29], [31, 34], [36, 59]]],
  [7, [[9, 24], [28, 38], [40, 52]]],
  [8, [[8, 23], [28, 38], [40, 50], [52, 53]]],
  [9, [[9, 22], [28, 36], [38, 41], [44, 52]]],
  [10, [[10, 21], [27, 38], [38, 42], [43, 50]]],
  [11, [[7, 12], [26, 38], [39, 42], [43, 46], [47, 50]]],
  [12, [[8, 12], [25, 38], [39, 41], [43, 45], [46, 49], [50, 51]]],
  [13, [[9, 13], [24, 32], [32, 38], [43, 44], [46, 49]]],
  [14, [[11, 15], [25, 31], [35, 40], [46, 48]]],
  [15, [[13, 17], [27, 38], [46, 52]]],
  [16, [[14, 23], [28, 37], [45, 51], [49, 54]]],
  [17, [[15, 25], [29, 36], [44, 49], [48, 54]]],
  [18, [[16, 27], [30, 35], [36, 36], [48, 53]]],
  [19, [[17, 26], [31, 34], [47, 52]]],
  [20, [[18, 24], [31, 33], [48, 51], [58, 59]]],
  [21, [[19, 23], [58, 58]]],
  [22, [[20, 22]]],
];

const DOTS = MAP_ROWS.flatMap(([row, spans]) =>
  spans.flatMap(([a, b]) =>
    Array.from({ length: b - a + 1 }, (_, i) => [a + i, row] as const),
  ),
);

/* 7 个目标市场（等距圆柱投影坐标 → 600×260 视窗） */
const MARKETS = [
  { name: '德国', x: 317, y: 56 },
  { name: '美国', x: 137, y: 74 },
  { name: '墨西哥', x: 130, y: 97 },
  { name: '日本', x: 530, y: 78 },
  { name: '韩国', x: 512, y: 77 },
  { name: '阿联酋', x: 390, y: 95 },
  { name: '巴西', x: 208, y: 144 },
];

/** 市场光点：stagger 弹出（back.out）后持续 2s 呼吸（独立 memo，永续动画隔离） */
const MarketDot = memo(function MarketDot({
  name,
  x,
  y,
  delay,
}: {
  name: string;
  x: number;
  y: number;
  delay: number;
}) {
  return (
    <motion.g
      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      initial={{ scale: 0, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.5, delay, ease: BACK_OUT }}
    >
      {/* 呼吸光晕 */}
      <motion.circle
        cx={x}
        cy={y}
        fill="#D97B2B"
        initial={{ r: 7, opacity: 0.45 }}
        animate={{ r: [7, 13, 7], opacity: [0.45, 0.1, 0.45] }}
        transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut', delay }}
      />
      <circle cx={x} cy={y} r={3.2} fill="#E4A04A" />
      <text
        x={x + 8}
        y={y + 3}
        fill="#8FAF9C"
        fontSize={9}
        fontFamily='"JetBrains Mono", monospace'
      >
        {name}
      </text>
    </motion.g>
  );
});

const TITLE_WORDS = ['你的行业，', '有一套', '现成的', '增长打法'];

/** S1 Hero — 深绿渐变 + 世界地图点阵（68vh 紧凑全出血） */
export default function SolutionsHero() {
  return (
    <section className="noise-overlay relative -mt-[72px] flex min-h-[68vh] flex-col overflow-hidden bg-gradient-to-b from-forest-900 to-forest-950">
      {/* 右侧世界地图点阵装饰 */}
      <motion.div
        className="pointer-events-none absolute inset-y-0 right-0 flex w-full items-center justify-center md:w-[64%] md:justify-end"
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.6 }}
        transition={{ duration: 1.2, ease: 'easeOut' }}
        aria-hidden
      >
        <svg viewBox="0 0 600 260" className="h-auto w-full max-w-[760px] px-6">
          {DOTS.map(([c, r]) => (
            <circle
              key={`${c}-${r}`}
              cx={c * 10 + 5}
              cy={r * 10 + 5}
              r={1.6}
              fill="#FAF8F2"
              opacity={0.45}
            />
          ))}
          {MARKETS.map((m, i) => (
            <MarketDot key={m.name} {...m} delay={0.7 + i * 0.12} />
          ))}
        </svg>
      </motion.div>
      {/* 左侧可读性渐变 */}
      <div
        className="absolute inset-0 bg-gradient-to-r from-forest-950/80 via-forest-950/30 to-transparent"
        aria-hidden
      />

      {/* 内容层 */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center px-6 pb-20 pt-[148px] lg:px-8">
        <motion.p
          className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-amber-400 md:text-[13px]"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.05, ease: EASE }}
        >
          <span className="h-2 w-2 bg-amber-400" aria-hidden />
          Solutions
        </motion.p>
        <h1 className="mt-6 max-w-[720px] text-[34px] font-bold leading-[1.25] tracking-[-0.01em] text-ivory-50 md:text-[56px] md:leading-[1.15]">
          {TITLE_WORDS.map((w, i) => (
            <span key={w} className="inline-block overflow-hidden pb-[0.08em] align-bottom">
              <motion.span
                className="inline-block"
                initial={{ opacity: 0, y: 48 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.15 + i * 0.08, ease: EASE }}
              >
                {w}
              </motion.span>
            </span>
          ))}
        </h1>
        <motion.p
          className="mt-6 max-w-[560px] text-[15px] leading-[1.8] text-sage-300 md:text-lg"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.45, ease: EASE }}
        >
          从汽车零部件到新能源，Aivoya 以产品理解为原点，为每个行业构建专属的价值图谱与获客剧本。
        </motion.p>
      </div>
    </section>
  );
}
