/**
 * 增长周报的固定模板（打印即 PDF）。
 *
 * 为什么不引第三方 PDF 库：浏览器自带的打印引擎就能出矢量 PDF——文字可选可搜、
 * 体积小、清晰度与纸张无关，还顺带给了「直接打印」这条路。引 jsPDF/html2canvas 会把
 * 版面压成位图（中文在纸上发虚、无法选中），引 Puppeteer 则要加服务端依赖与部署环节。
 * 用 @page 控制画幅、用打印样式控制版面，是这个需求最轻也最稳的解。
 *
 * ── 版面（人因工程）────────────────────────────────────────────
 * 画幅取 A4 纵向：周报是「读 + 归档 + 转发」的文件，不是投屏讲稿；A4 是收件方打印和
 * 存档的默认预期，横向 16:9 在纸上会两边留大白边。
 *
 * 阅读动线按中文读者习惯排：自上而下的纵向主序，每屏只有一条主线，不做左右分栏——
 * 分栏会逼读者在一页内反复横跳。信息密度从上往下递减：先结论（核心指标），
 * 再明细（渠道与市场），最后是脚注性质的口径说明。
 *
 * 行长控制在约 36–42 个汉字：超过这个宽度，眼睛从行尾回到下一行行首容易串行。
 * 行高 1.75，段间距大于行间距，让段落边界不靠缩进也能看出来。
 *
 * ── 配色（长时间阅读）──────────────────────────────────────────
 * 沿用产品既有的沙色／松绿体系，不另起一套：
 *   底  #FAF8F3 暖米白——纯白在纸面与屏幕上反射最强，长读易疲劳
 *   正文 #2E2A23 深棕墨——不用纯黑，降低明度对比，长读更耐受
 *   主色 #12332A 松绿——仅用于标题与分隔，不铺大面积
 *   强调 #D98E2B 琥珀——只标数字变化，全篇不超过几处，多了就失去指示作用
 * 表格用横线分隔、不画竖线与满框：竖线会把视线切碎，横线顺着阅读方向走。
 *
 * ── 数据诚实 ────────────────────────────────────────────────
 * 没有真实来源的指标整段不渲染，而不是印一排「—」。一份半页都是破折号的周报，
 * 对外发出去损害的是我们自己的可信度。
 */

export interface WeeklyReportMetric {
  readonly label: string
  /** 已格式化的值；null 表示无真实来源，该行不渲染 */
  readonly value: string | null
  /** 同比／环比等补充说明，可选 */
  readonly note?: string
}

export interface WeeklyReportSection {
  readonly title: string
  readonly metrics: readonly WeeklyReportMetric[]
}

export interface WeeklyReportInput {
  readonly documentTitle: string
  readonly title: string
  readonly tenantName?: string
  readonly rangeLabel: string
  readonly generatedAt: string
  readonly locale: 'zh' | 'en'
  readonly sections: readonly WeeklyReportSection[]
  readonly footnote: string
  /** 打印对话框里的「目标名称」，也是另存为 PDF 时的默认文件名 */
  readonly printTitle: string
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => (
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
  ))

/** 丢掉没有真实值的指标；整段都没有值的 section 一并丢掉。 */
function keepRealSections(sections: readonly WeeklyReportSection[]): WeeklyReportSection[] {
  return sections
    .map((section) => ({ ...section, metrics: section.metrics.filter((m) => m.value !== null && m.value !== '') }))
    .filter((section) => section.metrics.length > 0)
}

export function renderWeeklyReportHtml(input: WeeklyReportInput): string {
  const sections = keepRealSections(input.sections)
  const lang = input.locale === 'zh' ? 'zh-CN' : 'en'

  const sectionsHtml = sections.map((section) => `
      <section class="block">
        <h2>${escapeHtml(section.title)}</h2>
        <dl>
${section.metrics.map((m) => `          <div class="row">
            <dt>${escapeHtml(m.label)}</dt>
            <dd><span class="v">${escapeHtml(m.value ?? '')}</span>${m.note ? `<span class="n">${escapeHtml(m.note)}</span>` : ''}</dd>
          </div>`).join('\n')}
        </dl>
      </section>`).join('\n')

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(input.printTitle)}</title>
<style>
  /* A4 纵向；页边距 18mm —— 装订与打印机不可打印区的通用安全值 */
  @page { size: A4 portrait; margin: 18mm 16mm 16mm; }

  :root {
    --ink:      #2E2A23;  /* 正文：深棕墨，不用纯黑 */
    --ink-soft: #6E6656;  /* 次要信息 */
    --paper:    #FAF8F3;  /* 暖米白底 */
    --line:     #E8E3D6;  /* 分隔线 */
    --brand:    #12332A;  /* 松绿，仅标题与分隔 */
    --accent:   #D98E2B;  /* 琥珀，仅标数字变化 */
  }

  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--paper);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB",
                 "Microsoft YaHei", "Segoe UI", Roboto, sans-serif;
    /* 行长约 36-42 个汉字：再宽回行就容易串行 */
    max-width: 178mm;
    margin: 0 auto;
    padding: 12mm 0 0;
    font-size: 10.5pt;
    line-height: 1.75;
    -webkit-font-smoothing: antialiased;
  }

  header { border-bottom: 2px solid var(--brand); padding-bottom: 10px; }
  h1 {
    margin: 0;
    font-size: 19pt;
    font-weight: 650;
    color: var(--brand);
    letter-spacing: 0.01em;
  }
  .meta { margin-top: 6px; font-size: 8.5pt; color: var(--ink-soft); }
  .meta span + span::before { content: " · "; }

  .block { margin-top: 26px; }
  /* 整段不跨页断开，避免标题孤悬在页尾 */
  .block { break-inside: avoid; page-break-inside: avoid; }
  h2 {
    margin: 0 0 8px;
    font-size: 11.5pt;
    font-weight: 600;
    color: var(--brand);
  }

  dl { margin: 0; }
  /* 横线分隔、不画竖线：竖线会把视线切碎，横线顺着阅读方向 */
  .row {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding: 7px 2px;
    border-bottom: 1px solid var(--line);
  }
  .row:last-child { border-bottom: none; }
  dt { flex: 0 0 42%; margin: 0; color: var(--ink-soft); }
  dd { flex: 1; margin: 0; text-align: right; }
  /* 数字等宽：多行数字右对齐后位数能对齐，便于纵向比较 */
  .v {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    font-size: 11.5pt;
  }
  .n { margin-left: 8px; font-size: 8.5pt; color: var(--accent); }

  footer {
    margin-top: 30px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    font-size: 8pt;
    color: var(--ink-soft);
  }

  @media print {
    /* 让浏览器打印出底色与分隔线，否则默认会被省掉 */
    body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(input.title)}</h1>
    <p class="meta"><span>${escapeHtml(input.generatedAt)}</span><span>${escapeHtml(input.rangeLabel)}</span>${input.tenantName ? `<span>${escapeHtml(input.tenantName)}</span>` : ''}</p>
  </header>
${sectionsHtml}
  <footer>${escapeHtml(input.footnote)}</footer>
</body>
</html>`
}
