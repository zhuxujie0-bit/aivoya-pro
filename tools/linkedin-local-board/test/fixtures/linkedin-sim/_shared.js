// 仿真环境共用脚本。把指向 www.linkedin.com 的链接在本地重写为仿真路径，
// 这样 DOM 里的 href 保持真实格式（解析逻辑能拿到规范 URL），点击又能在本地跳转。
document.addEventListener('click', (event) => {
  const anchor = event.target.closest('a[href^="https://www.linkedin.com/"]');
  if (!anchor) return;
  const path = new URL(anchor.href).pathname;
  // /overlay/ 链接（如 Contact info）在真实 LinkedIn 上不是整页导航，是页内浮层触发器；
  // 页面自己的脚本会 preventDefault 并就地渲染浮层，这里不该抢先把它当成整页跳转处理。
  if (path.includes('/overlay/')) return;
  const local = path.startsWith('/in/') ? `/test/fixtures/linkedin-sim${path}index.html`
    : path.startsWith('/search/') ? '/test/fixtures/linkedin-sim/search.html'
    : null;
  if (!local) return;
  event.preventDefault();
  location.href = local;
}, true);
