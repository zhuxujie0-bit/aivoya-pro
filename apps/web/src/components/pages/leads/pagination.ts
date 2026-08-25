export const LEADS_PAGE_SIZE_OPTIONS = [20, 30] as const

export type LeadsPageSize = (typeof LEADS_PAGE_SIZE_OPTIONS)[number]

export function parseLeadPageSize(value: string): LeadsPageSize {
  return value === '30' ? 30 : 20
}

export function paginateItems<T>(items: readonly T[], page: number, pageSize: LeadsPageSize) {
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const currentPage = Math.min(Math.max(1, Math.round(page) || 1), totalPages)
  const startIndex = (currentPage - 1) * pageSize
  const endIndex = Math.min(startIndex + pageSize, totalItems)

  return {
    items: items.slice(startIndex, endIndex),
    currentPage,
    totalPages,
    pageSize,
    totalItems,
    startItem: totalItems === 0 ? 0 : startIndex + 1,
    endItem: endIndex,
  }
}

export function paginationItems(currentPage: number, totalPages: number, _radius = 2): PaginationWindowItem[] {
  return anchoredPaginationWindow(currentPage, totalPages)
}
import { anchoredPaginationWindow, type PaginationWindowItem } from '@/components/ui/pagination-window'
