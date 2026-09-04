/**
 * 与 apps/web/tailwind.config.js 同源：色板、字阶、圆角、阴影全部对齐
 * （design.md §2 是全站唯一色值来源，勿在此处另造色值）。
 *
 * 与 web 的唯一差异是 corePlugins.preflight：桌面端还有 3200+ 行按浏览器默认样式
 * 写的手写 CSS，Preflight 会把标题、列表、表格的默认边距和边框全部抹掉，
 * 一开就整体错位。迁移期两套样式共存，等页面全部迁完再把它打开。
 * shadcn 组件真正依赖的只有「边框默认 solid + 宽度 0」，那一条在 index.css 里单独补。
 *
 * @type {import('tailwindcss').Config}
 */
module.exports = {
  darkMode: ["class"],
  corePlugins: { preflight: false },
  content: ['./index.html', './src/renderer/**/*.{js,ts,jsx,tsx}'],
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
        success: { DEFAULT: '#2E7D5B', bg: '#E4F2EA' },
        warning: { DEFAULT: '#C07A1F', bg: '#FBF0DC' },
        danger: { DEFAULT: '#BE4A38', bg: '#F9E7E2' },
        info: { DEFAULT: '#3E7C6F', bg: '#E3F0ED' },
      },
      fontFamily: {
        display: ['Sora', 'Noto Sans SC', 'sans-serif'],
        sans: ['Noto Sans SC', 'Sora', 'sans-serif'],
        mono: ['IBM Plex Mono', 'monospace'],
      },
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
      borderRadius: {
        xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px', '2xl': '20px',
      },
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
        shimmer: {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(100%)' },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        shimmer: 'shimmer 1.6s linear infinite',
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
