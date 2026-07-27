import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Database,
  Eye,
  GitBranch,
  Globe2,
  Lock,
  Mail,
  RefreshCcw,
  Server,
} from 'lucide-react';

const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

const ENTERPRISE = [
  { icon: Mail, label: '邮件化 API 适配' },
  { icon: Lock, label: '权限隔离' },
  { icon: GitBranch, label: '证据溯源' },
  { icon: Eye, label: '全链路可观测' },
  { icon: RefreshCcw, label: '异常回退' },
  { icon: Globe2, label: '海外数据合规' },
  { icon: Database, label: '知识安全' },
  { icon: Server, label: '私有化部署' },
];

/** S6 企业级底座横带（同首页 S9 规范，紧凑版） */
export default function EnterpriseStrip() {
  return (
    <section className="border-y border-forest-900/10 bg-ivory-100 py-12">
      <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
        <motion.div
          className="flex flex-col items-start gap-6"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-15% 0px' }}
          transition={{ duration: 0.6, ease: EASE }}
        >
          <p className="flex items-center gap-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.22em] text-sage-500">
            <span className="h-2 w-2 bg-amber-500" aria-hidden />
            Enterprise Ready
          </p>
          <motion.ul
            className="flex w-full flex-wrap items-center gap-x-0 gap-y-4"
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: '-15% 0px' }}
            variants={{ show: { transition: { staggerChildren: 0.05 } } }}
          >
            {ENTERPRISE.map((e, i) => (
              <motion.li
                key={e.label}
                className="group flex items-center"
                variants={{
                  hidden: { opacity: 0, y: 12 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
                }}
              >
                <span className="flex items-center gap-2 px-4 first:pl-0">
                  <e.icon
                    size={16}
                    className="text-sage-500 transition-colors duration-300 group-hover:text-amber-500"
                  />
                  <span className="whitespace-nowrap text-[13px] font-medium text-ink-600">{e.label}</span>
                </span>
                {i < ENTERPRISE.length - 1 && <span className="h-4 w-px bg-forest-900/10" aria-hidden />}
              </motion.li>
            ))}
          </motion.ul>
          <Link
            to="/architecture"
            className="group inline-flex items-center gap-2 text-[14px] font-bold text-forest-900 transition-colors hover:text-amber-600"
          >
            了解架构与合规
            <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
