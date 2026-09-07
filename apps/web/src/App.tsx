import { Navigate, Route, Routes } from 'react-router'
import AppLayout from '@/components/layout/AppLayout'
import { useLenis } from '@/hooks/useLenis'
import Login from '@/pages/Login'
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

export default function App() {
  useLenis()
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Navigate to="/login" replace />} />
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
        <Route path="admin/billing" element={<AdminBilling />} />
        <Route path="pricing" element={<Pricing />} />
      </Route>
    </Routes>
  )
}
