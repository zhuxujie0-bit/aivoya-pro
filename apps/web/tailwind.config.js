/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        /* ===== Aivoya 品牌色板（design.md §2，全站唯一色值来源） ===== */
        pine: {
          50: '#F0F6F2', 100: '#DCEAE2', 200: '#B7D2C5', 300: '#7AAE97',
          400: '#4A8A70', 500: '#327058', 600: '#265947', 700: '#1B4638',
          800: '#12332A', 900: '#0C2620', 950: '#071A15',
        },
        amber: {
          50: '#FDF7EC', 100: '#FBEDD6', 200: '#F7DCB3', 300: '#EFC27E',
          400: '#E4A94F', 500: '#D98E2B', 600: '#B96A14',
        },
        sand: {
          50: '#FAF8F3', 100: '#F3F0E8', 200: '#E8E3D6', 300: '#D6CFC0',
          400: '#B5AC99', 500: '#948B77', 600: '#6E6656', 700: '#4B453A',
          800: '#2E2A23', 900: '#1C1915',
        },
        /* 语义色：DEFAULT=前景，bg=底色（design.md §2.2） */
        success: { DEFAULT: '#2E7D5B', bg: '#E4F2EA' },
        warning: { DEFAULT: '#C07A1F', bg: '#FBF0DC' },
        danger: { DEFAULT: '#BE4A38', bg: '#F9E7E2' },
        info: { DEFAULT: '#3E7C6F', bg: '#E3F0ED' },
        /* 渠道色（design.md §2.3） */
        channel: {
          email: '#265947', linkedin: '#2B6C9C', whatsapp: '#3D9A63', landing: '#BE4A38',
        },
        /* 八类 Agent 专属色（design.md §2.4） */
        agent: {
          xiwei: '#265947',    // 析微 · 产品分析
          guanlan: '#2B6C9C',  // 观澜 · 市场研究
          lieying: '#D98E2B',  // 猎影 · 客户搜索
          zhiyin: '#BE4A38',   // 知音 · 价值匹配
          zhibi: '#946B2D',    // 执笔 · 内容创作
          shouheng: '#4B5E58', // 守衡 · 合规检查
          feishu: '#3D9A63',   // 拾节 · 触达执行（key 为冻结标识符，勿改名）
          fupan: '#6C7A89',    // 复盘 · 效果优化
        },
        /* 图表色序 c1-c6（design.md §2.5） */
        chart: {
          c1: '#265947', c2: '#D98E2B', c3: '#BE4A38',
          c4: '#7AAE97', c5: '#948B77', c6: '#4A8A70',
          grid: '#E8E3D6', axis: '#948B77',
        },
      },
      fontFamily: {
        display: ['Sora', 'Noto Sans SC', 'sans-serif'],
        sans: ['Noto Sans SC', 'Sora', 'sans-serif'],
        mono: ['IBM Plex Mono', 'monospace'],
      },
      /* 字阶（design.md §3.2）→ text-display-xl / text-h1 / text-data-lg … */
      fontSize: {
        'display-xl': ['36px', { lineHeight: '44px', fontWeight: '700', letterSpacing: '-0.02em' }],
        'display-lg': ['30px', { lineHeight: '38px', fontWeight: '700', letterSpacing: '-0.02em' }],
        h1: ['24px', { lineHeight: '32px', fontWeight: '600', letterSpacing: '-0.01em' }],
        h2: ['18px', { lineHeight: '26px', fontWeight: '600' }],
        h3: ['15px', { lineHeight: '22px', fontWeight: '600' }],
        body: ['14px', { lineHeight: '22px', fontWeight: '400' }],
        'body-sm': ['13px', { lineHeight: '20px', fontWeight: '400' }],
        caption: ['12px', { lineHeight: '18px', fontWeight: '400' }],
        micro: ['11px', { lineHeight: '16px', fontWeight: '600', letterSpacing: '0.08em' }],
        'data-lg': ['28px', { lineHeight: '36px', fontWeight: '700', letterSpacing: '-0.02em' }],
        'data-md': ['20px', { lineHeight: '28px', fontWeight: '600', letterSpacing: '-0.01em' }],
      },
      /* 圆角（design.md §4）：控件 8 / 卡片 12 / modal 16 */
      borderRadius: {
        xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px', '2xl': '20px',
      },
      /* 阴影（design.md §4，极克制） */
      boxShadow: {
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
        card: '0 1px 2px rgba(28,25,21,0.04), 0 1px 3px rgba(28,25,21,0.05)',
        raised: '0 4px 12px rgba(28,25,21,0.08), 0 2px 4px rgba(28,25,21,0.05)',
        overlay: '0 16px 48px rgba(7,26,21,0.18)',
      },
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
        spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
      transitionDuration: {
        instant: '120ms', fast: '200ms', base: '300ms', slow: '500ms', slower: '800ms',
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "caret-blink": {
          "0%,70%,100%": { opacity: "1" },
          "20%,50%": { opacity: "0" },
        },
        /* 骨架屏 shimmer 扫光（design.md §6.2） */
        shimmer: {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(100%)' },
        },
        /* 流向动画 dash（design.md §6.2：dasharray 6 6 + offset 1.2s 线性循环） */
        dash: {
          from: { strokeDashoffset: '12' },
          to: { strokeDashoffset: '0' },
        },
        /* 编排画布连线的持续数据流：负方向沿 SVG path 前进（仅用于当前活跃边） */
        'growth-edge-flow': {
          from: { strokeDashoffset: '0' },
          to: { strokeDashoffset: '-20' },
        },
        'growth-edge-flow-dashed': {
          from: { strokeDashoffset: '0' },
          to: { strokeDashoffset: '-16' },
        },
        /*
         * running 节点的荧光呼吸：几何（模糊/扩散半径）在三个关键帧里完全
         * 不变，只切换 --glow-*-lo / --glow-*-hi 两组颜色透明度——保证只有
         * 亮度在动，不会读成"扩大"。0%→15% 是快速点亮（周期 2s 内约
         * 300ms），15%→100% 是缓慢回落（约 1.7s），像灯丝点亮后的余晖，
         * 而不是心跳监护仪那种匀速起伏。
         */
        'growth-node-glow': {
          '0%': {
            boxShadow:
              '0 0 0 1.5px var(--glow-core-lo), 0 0 10px 3px var(--glow-mid-lo), 0 0 24px 8px var(--glow-outer-lo)',
            animationTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
          },
          '15%': {
            boxShadow:
              '0 0 0 1.5px var(--glow-core-hi), 0 0 10px 3px var(--glow-mid-hi), 0 0 24px 8px var(--glow-outer-hi)',
            animationTimingFunction: 'cubic-bezier(0.4, 0, 1, 1)',
          },
          '100%': {
            boxShadow:
              '0 0 0 1.5px var(--glow-core-lo), 0 0 10px 3px var(--glow-mid-lo), 0 0 24px 8px var(--glow-outer-lo)',
          },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "caret-blink": "caret-blink 1.25s ease-out infinite",
        shimmer: 'shimmer 1.6s linear infinite',
        dash: 'dash 1.2s linear infinite',
        'growth-edge-flow': 'growth-edge-flow 1.3s linear infinite',
        'growth-edge-flow-dashed': 'growth-edge-flow-dashed 1.3s linear infinite',
        'growth-node-glow': 'growth-node-glow 2s linear infinite',
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
