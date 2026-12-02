// ── Alert ────────────────────────────────────────────────────────────────────

export interface AlertStatus {
  inhibitedBy: string[]
  silencedBy: string[]
  state: 'active' | 'suppressed' | 'unprocessed' | 'resolved'
}

export interface Receiver {
  name: string
}

export interface EnrichedAlert {
  fingerprint: string
  status: AlertStatus
  labels: Record<string, string>
  annotations: Record<string, string>
  startsAt: string
  endsAt: string
  updatedAt: string
  generatorURL: string
  receivers: Receiver[]
  clusterName: string
  alertmanagerUrl: string
  activeClaim?: Claim
  /** HA member names (host:port) that reported this fingerprint in the last poll. Absent for single-member clusters. */
  seenOn?: string[]
}

// ── Silence ──────────────────────────────────────────────────────────────────

export interface SilenceMatcher {
  isEqual: boolean
  isRegex: boolean
  name: string
  value: string
}

export interface SilenceStatus {
  state: 'active' | 'pending' | 'expired'
}

export interface Silence {
  id: string
  matchers: SilenceMatcher[]
  startsAt: string
  endsAt: string
  createdBy: string
  comment: string
  status: SilenceStatus
  updatedAt: string
  clusterName: string
  alertmanagerUrl: string
}

export interface SilenceTemplate {
  id: string
  name: string
  matchers: SilenceMatcher[]
  reason: string
  createdAt: string
}

// ── History ──────────────────────────────────────────────────────────────────

export type AlertEventStatus = 'firing' | 'suppressed' | 'expired' | 'resolved'

export interface AlertEvent {
  id: number
  fingerprint: string
  clusterName: string
  alertmanagerUrl: string
  status: AlertEventStatus
  startsAt: string
  endsAt: string | null
  annotations: string
  recordedAt: string
}

export interface AlertTimelineEntry {
  source: 'alert' | 'claim' | 'silence'
  sourceId: number
  recordedAt: string
  who: string
  action: string
  comment?: string
  silenceId?: string
}

export interface AlertStats {
  fingerprint: string
  alertname: string
  clusterName: string
  firstSeenAt: string
  lastSeenAt: string
  lastFiredAt?: string
  lastResolvedAt?: string
  occurrenceCount: number
}

export type HeatmapRange = '24h' | '7d' | '30d'

export interface AlertHeatmapResponse {
  range: HeatmapRange
  firingStarts: string[]
}

// ── Comment ──────────────────────────────────────────────────────────────────

export interface Comment {
  id: number
  fingerprint: string
  clusterName?: string
  eventId?: number
  userId?: string
  authorName: string
  body: string
  createdAt: string
}

export interface CommentsPage {
  comments: Comment[]
  total: number
}

// ── Claim ────────────────────────────────────────────────────────────────────

export type ClaimReleaseReason = 'manual' | 'resolved' | 'reclaimed'

export interface Claim {
  id: number
  fingerprint: string
  clusterName: string
  eventId?: number
  claimedBy: string
  claimedAt: string
  note?: string
  releasedAt?: string
  releasedBy?: string
  releaseReason?: ClaimReleaseReason
}

// ── Cluster ──────────────────────────────────────────────────────────────────

export interface ClusterInfo {
  name: string
  alertmanagerUrl: string
  prometheusUrl: string
  healthy: boolean
  alertCount: number
  /** Last successful alert fetch for this cluster; absent while none has succeeded yet. */
  lastSuccessfulPollAt?: string
  /** True when the data is older than max(3 × poll interval, 60 s): last known state, not live. */
  stale: boolean
  /** Per-member health for HA clusters. Absent for single-member clusters. */
  members?: MemberInfo[]
}

export interface MemberInfo {
  name: string
  url: string
  healthy: boolean
}

// ── AlertGroup ───────────────────────────────────────────────────────────────

export interface AlertGroup {
  alertname: string
  severity: string
  alerts: EnrichedAlert[]
  count: number
}

export interface ResolvedAlertsPage {
  alerts: EnrichedAlert[]
  /** Exact when totalExact; otherwise a lower bound (a filtered read stopped counting early). */
  total: number
  totalExact: boolean
  /** A filtered read hit its time budget before filling the page; older matches may be missing. */
  searchLimited: boolean
  invalidMatchers: number[]
}

// ── Filter / UI ───────────────────────────────────────────────────────────────

export type LabelMatcherOperator = '=' | '!=' | '=~' | '!~' | '>' | '<'

export interface LabelMatcher {
  id: string
  name: string
  operator: LabelMatcherOperator
  value: string
}

// ── Silence Events ────────────────────────────────────────────────────────────

export interface SilenceEvent {
  id: number
  fingerprint: string
  silenceId: string
  clusterName: string
  action: 'created' | 'updated' | 'deleted'
  performedBy: string
  comment: string
  recordedAt: string
}

// ── Auth ─────────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string
  username: string
  email?: string
  role: 'user' | 'admin'
  provider: 'internal' | 'oidc'
  /** SSO only, and only when JARVIS_OIDC_GROUPS_CLAIM is set: the ID-token claim the groups come from. */
  groupsClaim?: string
  /** SSO only, only with `groupsClaim`: the groups the IdP reported at the last login (may be empty). */
  groups?: string[]
  /** SSO only, only with `groupsClaim`: time of that login (RFC 3339) — the groups are as fresh as this. */
  lastLoginAt?: string
}

export interface ProviderInfo {
  mode: 'none' | 'internal' | 'oidc'
  loginUrl: string
  setupRequired?: boolean
  /** True while setup is open and the server has JARVIS_SETUP_TOKEN set. */
  setupTokenRequired?: boolean
  authMode?: 'none' | 'write_protect' | 'full_protect'
  runbookBaseUrl?: string
}

export interface AdminUser {
  id: string
  username: string
  email: string | null
  role: 'user' | 'admin'
  provider: 'internal' | 'oidc'
  createdAt: string
  lastLoginAt: string | null
}

// ── Global settings (admin-settings foundation, RBAC label-scoped-access
// plan Phase 0) ─────────────────────────────────────────────────────────────

/** GET /api/v1/admin/settings — the currently registered sections. Phase 0
    registers none, so this is empty until a later phase (e.g. "access")
    registers a section. */
export interface GlobalSettingSections {
  sections: string[]
}

/** GET/PUT /api/v1/admin/settings/:section. `value` is opaque JSON whose
    shape is owned by whichever section registered it — this backend package
    never interprets it. */
export interface GlobalSetting {
  section: string
  value: unknown
  updatedAt?: string
  updatedBy?: string
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** Server response of GET /api/v1/settings. Both maps are sparse — only keys
    that were explicitly set are present. */
export interface SettingsResponse {
  user: Record<string, unknown> | null
  global: Record<string, unknown>
}

// ── WebSocket Events ──────────────────────────────────────────────────────────

export interface WSEvent<T = unknown> {
  type: string
  payload: T
}

export interface AlertsUpdatePayload {
  alerts: EnrichedAlert[]
}

export interface ClaimSetPayload {
  fingerprint: string
  clusterName: string
  claim: Claim
}

export interface ClaimReleasedPayload {
  fingerprint: string
  clusterName: string
  releasedBy: string
}

export interface CommentCounts {
  counts: Record<string, number> // key "<cluster>::<fingerprint>"; alerts without comments are absent
}

export interface CommentAddedPayload {
  fingerprint: string
  comment: Comment
}

// `silences_update` carries an empty payload — a pure invalidation signal;
// the frontend refetches /api/v1/silences (see useWebSocket).
