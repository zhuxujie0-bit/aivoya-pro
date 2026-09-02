import { Building2, Facebook, History, Linkedin, MessageCircle, Search, Settings2 } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * Aivoya 客户端左侧图标栏。桌面客户端与浏览器扩展共用同一份，
 * 保证两个载体的品牌标识和导航语义完全一致。
 * `footer` 供扩展载体放置收起/展开入口，桌面客户端不传。
 */
export function IconRail({ footer }: { readonly footer?: ReactNode } = {}) {
  return <aside className="icon-rail" aria-label="主导航">
    <div className="brand-block"><div className="brand-mark">A</div><span className="brand-name">Aivoya</span></div>
    <nav>
      <button type="button" className="rail-button" title="集成后开放" disabled><Search /><span>找客户</span></button>
      <button type="button" className="rail-button" title="集成后开放" disabled><Building2 /><span>线索池</span></button>
      <button type="button" className="rail-button" title="集成后开放" disabled><History /><span>任务</span></button>
      <button type="button" className="rail-button active" title="领英" aria-current="page"><Linkedin /><span>领英</span></button>
      <button type="button" className="rail-button" title="集成后开放" disabled><Facebook /><span>Facebook</span></button>
      <button type="button" className="rail-button" title="集成后开放" disabled><MessageCircle /><span>WhatsApp</span></button>
    </nav>
    <button type="button" className="rail-button bottom" title="集成后开放" disabled><Settings2 /><span>设置</span></button>
    {footer}
  </aside>
}
