export const SEARCH_RESULT_PAGE_SIZE = 10

export function paginateSearchResults<T>(items: readonly T[], page: number) {
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / SEARCH_RESULT_PAGE_SIZE))
  const currentPage = Math.min(Math.max(1, Math.round(page) || 1), totalPages)
  const startIndex = (currentPage - 1) * SEARCH_RESULT_PAGE_SIZE
  const endIndex = Math.min(startIndex + SEARCH_RESULT_PAGE_SIZE, totalItems)

  return {
    items: items.slice(startIndex, endIndex),
    currentPage,
    totalPages,
    totalItems,
    startItem: totalItems === 0 ? 0 : startIndex + 1,
    endItem: endIndex,
  }
}

export function searchResultPageWindow(currentPage: number, totalPages: number, maxButtons = 5): number[] {
  const safeTotal = Math.max(1, totalPages)
  const safeMax = Math.max(1, maxButtons)
  const half = Math.floor(safeMax / 2)
  const start = Math.max(1, Math.min(currentPage - half, safeTotal - safeMax + 1))
  const end = Math.min(safeTotal, start + safeMax - 1)

  return Array.from({ length: end - start + 1 }, (_, index) => start + index)
}

export function unsavedSearchResultIds(
  items: readonly { id: string }[],
  savedIds: ReadonlySet<string> | undefined,
  locallyAddedIds: Readonly<Record<string, boolean>>,
): string[] {
  return items
    .filter((item) => !savedIds?.has(item.id) && !locallyAddedIds[item.id])
    .map((item) => item.id)
}
