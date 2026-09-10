import { useLocation, useNavigate } from 'react-router'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'

/**
 * 兜底路由。没有它时，任何匹配不到的地址会让 `<Routes>` 整体渲染 null——
 * 连导航外壳都消失，客户看到的是一片空白且换路由也回不来，只能硬刷新。
 */
export default function NotFound() {
  const { t } = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const path = `${location.pathname}${location.search}`

  return (
    <div>
      <PageHeader
        title={t('core.notFoundTitle')}
        description={t('core.notFoundBody', { path })}
      />
      <div className="rounded-lg border border-sand-200 bg-white p-6 shadow-card">
        <Button onClick={() => navigate('/', { replace: true })}>
          {t('core.notFoundBackHome')}
        </Button>
      </div>
    </div>
  )
}
