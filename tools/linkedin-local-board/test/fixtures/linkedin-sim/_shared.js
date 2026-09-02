// 仿真环境共用脚本。把指向 www.linkedin.com 的链接在本地重写为仿真路径，
// 这样 DOM 里的 href 保持真实格式（解析逻辑能拿到规范 URL），点击又能在本地跳转。
document.addEventListener('click', (event) => {
  const anchor = event.target.closest('a[href^="https://www.linkedin.com/"]');
  if (!anchor) return;
  const path = new URL(anchor.href).pathname;
  const local = path.startsWith('/in/') ? `/test/fixtures/linkedin-sim${path}index.html`
    : path.startsWith('/search/') ? '/test/fixtures/linkedin-sim/search.html'
    : null;
  if (!local) return;
  event.preventDefault();
  location.href = local;
}, true);
