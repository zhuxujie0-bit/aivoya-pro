import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import './index.css'
import InternalApp from './InternalApp.tsx'
import { LanguageProvider } from './i18n/LanguageProvider'
import { registerCatalog } from './i18n/catalog'
import internalMessages from './i18n/catalogs/internal/admin'

// 内部后台的文案不在客户应用的自动 glob 范围内（见 i18n/catalog.ts），由这里注入。
// 必须在 createRoot().render 之前完成，否则首帧会显示 key 而不是文案。
registerCatalog(internalMessages)

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <HashRouter>
      <InternalApp />
    </HashRouter>
  </LanguageProvider>,
)
