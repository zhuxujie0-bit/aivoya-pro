import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Lenis from 'lenis';
import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';
import { DemoModalProvider } from '@/components/DemoModal';

const NAV_HEIGHT = 72;

/**
 * 全站布局：fixed 覆盖式导航 + 内容插槽顶部补偿 + Lenis 平滑滚动。
 * 页面子代理：不要在页面内补偿导航高度；全出血 Hero 用 `-mt-[72px]` 自行插出。
 */
export default function Layout() {
  const location = useLocation();

  // Lenis 平滑滚动（prefers-reduced-motion 时关闭）
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lenis = new Lenis({ lerp: 0.11, wheelMultiplier: 1 });
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, []);

  // 路由切换回顶
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <DemoModalProvider>
      <Navbar />
      <main style={{ paddingTop: NAV_HEIGHT }}>
        <Outlet />
      </main>
      <Footer />
    </DemoModalProvider>
  );
}
