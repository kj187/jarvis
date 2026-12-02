import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChartPie, Loader2, Maximize2, Search, X, Siren, BellOff, CheckCircle2, History } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Tooltip } from '@/components/ui/tooltip'
import { useResolvedBufferWindow } from '@/hooks/useResolvedBufferWindow'
import { ViewToggle } from './ViewToggle'
import { AlertsOverviewModal } from './AlertsOverviewModal'
import { MatcherChipsBar } from '@/components/layout/MatcherChipsBar'
import { SavedFiltersMenu } from './SavedFiltersMenu'
import { useAlerts, useResolvedAlertDetail, useResolvedAlertsPage } from '@/hooks/useAlerts'
import { useSilences } from '@/hooks/useSilences'
import { useUIStore, isDetailTab } from '@/store/uiStore'
import { useSettingsStore } from '@/store/useSettingsStore'
import { useAuthStore } from '@/store/authStore'
import { AlertCardGrid } from './AlertCardGrid'
import { GroupingControl } from './GroupingControl'
import { AlertListView } from './AlertListView'
import { AlertDetailPanel } from './AlertDetailPanel'
import { DataStatusBanners } from './DataStatusBanners'
import { matchesAlertSearch, matchesLabelMatchers, matchesStateFilter } from '@/lib/alertUtils'
import { findDefaultSavedFilter, hasAlertViewParams } from '@/lib/savedFilters'
import { FILTER_PARAM, LEGACY_MATCHERS_PARAM, formatMatchers, readUrlMatchers } from '@/lib/filterUrl'
import { parseAlertSelectionKey } from '@/lib/alertSelection'
import type { EnrichedAlert } from '@/types'

const CARD_GROUPING_KEY = 'jarvis-alert-card-grouping-enabled'

function loadCardGroupingEnabled(): boolean {
  try {
    const stored = window.localStorage.getItem(CARD_GROUPING_KEY)
    if (stored === 'false') return false
  } catch {
    // ignore malformed local storage value
  }
  return true
}

// ── URL state sync ────────────────────────────────────────────────────────────

