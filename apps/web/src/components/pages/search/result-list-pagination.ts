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

export function searchResultPageWindow(currentPage: number, totalPages: number): PaginationWindowItem[] {
  return anchoredPaginationWindow(currentPage, totalPages)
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
import { anchoredPaginationWindow, type PaginationWindowItem } from '@/components/ui/pagination-window'
