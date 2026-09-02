import { useState, type MouseEvent } from 'react'
import { ArrowUpRight, FileText, ListChecks, Trash2 } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'

import { archiveProduct, type ProductView } from '@/lib/products/client'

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
  const [deleting, setDeleting] = useState(false)

  const deleteProduct = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!window.confirm('确定删除该产品？')) return
    setDeleting(true)
    try {
      await archiveProduct(product.id)
      toast.success('产品已删除')
      window.dispatchEvent(new Event('aivoya:product-created'))
    } catch {
      toast.error('删除产品失败，请稍后重试。')
    } finally {
      setDeleting(false)
    }
  }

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
          真实产品
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label={`删除 ${product.name}`}
            title="删除产品"
            disabled={deleting}
            onClick={(event) => void deleteProduct(event)}
            className="flex size-7 items-center justify-center rounded-md text-sand-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:pointer-events-none disabled:opacity-50"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
          <ArrowUpRight size={16} className="mt-0.5 shrink-0 text-sand-400 transition-colors group-hover:text-pine-700" aria-hidden="true" />
        </span>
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
        <span className="font-mono font-medium text-sand-900">状态：{product.status === 'ACTIVE' ? '正常' : '不可见'}</span>
      </p>
    </Link>
  )
}
