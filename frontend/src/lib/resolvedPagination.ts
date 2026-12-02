export interface ResolvedPaginationInput {
  page: number
  pageSize: number
  alertsOnPage: number
  total: number
  /** False when a filtered server read stopped counting early: total is then a lower bound. */
  totalExact: boolean
}

export interface ResolvedPaginationState {
  /** Pages known to exist; with an inexact total there may be more. */
  totalPages: number
  countLabel: string | null
  canGoNext: boolean
  /** The last page is only reachable when the total is exact. */
  canGoLast: boolean
  /** Also shown on an empty page past a lower bound, so there is a way back. */
  showNavigation: boolean
}

export function resolvedPagination({
  page, pageSize, alertsOnPage, total, totalExact,
}: ResolvedPaginationInput): ResolvedPaginationState {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const startIdx = (page - 1) * pageSize
  const endIdx = startIdx + alertsOnPage
  return {
    totalPages,
    countLabel: total > 0 && alertsOnPage > 0
      ? `${startIdx + 1}–${endIdx} of ${total}${totalExact ? '' : '+'}`
      : null,
    canGoNext: page < totalPages,
    canGoLast: totalExact && page < totalPages,
    showNavigation: total > 0 || page > 1,
  }
}
