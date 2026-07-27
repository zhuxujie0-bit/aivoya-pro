import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDemoModal } from '@/components/DemoModal';

const NAV_ITEMS = [
  { label: '首页', to: '/' },
  { label: '产品', to: '/product' },
  { label: '解决方案', to: '/solutions' },
  { label: '架构', to: '/architecture' },
  { label: '关于', to: '/about' },
];

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const { open } = useDemoModal();

  // 仅首页 Hero 为深色全出血 → 初始白色文字；其余页面初始即为深色文字
  const overDarkHero = location.pathname === '/';
  const lightText = overDarkHero && !scrolled;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [drawerOpen]);

  return (
    <>
      <motion.header
        className={cn(
          'fixed inset-x-0 top-0 z-50 transition-all duration-300',
          scrolled
            ? 'border-b border-forest-900/10 bg-ivory-50/85 backdrop-blur-xl'
            : 'border-b border-transparent bg-transparent',
        )}
        initial={{ y: -16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.2, ease: EASE }}
      >
        <div
          className={cn(
            'mx-auto flex max-w-[1200px] items-center justify-between px-6 transition-all duration-300 lg:px-8',
            scrolled ? 'h-[60px]' : 'h-[72px]',
          )}
        >
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2.5" aria-label="Aivoya 首页">
            <img
              src={lightText ? '/logo-aivoya-light.svg' : '/logo-aivoya.svg'}
              alt="Aivoya"
              className="h-8 w-8"
            />
            <span className="leading-none">
              <span
                className={cn(
                  'block font-display text-[19px] font-bold tracking-tight transition-colors',
                  lightText ? 'text-ivory-50' : 'text-ink-900',
                )}
              >
                Aivoya
              </span>
              <span
                className={cn(
                  'mt-0.5 block font-mono text-[9px] tracking-[0.18em] transition-colors',
                  lightText ? 'text-sage-300/80' : 'text-ink-400',
                )}
              >
                GROWTH OS
              </span>
            </span>
          </Link>

          {/* 桌面导航 */}
          <nav className="hidden items-center gap-8 md:flex" aria-label="主导航">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'group relative py-1.5 text-[14px] transition-colors duration-300',
                    isActive ? 'font-bold' : 'font-medium',
                    lightText
                      ? isActive
                        ? 'text-ivory-50'
                        : 'text-sage-300 hover:text-ivory-50'
                      : isActive
                        ? 'text-forest-900'
                        : 'text-ink-600 hover:text-forest-900',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {item.label}
                    <span
                      className={cn(
                        'absolute -bottom-0.5 left-0 h-[2px] w-6 origin-left bg-amber-500 transition-transform duration-300',
                        isActive ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100',
                      )}
                    />
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {/* 右侧 CTA */}
          <div className="hidden items-center gap-3 md:flex">
            <a
              href="https://aivoya.szyqai.com/system"
              className={cn(
                'rounded-full border px-5 py-2 text-[13px] font-medium transition-colors duration-300',
                lightText
                  ? 'border-ivory-50/25 text-ivory-50 hover:bg-ivory-50/10'
                  : 'border-forest-900/20 text-ink-600 hover:bg-forest-900 hover:text-ivory-50',
              )}
            >
              登录
            </a>
            <motion.button
              type="button"
              onClick={open}
              whileTap={{ scale: 0.97 }}
              className="rounded-full bg-amber-500 px-5 py-2 text-[13px] font-bold text-ivory-50 shadow-amber transition-colors hover:bg-amber-400"
            >
              预约演示
            </motion.button>
          </div>

          {/* 移动端汉堡 */}
          <button
            type="button"
            aria-label="打开菜单"
            onClick={() => setDrawerOpen(true)}
            className={cn('rounded-lg p-2 md:hidden', lightText ? 'text-ivory-50' : 'text-ink-900')}
          >
            <Menu size={22} />
          </button>
        </div>
      </motion.header>

      {/* 移动端全屏抽屉 */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            className="noise-overlay fixed inset-0 z-[80] flex flex-col bg-forest-900"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="flex h-[72px] items-center justify-between px-6">
              <div className="flex items-center gap-2.5">
                <img src="/logo-aivoya-light.svg" alt="Aivoya" className="h-8 w-8" />
                <span className="font-display text-[19px] font-bold text-ivory-50">Aivoya</span>
              </div>
              <button
                type="button"
                aria-label="关闭菜单"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-2 text-ivory-50"
              >
                <X size={22} />
              </button>
            </div>
            <nav className="flex flex-1 flex-col justify-center gap-2 px-8" aria-label="移动端导航">
              {NAV_ITEMS.map((item, i) => (
                <motion.div
                  key={item.to}
                  initial={{ x: 48, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: 48, opacity: 0 }}
                  transition={{ duration: 0.4, delay: 0.06 * i, ease: EASE }}
                >
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      cn(
                        'block py-3 text-[28px] font-bold tracking-tight',
                        isActive ? 'text-amber-400' : 'text-ivory-50',
                      )
                    }
                  >
                    {item.label}
                  </NavLink>
                </motion.div>
              ))}
            </nav>
            <motion.div
              className="border-t border-ivory-50/10 px-8 py-6"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.35, duration: 0.4, ease: EASE }}
            >
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  open();
                }}
                className="w-full rounded-full bg-amber-500 px-7 py-3.5 text-sm font-bold text-ivory-50 shadow-amber"
              >
                预约演示 →
              </button>
              <p className="mt-4 text-center text-[12px] text-sage-300">
                宁波引擎数智人工智能有限公司
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
