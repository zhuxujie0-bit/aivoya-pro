import { Navigate, Route, Routes } from 'react-router'
import AppLayout from '@/components/layout/AppLayout'
import AdminConsoleLayout from '@/components/layout/AdminConsoleLayout'
import { useLenis } from '@/hooks/useLenis'
import Login from '@/pages/Login'
import AdminLogin from '@/pages/AdminLogin'
import AcceptInvite from '@/pages/AcceptInvite'
import Dashboard from '@/pages/Dashboard'
import Products from '@/pages/Products'
import ProductDetail from '@/pages/ProductDetail'
import Content from '@/pages/Content'
import Search from '@/pages/Search'
import Leads from '@/pages/Leads'
import Campaigns from '@/pages/Campaigns'
import CampaignDetail from '@/pages/CampaignDetail'
import Inbox from '@/pages/Inbox'
import Analytics from '@/pages/Analytics'
import Agents from '@/pages/Agents'
import Settings from '@/pages/Settings'
import AdminBilling from '@/pages/AdminBilling'
import Pricing from '@/pages/Pricing'
import Checkout from '@/pages/Checkout'

export default function App() {
  useLenis()
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />
      <Route path="/register" element={<Navigate to="/login" replace />} />
      {/* 运营后台：独立登录 + 独立外壳（无客户仪表盘/导航），仅 system.admin 可进入 */}
      <Route path="/admin/login" element={<AdminLogin />} />
      <Route path="/admin" element={<AdminConsoleLayout />}>
        <Route index element={<Navigate to="/admin/billing" replace />} />
        <Route path="billing" element={<AdminBilling />} />
      </Route>
      <Route element={<AppLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="products" element={<Products />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="content" element={<Content />} />
        <Route path="search" element={<Search />} />
        <Route path="leads" element={<Leads />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="campaigns/:id" element={<CampaignDetail />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="agents" element={<Agents />} />
        <Route path="settings" element={<Settings />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="checkout" element={<Checkout />} />
      </Route>
    </Routes>
  )
}
