import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import './index.css'
import InternalApp from './InternalApp.tsx'
import { LanguageProvider } from './i18n/LanguageProvider'
import { registerCatalog } from './i18n/catalog'
import internalMessages from './i18n/catalogs/internal/admin'
import { installInternalConsoleFetch } from './lib/internal-console-fetch'

// 必须在任何请求发出之前安装：内部后台的每个 API 请求都要声明自己来自内部后台，
// 服务端才会只用内部会话、不去碰同一浏览器里的客户会话（见 lib/internal-console-fetch.ts）。
installInternalConsoleFetch()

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
