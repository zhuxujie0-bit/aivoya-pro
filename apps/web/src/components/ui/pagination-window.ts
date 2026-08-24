export type PaginationWindowItem = number | "ellipsis"

/**
 * Keeps the beginning, current context, and end of a result set reachable
 * without making the page selector grow with the number of pages.
 */
export function anchoredPaginationWindow(currentPage: number, totalPages: number): PaginationWindowItem[] {
  const safeTotal = Math.max(1, Math.round(totalPages) || 1)
  const current = Math.min(Math.max(1, Math.round(currentPage) || 1), safeTotal)
  if (safeTotal <= 5) return Array.from({ length: safeTotal }, (_, index) => index + 1)

  const visible = new Set<number>()
  if (current <= 4) {
    for (let page = 1; page <= 4; page += 1) visible.add(page)
  } else if (current >= safeTotal - 2) {
    for (let page = safeTotal - 3; page <= safeTotal; page += 1) visible.add(page)
  } else {
    visible.add(current - 1)
    visible.add(current)
    visible.add(current + 1)
  }
  visible.add(1)
  visible.add(safeTotal)

  const pages = [...visible].sort((left, right) => left - right)
  return pages.flatMap((page, index) => {
    const previous = pages[index - 1]
    return previous !== undefined && page - previous > 1 ? ["ellipsis" as const, page] : [page]
  })
}