function useURLState() {
  const {
    viewMode,
    filters,
    selectedFingerprint,
    detailTab,
    setFilter,
    setSelectedFingerprint,
    setDetailTab,
    setLabelMatchers,
  } = useUIStore()
  const hasHydrated = useRef(false)

  // Hydrate from URL on first mount
  useEffect(() => {
    if (hasHydrated.current) return
    hasHydrated.current = true
    const search = window.location.search
    const params = new URLSearchParams(search)
    setFilter('state', params.get('state') ?? 'active')
    const q = params.get('q')
    if (q) setFilter('search', q)
    const alert = params.get('alert')
    if (alert) {
      setSelectedFingerprint(alert)
      // After setSelectedFingerprint — it resets detailTab to 'details'.
      const tab = params.get('tab')
      if (isDetailTab(tab)) setDetailTab(tab)
    }
    const urlMatchers = readUrlMatchers(params)
    if (urlMatchers) {
      setLabelMatchers(urlMatchers)
    } else if (!hasAlertViewParams(search)) {
      // No state/q/filter/alert in the URL at all — the URL is not
      // authoritative for anything, so apply the saved filter marked as
      // default, if any (replaces whatever localStorage restored).
      const def = findDefaultSavedFilter(useSettingsStore.getState().savedFilters)
      if (def) setLabelMatchers(def.matchers)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Write URL on changes
  useEffect(() => {
    // Preserve URL state owned by other shell components (for example the
    // Settings sheet) while replacing only the alert-page parameters.
    const params = new URLSearchParams(window.location.search)
    ;['state', 'q', FILTER_PARAM, LEGACY_MATCHERS_PARAM, 'alert', 'tab'].forEach((key) => params.delete(key))
    if (filters.state) params.set('state', filters.state)
    if (filters.search) params.set('q', filters.search)
    if (filters.labelMatchers.length > 0) {
      params.set(FILTER_PARAM, formatMatchers(filters.labelMatchers))
    }
    if (selectedFingerprint) {
      params.set('alert', selectedFingerprint)
      if (detailTab !== 'details') params.set('tab', detailTab)
    }
    const qs = params.toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`,
    )
  }, [viewMode, filters, selectedFingerprint, detailTab])
}

// ── AlertsPage ────────────────────────────────────────────────────────────────

export function AlertsPage() {
  useURLState()

  const providerInfo = useAuthStore((s) => s.providerInfo)
  const {
    viewMode,
    filters,
    selectedFingerprint,
    setSelectedFingerprint,
    addLabelMatcher,
    setFilter,
    setViewMode,
    activeViewMode,
    setActiveViewMode,
    isFullscreen,
    setIsFullscreen,
  } = useUIStore()
  const isResolvedMode = filters.state === 'resolved'
  const isSuppressedMode = filters.state === 'suppressed'
  const isActiveMode = !isResolvedMode && !isSuppressedMode

  const { data: liveData, isLoading: liveLoading, isError: liveError, refetch: retryLive } = useAlerts()
  const liveAlerts = liveData ?? []
  const resolvedPageSize = useSettingsStore((s) => s.resolvedPageSize)
  const updateSettings = useSettingsStore((s) => s.update)
  const showRecentlyResolved = useSettingsStore((s) => s.showRecentlyResolved)
  const bufferWindow = useResolvedBufferWindow()
  // Buffer entries (state resolved) only ever join the Active tab, and only on request.
  const includeResolved = showRecentlyResolved && filters.state === 'active'
  const [debouncedSearch, setDebouncedSearch] = useState(filters.search)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(filters.search), 300)
    return () => window.clearTimeout(timer)
  }, [filters.search])
  const resolvedMatchers = filters.labelMatchers.map(({ name, operator, value }) => ({ name, operator, value }))
  const resolvedSignature = JSON.stringify({ search: debouncedSearch, matchers: resolvedMatchers, pageSize: resolvedPageSize })
  const [resolvedNavigation, setResolvedNavigation] = useState({ page: 1, signature: resolvedSignature })
  const resolvedPage = resolvedNavigation.signature === resolvedSignature ? resolvedNavigation.page : 1
  const resolvedQuery = useResolvedAlertsPage({
    limit: resolvedPageSize,
    offset: (resolvedPage - 1) * resolvedPageSize,
    search: debouncedSearch || undefined,
    matchers: resolvedMatchers,
  }, isResolvedMode)
  const {
    data: resolvedResult,
    isPending: resolvedLoading,
    isFetching: resolvedFetching,
    isPlaceholderData: resolvedPageTransition,
    isError: resolvedError,
    refetch: retryResolved,
  } = resolvedQuery
  const resolvedAlerts = resolvedResult?.alerts ?? []
  const resolvedTotal = resolvedResult?.total ?? 0
  const resolvedTotalExact = resolvedResult?.totalExact ?? true
  const resolvedSearchLimited = Boolean(resolvedResult?.searchLimited)
  const displayedResolvedPage = resolvedResult
    ? Math.floor(resolvedResult.requestedOffset / resolvedPageSize) + 1
    : resolvedPage
  const resolvedTotalPages = Math.max(1, Math.ceil(resolvedTotal / resolvedPageSize))
  // Only an exact total proves a page past the end; a lower bound does not.
  const resolvedPageInvalid = Boolean(
    resolvedResult && resolvedTotalExact && !resolvedPageTransition && displayedResolvedPage > resolvedTotalPages,
  )
  const correctedResolvedSignature = useRef<string | null>(null)
  const [resolvedHistoryChangedSignature, setResolvedHistoryChangedSignature] = useState<string | null>(null)
  const resolvedHistoryChanged = resolvedPageInvalid && resolvedHistoryChangedSignature === resolvedSignature
  const { data: silences = [] } = useSilences()
  const queryClient = useQueryClient()
  const wasResolvedMode = useRef(isResolvedMode)

  useEffect(() => {
    if (wasResolvedMode.current && !isResolvedMode) {
      void queryClient.cancelQueries({ queryKey: ['alerts-resolved-page'] })
    }
    wasResolvedMode.current = isResolvedMode
  }, [isResolvedMode, queryClient])

  useEffect(() => {
    if (!resolvedPageInvalid) return
    if (correctedResolvedSignature.current === resolvedSignature) {
      const timer = window.setTimeout(() => setResolvedHistoryChangedSignature(resolvedSignature), 0)
      return () => window.clearTimeout(timer)
    }
    correctedResolvedSignature.current = resolvedSignature
    const timer = window.setTimeout(() => {
      setResolvedNavigation({ page: resolvedTotalPages, signature: resolvedSignature })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [resolvedPageInvalid, resolvedSignature, resolvedTotalPages])

  const alerts = isResolvedMode ? resolvedAlerts : liveAlerts
  const isLoading = isResolvedMode ? resolvedLoading : liveLoading

  // Search panel — auto-open when URL contains a search param
  const [searchOpen, setSearchOpen] = useState(() => Boolean(filters.search))
  const [cardGroupingEnabled, setCardGroupingEnabled] = useState(loadCardGroupingEnabled)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])


  function toggleSearch() {
    if (searchOpen) {
      setFilter('search', '')
      setSearchOpen(false)
    } else {
      setSearchOpen(true)
    }
  }

  function toggleCardGrouping(enabled: boolean) {
    setCardGroupingEnabled(enabled)
    try {
      window.localStorage.setItem(CARD_GROUPING_KEY, String(enabled))
    } catch {
      // ignore write errors
    }
  }

  const [hintVisible, setHintVisible] = useState(false)

  useEffect(() => {
    if (!isFullscreen) { setHintVisible(false); return }
    setHintVisible(true)
    const t = setTimeout(() => setHintVisible(false), 2500)
    return () => clearTimeout(t)
  }, [isFullscreen])

  useEffect(() => {
    if (!isFullscreen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setIsFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isFullscreen, setIsFullscreen])

  // Filter alerts
  const filtered: EnrichedAlert[] = isResolvedMode ? alerts : alerts.filter((alert) => {
    if (!matchesAlertSearch(alert, filters.search)) return false

    if (!isResolvedMode && !matchesStateFilter(alert, filters.state, silences, includeResolved)) return false

    if (!matchesLabelMatchers(alert, filters.labelMatchers)) return false

    return true
  })

  const selectedFromLoaded = (() => {
    if (!selectedFingerprint) return null
    const selected = parseAlertSelectionKey(selectedFingerprint)
    if (selected.clusterName) {
      return filtered.find((a) => a.fingerprint === selected.fingerprint && a.clusterName === selected.clusterName) ??
        alerts.find((a) => a.fingerprint === selected.fingerprint && a.clusterName === selected.clusterName) ??
        null
    }
    return filtered.find((a) => a.fingerprint === selected.fingerprint) ??
      alerts.find((a) => a.fingerprint === selected.fingerprint) ??
      null
  })()
  const selectedIdentity = selectedFingerprint ? parseAlertSelectionKey(selectedFingerprint) : null
  const resolvedDetailQuery = useResolvedAlertDetail(
    selectedIdentity?.fingerprint ?? '', selectedIdentity?.clusterName,
    isResolvedMode && Boolean(selectedFingerprint) && !selectedFromLoaded,
  )
  const selectedAlert = selectedFromLoaded ?? resolvedDetailQuery.data?.alerts[0] ?? null
  const showsCardGrid = viewMode === 'card' && !isResolvedMode
  const canToggleGrouping = !isResolvedMode

  return (
    <div className={`flex flex-col gap-4${isFullscreen ? ' pt-4' : ''}`}>
      {/* Sub-header: filter inputs + active chips + view controls */}
      {!isFullscreen && (
          <div data-testid="alerts-toolbar" className="flex items-center gap-2 px-4 flex-wrap">
            {/* Saved filters quick-select/manage menu */}
            <SavedFiltersMenu />

            {/* Active matcher chips + inline add */}
            <MatcherChipsBar allowAdd invalidMatcherIndices={isResolvedMode ? resolvedResult?.invalidMatchers : undefined} showResolvedRE2Hint={isResolvedMode} />

            {/* Right controls */}
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <button
                onClick={() => setOverviewOpen(true)}
                className="cursor-pointer flex h-7 w-7 items-center justify-center rounded-control border border-border text-muted-foreground hover:text-foreground hover:bg-accent/40"
                title="Alerts overview"
                aria-label="Open alerts overview"
              >
                <ChartPie className="h-3.5 w-3.5" />
              </button>
              {!isResolvedMode && (
                <ViewToggle value={viewMode} onChange={(mode) => { setViewMode(mode); setActiveViewMode(mode) }} />
              )}
              {canToggleGrouping && (
                <GroupingControl
                  alerts={liveAlerts}
                  enabled={cardGroupingEnabled}
                  onToggleEnabled={toggleCardGrouping}
                />
              )}
              {filters.state === 'active' && (
                <Tooltip content={`${showRecentlyResolved ? 'Hide' : 'Show'} recently resolved alerts${bufferWindow ? ` (kept for ${bufferWindow})` : ''}`} side="bottom">
                  <button
                    type="button"
                    aria-pressed={showRecentlyResolved}
                    aria-label="Show recently resolved alerts"
                    onClick={() => updateSettings({ showRecentlyResolved: !showRecentlyResolved })}
                    className={`cursor-pointer flex h-7 w-7 items-center justify-center rounded-control border border-border transition-colors ${
                      showRecentlyResolved
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground hover:text-foreground hover:bg-accent/40'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              )}
              <div className="flex items-center rounded-control border border-border overflow-hidden">
                <button
                  onClick={() => { setFilter('state', 'active'); setViewMode(activeViewMode) }}
                  className={`cursor-pointer flex items-center gap-1.5 h-7 text-xs font-medium transition-colors ${
                    isActiveMode ? 'px-2.5 bg-accent text-foreground' : 'px-2 text-muted-foreground hover:text-foreground'
                  }`}
                  title="Active"
                >
                  <Siren className="h-3 w-3 shrink-0" />
                  {isActiveMode && 'Active'}
                </button>
                <button
                  onClick={() => { setFilter('state', 'suppressed'); setViewMode(activeViewMode) }}
                  className={`cursor-pointer flex items-center gap-1.5 h-7 text-xs font-medium transition-colors ${
                    isSuppressedMode ? 'px-2.5 bg-accent text-foreground' : 'px-2 text-muted-foreground hover:text-foreground'
                  }`}
                  title="Suppressed"
                >
                  <BellOff className="h-3 w-3 shrink-0" />
                  {isSuppressedMode && 'Suppressed'}
                </button>
                <Tooltip content={`Resolved alerts (history).${bufferWindow ? ` Alerts that resolved recently also stay in the Active view for ${bufferWindow} when 'Recently resolved' is on.` : ''}`} side="bottom" wrapperClassName="flex">
                  <button
                    aria-label="Resolved"
                    onClick={() => { if (!isResolvedMode) setActiveViewMode(viewMode); setFilter('state', 'resolved'); setViewMode('list') }}
                    className={`cursor-pointer flex items-center gap-1.5 h-7 text-xs font-medium transition-colors ${
                      isResolvedMode ? 'px-2.5 bg-accent text-foreground' : 'px-2 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    {isResolvedMode && 'Resolved'}
                  </button>
                </Tooltip>
              </div>
              {searchOpen ? (
                <div className="flex items-center rounded-control border border-control overflow-hidden bg-input h-7">
                  <Search className="ml-2 h-3 w-3 text-muted-foreground shrink-0 pointer-events-none" />
                  <Input
                    ref={searchInputRef}
                    value={filters.search}
                    onChange={(e) => setFilter('search', e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setFilter('search', '')
                        setSearchOpen(false)
                      }
                    }}
                    placeholder="Search alerts…"
                    className="h-full w-44 text-xs border-0 bg-transparent shadow-none focus-visible:ring-0 px-2"
                    aria-label="Search alerts"
                  />
                  <button
                    onClick={toggleSearch}
                    className="cursor-pointer h-full px-2 flex items-center text-muted-foreground hover:text-foreground transition-colors"
                    aria-label="Close search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center rounded-control border border-border overflow-hidden">
                  <button
                    onClick={toggleSearch}
                    className="cursor-pointer h-7 w-7 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                    title="Search"
                    aria-label="Toggle search"
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              <div className="flex items-center rounded-control border border-border overflow-hidden">
                <button
                  onClick={() => setIsFullscreen(true)}
                  className="cursor-pointer h-7 w-7 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                  title="Fullscreen (ESC to exit)"
                  aria-label="Enter fullscreen"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
      )}

      {/* ESC hint */}
      {isFullscreen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center pointer-events-none select-none transition-opacity duration-700 ${hintVisible ? 'opacity-100' : 'opacity-0'}`}
          style={{ backdropFilter: hintVisible ? 'blur(2px)' : undefined }}
        >
          <div className="px-12 py-8 rounded-overlay shadow-2xl bg-foreground/95 text-background text-xl font-semibold flex items-center gap-4 border border-border">
            Press
            <kbd className="px-4 py-2 rounded-surface bg-background/25 font-mono text-lg leading-none">ESC</kbd>
            to exit fullscreen
          </div>
        </div>
      )}

      {!isResolvedMode && (
        <DataStatusBanners refreshFailed={liveError && liveData !== undefined} onRetry={() => void retryLive()} />
      )}

      {/* Content */}
      {!isResolvedMode && liveError && liveData === undefined ? (
        <div className="flex items-center gap-3 px-4 text-sm text-destructive" role="alert" data-testid="live-load-failed">
          <span>Could not load alerts. This is not an empty list; the alert data is unavailable.</span>
          <button
            type="button"
            className="cursor-pointer rounded-control border border-border px-2 py-1 text-xs text-foreground hover:bg-accent"
            onClick={() => void retryLive()}
          >
            Retry
          </button>
        </div>
      ) : isResolvedMode && resolvedError && resolvedAlerts.length === 0 ? (
        <div className="flex items-center gap-3 px-4 text-sm text-destructive" role="alert">
          <span>Failed to load resolved alerts.</span>
          <button
            type="button"
            className="cursor-pointer rounded-control border border-border px-2 py-1 text-xs text-foreground hover:bg-accent"
            onClick={() => void retryResolved()}
          >
            Retry
          </button>
        </div>
      ) : isLoading ? (
        <div
          className="flex items-center gap-2 px-4 text-sm text-muted-foreground"
          role="status"
          data-testid={isResolvedMode ? 'resolved-loading' : undefined}
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading…
        </div>
      ) : showsCardGrid ? (
        <div className="px-4">
          <AlertCardGrid
            alerts={filtered}
            silences={silences}
            onSelectAlert={setSelectedFingerprint}
            selectedFingerprint={selectedFingerprint}
            groupingEnabled={cardGroupingEnabled}
          />
        </div>
      ) : (
        <div className="px-4">
          <AlertListView
            alerts={filtered}
            silences={silences}
            onSelectAlert={setSelectedFingerprint}
            selectedFingerprint={selectedFingerprint}
            stateFilter={filters.state}
            resolvedMode={isResolvedMode}
            groupingEnabled={cardGroupingEnabled}
            resolvedPagination={isResolvedMode ? {
              page: displayedResolvedPage,
              pageSize: resolvedPageSize,
              total: resolvedTotal,
              totalExact: resolvedTotalExact,
              isFetching: resolvedFetching || resolvedPageTransition,
              onPageChange: (page) => setResolvedNavigation({ page, signature: resolvedSignature }),
              onPageSizeChange: (size) => updateSettings({ resolvedPageSize: size }),
            } : undefined}
          />
        </div>
      )}

      {isResolvedMode && resolvedError && resolvedAlerts.length > 0 && (
        <div className="flex items-center gap-3 px-4 text-xs text-destructive" role="alert">
          <span>Could not refresh resolved alerts. Showing the previous result.</span>
          <button
            type="button"
            className="cursor-pointer rounded-control border border-border px-2 py-1 text-foreground hover:bg-accent"
            onClick={() => void retryResolved()}
          >
            Retry
          </button>
        </div>
      )}

      {isResolvedMode && resolvedSearchLimited && (
        <div className="px-4 text-sm text-muted-foreground" role="status" data-testid="resolved-search-limited">
          Search stopped early to stay responsive — older matching alerts may be missing. Narrow the filters to search further back.
        </div>
      )}

      {isResolvedMode && resolvedHistoryChanged && (
        <div className="px-4 text-sm text-muted-foreground" role="status">
          History changed while this page was loading. Choose another page or refresh.
        </div>
      )}

      {isResolvedMode && selectedFingerprint && !selectedFromLoaded && resolvedDetailQuery.isPending && (
        <div className="flex items-center gap-2 px-4 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading resolved alert…
        </div>
      )}
      {isResolvedMode && selectedFingerprint && !selectedFromLoaded && resolvedDetailQuery.isError && (
        <div className="flex items-center gap-3 px-4 text-sm text-destructive" role="alert">
          <span>Failed to load the resolved alert.</span>
          <button
            type="button"
            className="cursor-pointer rounded-control border border-border px-2 py-1 text-xs text-foreground hover:bg-accent"
            onClick={() => void resolvedDetailQuery.refetch()}
          >
            Retry
          </button>
        </div>
      )}
      {isResolvedMode && selectedFingerprint && !selectedFromLoaded && resolvedDetailQuery.isSuccess && !selectedAlert && (
        <div className="px-4 text-sm text-muted-foreground" role="status">Alert is no longer resolved.</div>
      )}

      {/* Detail panel */}
      <AlertDetailPanel
        alert={selectedAlert}
        onClose={() => setSelectedFingerprint(null)}
        onAddLabelMatcher={addLabelMatcher}
        runbookBaseUrl={providerInfo?.runbookBaseUrl}
        silences={silences}
        onSelectAlert={setSelectedFingerprint}
      />

      <AlertsOverviewModal
        open={overviewOpen}
        onClose={() => setOverviewOpen(false)}
        resolvedAlerts={resolvedAlerts}
        resolvedLoading={resolvedLoading}
      />
    </div>
  )
}
