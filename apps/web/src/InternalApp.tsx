import { Navigate, Route, Routes } from 'react-router'
import AdminConsoleLayout from '@/components/layout/AdminConsoleLayout'
import AdminLogin from '@/pages/AdminLogin'
import AdminBilling from '@/pages/AdminBilling'
import AdminRevenue from '@/pages/AdminRevenue'
import NotFound from '@/pages/NotFound'

/**
 * 内部运营后台的路由根——与客户应用（App.tsx）是**两个独立构建产物**，不共享 bundle。
 *
 * 拆开的理由不是代码洁癖，是攻击面：运营后台能跨租户读全部客户的套餐与支付记录，
 * 它的服务端查询用的是 BYPASSRLS 角色（见 apps/api/src/admin/billing-admin.service.ts
 * 的注释——跨租户列表在正常 RLS 下根本读不到），也就是说整套租户隔离在那个模块里不生效，
 * 全部防护都压在 `@requirePermission('system.admin')` 这一道应用层检查上。
 * 既然如此，这部分代码就不应该随客户应用下发到每一个客户的浏览器里。
 *
 * OWASP 开发指南对管理界面的要求正是「管理端与用户端写成两个独立应用」，
 * 高价值系统还要分到不同主机、不经 VPN 或可信网络不可达。这里先完成"两个独立应用"，
 * 主机/子域分离由部署侧接管（见 website/deploy/ 的说明）——代码不必再改。
 */
export default function InternalApp() {
  return (
    <Routes>
      <Route path="/login" element={<AdminLogin />} />
      <Route path="/" element={<AdminConsoleLayout />}>
        <Route index element={<Navigate to="/billing" replace />} />
        <Route path="billing" element={<AdminBilling />} />
        <Route path="revenue" element={<AdminRevenue />} />
      </Route>
      {/* 兜底留在外壳之外：未登录时 AdminConsoleLayout 会把人弹回 /login，
          而一个打错的地址不该先渲染出后台外壳再跳走。 */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
