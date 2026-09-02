import { ArrowUpRight, FileText, ListChecks } from 'lucide-react'
import { Link } from 'react-router'

import type { ProductView } from '@/lib/products/client'

interface CanonicalProductCardProps {
  product: ProductView
  index: number
}

/**
 * Canonical product summary card.
 *
 * Keep this separate from the legacy demo ProductCard: the canonical API only
 * gives the list page the product counters and lifecycle status, so no demo
 * confidence or seven-dimension scores should be inferred here.
 */
export function CanonicalProductCard({ product, index }: CanonicalProductCardProps) {
  return (
    <Link
      data-testid="canonical-product-card"
      data-product-id={product.id}
      aria-label={`打开真实产品 ${product.name}`}
      to={`/products/${product.id}`}
      className="group block rounded-lg border border-pine-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:border-pine-400 hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pine-600 focus-visible:ring-offset-2"
      style={{ animationDelay: `${index * 70}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="rounded-full bg-pine-50 px-2 py-0.5 text-caption font-medium text-pine-700">
          Canonical 产品
        </span>
        <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-sand-400 transition-colors group-hover:text-pine-700" aria-hidden="true" />
      </div>

      <h3 className="mt-4 truncate text-h3 text-sand-900">{product.name}</h3>

      <dl className="mt-5 grid grid-cols-2 gap-3 text-caption text-sand-600">
        <div className="rounded-md bg-sand-50 p-3">
          <dt className="flex items-center gap-1.5 text-sand-500">
            <FileText size={13} aria-hidden="true" />
            来源文件
          </dt>
          <dd className="mt-1 font-mono text-body-sm font-medium text-sand-900">
            {product.sourceFileCount} 个来源文件
          </dd>
        </div>
        <div className="rounded-md bg-sand-50 p-3">
          <dt className="flex items-center gap-1.5 text-sand-500">
            <ListChecks size={13} aria-hidden="true" />
            知识点
          </dt>
          <dd className="mt-1 font-mono text-body-sm font-medium text-sand-900">
            {product.knowledgePointCount} 条知识点
          </dd>
        </div>
      </dl>

      <p className="mt-4 border-t border-sand-200 pt-3 text-caption text-sand-600">
        <span className="font-mono font-medium text-sand-900">状态：{product.status}</span>
      </p>
    </Link>
  )
}
