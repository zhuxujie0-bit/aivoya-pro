import { Navigate, Route, Routes } from 'react-router'
import AppLayout from '@/components/layout/AppLayout'
import { useLenis } from '@/hooks/useLenis'
import Login from '@/pages/Login'
import AcceptInvite from '@/pages/AcceptInvite'
import Dashboard from '@/pages/Dashboard'
import Products from '@/pages/Products'
import ProductDetail from '@/pages/ProductDetail'
import Content from '@/pages/Content'
import Leads from '@/pages/Leads'
import Campaigns from '@/pages/Campaigns'
import CampaignDetail from '@/pages/CampaignDetail'
import Inbox from '@/pages/Inbox'
import Analytics from '@/pages/Analytics'
import Agents from '@/pages/Agents'
import Settings from '@/pages/Settings'
import Pricing from '@/pages/Pricing'
import Checkout from '@/pages/Checkout'
import NotFound from '@/pages/NotFound'

export default function App() {
  useLenis()
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="/register" element={<Navigate to="/login" replace />} />
      {/* 运营后台已拆成独立应用（src/InternalApp.tsx，独立构建产物、独立部署入口），
          不再是客户应用的一段路由——它的代码因此不会随客户 bundle 下发到每个客户的浏览器。
          这里刻意不保留任何重定向：留着就等于继续对全体客户广播内部后台的入口地址，
          而旧书签让内部同事换一次即可。新地址见 website/deploy/ 的说明。 */}
      <Route element={<AppLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="products" element={<Products />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="content" element={<Content />} />
        {/* 客户搜索入口下线：后台统一决定用 API 还是爬虫获客，前端不再单独暴露该页面。
            用重定向而非删除路由，是为了兼容可能存在的书签或硬编码跳转，避免白屏。 */}
        <Route path="search" element={<Navigate to="/" replace />} />
        <Route path="leads" element={<Leads />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="campaigns/:id" element={<CampaignDetail />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="agents" element={<Agents />} />
        <Route path="settings" element={<Settings />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="checkout" element={<Checkout />} />
        {/* 兜底必须留在带外壳的分组里，且必须排在所有具体路由之后：没有它时
            未匹配的地址会让整个 <Routes> 渲染 null，导航一起消失，客户只能
            硬刷新才能回到应用。 */}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
