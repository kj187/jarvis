import { describe, expect, it } from 'vitest'
import { resolvedPagination } from './resolvedPagination'

describe('resolvedPagination', () => {
  it('shows exact totals with a reachable last page', () => {
    expect(resolvedPagination({ page: 2, pageSize: 25, alertsOnPage: 25, total: 61, totalExact: true })).toEqual({
      totalPages: 3,
      countLabel: '26–50 of 61',
      canGoNext: true,
      canGoLast: true,
      showNavigation: true,
    })
  })

  it('marks a lower-bound total and hides the unknown last page', () => {
    expect(resolvedPagination({ page: 1, pageSize: 25, alertsOnPage: 25, total: 26, totalExact: false })).toEqual({
      totalPages: 2,
      countLabel: '1–25 of 26+',
      canGoNext: true,
      canGoLast: false,
      showNavigation: true,
    })
  })

  it('stops on the last known page of a lower-bound total', () => {
    const state = resolvedPagination({ page: 2, pageSize: 25, alertsOnPage: 1, total: 26, totalExact: false })
    expect(state.canGoNext).toBe(false)
    expect(state.countLabel).toBe('26–26 of 26+')
  })

  it('has no count label without results', () => {
    expect(resolvedPagination({ page: 1, pageSize: 25, alertsOnPage: 0, total: 0, totalExact: false }).countLabel).toBeNull()
  })

  it('keeps a way back from an empty page past a search-limited lower bound', () => {
    expect(resolvedPagination({ page: 3, pageSize: 25, alertsOnPage: 0, total: 0, totalExact: false })).toEqual({
      totalPages: 1,
      countLabel: null,
      canGoNext: false,
      canGoLast: false,
      showNavigation: true,
    })
  })

  it('hides navigation on an empty first page', () => {
    expect(resolvedPagination({ page: 1, pageSize: 25, alertsOnPage: 0, total: 0, totalExact: true }).showNavigation).toBe(false)
  })
})
