Aivoya 官网 — 完整源码包
============================

方式一：直接预览（无需构建）
  已附带构建产物 dist/，用任意静态服务器托管即可：
    npx serve dist        或        python3 -m http.server -d dist 8080

方式二：本地开发
  需要 Node.js 20：
    npm install
    npm run dev           # 开发服务器
    npm run build         # 重新构建到 dist/

页面路由：/ （首页） /product /solutions /architecture /about
技术栈：React 19 + TypeScript + Vite 7 + Tailwind CSS v3.4 + shadcn/ui
       GSAP + Framer Motion + Lenis + Three.js（首页 3D 地球）
