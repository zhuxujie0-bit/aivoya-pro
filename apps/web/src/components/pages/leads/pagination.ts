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

export function paginationWindow(currentPage: number, totalPages: number, maxButtons = 5): number[] {
  const safeTotal = Math.max(1, totalPages)
  const safeMax = Math.max(1, maxButtons)
  const half = Math.floor(safeMax / 2)
  const start = Math.max(1, Math.min(currentPage - half, safeTotal - safeMax + 1))
  const end = Math.min(safeTotal, start + safeMax - 1)

  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
}
