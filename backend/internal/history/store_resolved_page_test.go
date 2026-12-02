package history

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/kj187/jarvis/backend/internal/alertfilter"
	"github.com/kj187/jarvis/backend/internal/models"
)

func seedResolvedPageAlert(t *testing.T, store *Store, fp, cluster, severity string, recordedAt time.Time) {
	t.Helper()
	if err := store.UpsertFingerprint(fp, "PageAlert", cluster, map[string]string{
		"alertname": "PageAlert", "severity": severity, "instance": "node-" + fp,
	}); err != nil {
		t.Fatalf("UpsertFingerprint: %v", err)
	}
	if _, err := store.exec(context.Background(), `
		INSERT INTO alert_events
			(fingerprint, cluster_name, alertmanager_url, status, starts_at, annotations, recorded_at)
		VALUES (?, ?, 'http://am', 'resolved', ?, ?, ?)
	`, fp, cluster, recordedAt.Add(-time.Hour), `{"summary":"`+fp+`"}`, recordedAt); err != nil {
		t.Fatalf("insert resolved event: %v", err)
	}
}

func TestGetResolvedPage_StablePagesAndTotal(t *testing.T) {
	rec, _ := newTestRecorder(t)
	now := time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC)
	for i := 1; i <= 60; i++ {
		seedResolvedPageAlert(t, rec.store, fmt.Sprintf("%016x", i), "cluster-a", "critical", now)
	}

	first, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 25})
	if err != nil {
		t.Fatalf("first page: %v", err)
	}
	second, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 25, Offset: 25})
	if err != nil {
		t.Fatalf("second page: %v", err)
	}
	third, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 25, Offset: 50})
	if err != nil {
		t.Fatalf("third page: %v", err)
	}
	if first.Total != 60 || second.Total != 60 || third.Total != 60 {
		t.Fatalf("totals = %d/%d/%d, want 60", first.Total, second.Total, third.Total)
	}
	if len(first.Alerts) != 25 || len(second.Alerts) != 25 || len(third.Alerts) != 10 {
		t.Fatalf("page lengths = %d/%d/%d, want 25/25/10", len(first.Alerts), len(second.Alerts), len(third.Alerts))
	}
	seen := make(map[string]bool)
	for _, page := range [][]models.EnrichedAlert{first.Alerts, second.Alerts, third.Alerts} {
		for _, alert := range page {
			if seen[alert.Fingerprint] {
				t.Fatalf("duplicate fingerprint %s", alert.Fingerprint)
			}
			seen[alert.Fingerprint] = true
		}
	}
	if first.Alerts[0].Fingerprint != fmt.Sprintf("%016x", 60) || third.Alerts[9].Fingerprint != fmt.Sprintf("%016x", 1) {
		t.Fatalf("event-ID order endpoints = %s/%s", first.Alerts[0].Fingerprint, third.Alerts[9].Fingerprint)
	}
}

func TestGetResolvedPage_FilteredSinglePass(t *testing.T) {
	rec, _ := newTestRecorder(t)
	now := time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC)
	seedResolvedPageAlert(t, rec.store, "0000000000000101", "cluster-a", "critical", now)
	seedResolvedPageAlert(t, rec.store, "0000000000000102", "cluster-a", "warning", now.Add(-time.Second))
	seedResolvedPageAlert(t, rec.store, "0000000000000103", "cluster-b", "critical", now.Add(-2*time.Second))

	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 10, Cluster: "cluster-a", Severity: "critical", Search: "instance",
		Matchers: []alertfilter.Matcher{{Name: "@cluster", Operator: "=", Value: "cluster-a"}},
	})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	if page.Total != 1 || len(page.Alerts) != 1 || page.Alerts[0].Fingerprint != "0000000000000101" {
		t.Fatalf("page = %#v", page)
	}
	if page.InvalidMatchers == nil {
		t.Fatal("invalidMatchers = nil, want []")
	}
}

func TestGetResolvedPage_InvalidRegexReported(t *testing.T) {
	rec, _ := newTestRecorder(t)
	seedResolvedPageAlert(t, rec.store, "0000000000000201", "cluster-a", "critical", time.Now().UTC())
	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit:    10,
		Matchers: []alertfilter.Matcher{{Name: "instance", Operator: "=~", Value: "("}},
	})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	if page.Total != 0 || len(page.InvalidMatchers) != 1 || page.InvalidMatchers[0] != 0 {
		t.Fatalf("page = %#v", page)
	}
}

func TestGetResolvedPage_OffsetPastEndAndFingerprintDetail(t *testing.T) {
	rec, _ := newTestRecorder(t)
	now := time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC)
	seedResolvedPageAlert(t, rec.store, "0000000000000301", "cluster-b", "critical", now)
	seedResolvedPageAlert(t, rec.store, "0000000000000301", "cluster-a", "critical", now.Add(-time.Second))

	pastEnd, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 10, Offset: 20})
	if err != nil {
		t.Fatalf("past-end page: %v", err)
	}
	if pastEnd.Total != 2 || len(pastEnd.Alerts) != 0 {
		t.Fatalf("past-end page = %#v", pastEnd)
	}

	detail, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 1, Fingerprint: "0000000000000301",
	})
	if err != nil {
		t.Fatalf("fingerprint detail: %v", err)
	}
	if detail.Total != 1 || len(detail.Alerts) != 1 || detail.Alerts[0].ClusterName != "cluster-b" {
		t.Fatalf("bare fingerprint detail = %#v", detail)
	}

	clusterDetail, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 1, Fingerprint: "0000000000000301", Cluster: "cluster-a",
	})
	if err != nil {
		t.Fatalf("cluster fingerprint detail: %v", err)
	}
	if clusterDetail.Total != 1 || len(clusterDetail.Alerts) != 1 || clusterDetail.Alerts[0].ClusterName != "cluster-a" {
		t.Fatalf("cluster fingerprint detail = %#v", clusterDetail)
	}

	notFound, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 1, Fingerprint: "ffffffffffffffff",
	})
	if err != nil {
		t.Fatalf("missing fingerprint detail: %v", err)
	}
	if notFound.Total != 0 || len(notFound.Alerts) != 0 || notFound.InvalidMatchers == nil {
		t.Fatalf("missing fingerprint detail = %#v", notFound)
	}
}

func TestGetResolvedPage_ExcludesRefired(t *testing.T) {
	rec, _ := newTestRecorder(t)
	now := time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC)
	seedResolvedPageAlert(t, rec.store, "0000000000000401", "cluster-a", "critical", now.Add(-time.Minute))
	if _, err := rec.store.exec(context.Background(), `
		INSERT INTO alert_events
			(fingerprint, cluster_name, alertmanager_url, status, starts_at, recorded_at)
		VALUES (?, 'cluster-a', 'http://am', 'firing', ?, ?)
	`, "0000000000000401", now, now); err != nil {
		t.Fatalf("insert refire: %v", err)
	}
	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 10})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	if page.Total != 0 || len(page.Alerts) != 0 {
		t.Fatalf("refired page = %#v", page)
	}
}

func TestGetResolvedPage_Postgres(t *testing.T) {
	store := newTestPostgresStores(t, 1)[0]
	now := time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC)
	for i := 1; i <= 30; i++ {
		seedResolvedPageAlert(t, store, fmt.Sprintf("%016x", i), "cluster-a", []string{"critical", "warning"}[i%2], now)
	}

	page, err := store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 25})
	if err != nil {
		t.Fatalf("PostgreSQL fast page: %v", err)
	}
	if page.Total != 30 || len(page.Alerts) != 25 || page.Alerts[0].Fingerprint != fmt.Sprintf("%016x", 30) {
		t.Fatalf("PostgreSQL fast page = total %d len %d first %q", page.Total, len(page.Alerts), page.Alerts[0].Fingerprint)
	}

	filtered, err := store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 10, Severity: "critical", Matchers: []alertfilter.Matcher{{Name: "@cluster", Operator: "=", Value: "cluster-a"}},
	})
	if err != nil {
		t.Fatalf("PostgreSQL filtered page: %v", err)
	}
	if filtered.Total != 15 || len(filtered.Alerts) != 10 {
		t.Fatalf("PostgreSQL filtered page = total %d len %d", filtered.Total, len(filtered.Alerts))
	}
}

func TestResolvedPage_PostgresTransactionIsReadOnlyRepeatableRead(t *testing.T) {
	store := newTestPostgresStores(t, 1)[0]
	tx, err := store.beginResolvedPageRead(context.Background())
	if err != nil {
		t.Fatalf("beginResolvedPageRead: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	var isolation string
	var readOnly string
	if err := tx.QueryRowContext(context.Background(), `SHOW transaction_isolation`).Scan(&isolation); err != nil {
		t.Fatalf("read transaction_isolation: %v", err)
	}
	if err := tx.QueryRowContext(context.Background(), `SHOW transaction_read_only`).Scan(&readOnly); err != nil {
		t.Fatalf("read transaction_read_only: %v", err)
	}
	if isolation != "repeatable read" || readOnly != "on" {
		t.Fatalf("transaction = isolation %q read_only %q", isolation, readOnly)
	}
}

func TestGetResolvedPage_CancelReleasesSQLiteConnection(t *testing.T) {
	rec, _ := newTestRecorder(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := rec.store.GetResolvedPage(ctx, ResolvedPageQuery{Limit: 10})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("GetResolvedPage error = %v, want context.Canceled", err)
	}
	reuseCtx, reuseCancel := context.WithTimeout(context.Background(), time.Second)
	defer reuseCancel()
	if _, err := rec.store.exec(reuseCtx, `SELECT 1`); err != nil {
		t.Fatalf("reuse SQLite connection after cancellation: %v", err)
	}
}

func withResolvedScanChunkSize(t *testing.T, size int) {
	t.Helper()
	previous := resolvedScanChunkSize
	resolvedScanChunkSize = size
	t.Cleanup(func() { resolvedScanChunkSize = previous })
}

// seedResolvedTiedPage seeds 60 resolved alerts in blocks of ten that share a
// recorded_at, so chunk boundaries fall inside a timestamp tie.
func seedResolvedTiedPage(t *testing.T, store *Store) {
	t.Helper()
	seedResolvedTiedPageAt(t, store, time.Date(2026, 9, 17, 10, 0, 0, 0, time.UTC))
}

func seedResolvedTiedPageAt(t *testing.T, store *Store, now time.Time) {
	t.Helper()
	for i := 1; i <= 60; i++ {
		seedResolvedPageAlert(t, store, fmt.Sprintf("%016x", i), "cluster-a",
			[]string{"critical", "warning"}[i%2], now.Add(time.Duration(i/10)*time.Second))
	}
}

func assertFilteredChunksMatchFastPath(t *testing.T, store *Store) {
	t.Helper()
	unfiltered, err := store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 100})
	if err != nil {
		t.Fatalf("unfiltered page: %v", err)
	}
	// "warning" keeps every other row; the search keeps all of them, so a
	// cursor row that is skipped or repeated at a chunk boundary shows up
	// whatever its severity.
	for _, filter := range []struct {
		name  string
		query ResolvedPageQuery
		keep  func(models.EnrichedAlert) bool
	}{
		{"severity", ResolvedPageQuery{Severity: "warning"}, func(a models.EnrichedAlert) bool { return a.Labels["severity"] == "warning" }},
		{"search", ResolvedPageQuery{Search: "PageAlert"}, func(models.EnrichedAlert) bool { return true }},
	} {
		want := make([]string, 0, 60)
		for _, alert := range unfiltered.Alerts {
			if filter.keep(alert) {
				want = append(want, alert.Fingerprint)
			}
		}
		got := make([]string, 0, 60)
		for offset := 0; offset < len(want)+10; offset += 10 {
			query := filter.query
			query.Limit, query.Offset, query.CountBudget, query.ScanBudget = 10, offset, time.Hour, time.Hour
			page, err := store.GetResolvedPage(context.Background(), query)
			if err != nil {
				t.Fatalf("%s page at %d: %v", filter.name, offset, err)
			}
			if page.Total != int64(len(want)) || !page.TotalExact || page.SearchLimited {
				t.Fatalf("%s page at %d: total %d exact %v limited %v, want %d/true/false",
					filter.name, offset, page.Total, page.TotalExact, page.SearchLimited, len(want))
			}
			for _, alert := range page.Alerts {
				got = append(got, alert.Fingerprint)
			}
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("%s: chunked filtered order\n got %v\nwant %v", filter.name, got, want)
		}
	}
}

func TestGetResolvedPage_FilteredChunksKeepOrderAcrossTies(t *testing.T) {
	withResolvedScanChunkSize(t, 7)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPage(t, rec.store)
	assertFilteredChunksMatchFastPath(t, rec.store)
}

func TestGetResolvedPage_FilteredChunksKeepOrderAcrossTies_Postgres(t *testing.T) {
	withResolvedScanChunkSize(t, 7)
	store := newTestPostgresStores(t, 1)[0]
	seedResolvedTiedPage(t, store)
	assertFilteredChunksMatchFastPath(t, store)
}

func TestGetResolvedPage_UnfilteredTotalIsExact(t *testing.T) {
	rec, _ := newTestRecorder(t)
	seedResolvedPageAlert(t, rec.store, "0000000000000301", "cluster-a", "critical", time.Now().UTC())
	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{Limit: 10})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	if page.Total != 1 || !page.TotalExact || page.SearchLimited {
		t.Fatalf("page = total %d exact %v limited %v", page.Total, page.TotalExact, page.SearchLimited)
	}
}

func TestGetResolvedPage_FilteredStopsCountingOnceNextPageIsKnown(t *testing.T) {
	withResolvedScanChunkSize(t, 5)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPage(t, rec.store)

	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit: 10, Search: "PageAlert", CountBudget: time.Nanosecond, ScanBudget: time.Hour,
	})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	// Chunks of five: the third chunk is the first to prove an eleventh match.
	if page.Total != 15 || page.TotalExact || page.SearchLimited || len(page.Alerts) != 10 {
		t.Fatalf("page = total %d exact %v limited %v len %d, want 15/false/false/10",
			page.Total, page.TotalExact, page.SearchLimited, len(page.Alerts))
	}
}

func TestGetResolvedPage_FilteredScanBudgetReturnsPartialResult(t *testing.T) {
	withResolvedScanChunkSize(t, 5)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPage(t, rec.store)

	page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
		Limit:       10,
		Matchers:    []alertfilter.Matcher{{Name: "instance", Operator: "=", Value: "node-0000000000000001"}},
		CountBudget: time.Nanosecond,
		ScanBudget:  time.Nanosecond,
	})
	if err != nil {
		t.Fatalf("GetResolvedPage: %v", err)
	}
	if page.Total != 0 || page.TotalExact || !page.SearchLimited || len(page.Alerts) != 0 {
		t.Fatalf("page = total %d exact %v limited %v len %d, want 0/false/true/0",
			page.Total, page.TotalExact, page.SearchLimited, len(page.Alerts))
	}
}

// Production writes time.Now().UTC() with nanoseconds; the keyset cursor must
// round-trip such a recorded_at exactly or a tie straddling a chunk boundary
// is skipped or repeated.
func TestGetResolvedPage_FilteredChunksKeepOrderAcrossSubSecondTies(t *testing.T) {
	withResolvedScanChunkSize(t, 7)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPageAt(t, rec.store, time.Date(2026, 9, 17, 10, 0, 0, 123456789, time.UTC))
	assertFilteredChunksMatchFastPath(t, rec.store)
}

func TestGetResolvedPage_FilteredChunksKeepOrderAcrossSubSecondTies_Postgres(t *testing.T) {
	withResolvedScanChunkSize(t, 7)
	store := newTestPostgresStores(t, 1)[0]
	seedResolvedTiedPageAt(t, store, time.Date(2026, 9, 17, 10, 0, 0, 123456789, time.UTC))
	assertFilteredChunksMatchFastPath(t, store)
}

func TestGetResolvedPage_FilteredCancelReleasesSQLiteConnection(t *testing.T) {
	withResolvedScanChunkSize(t, 5)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPage(t, rec.store)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := rec.store.GetResolvedPage(ctx, ResolvedPageQuery{Limit: 10, Search: "PageAlert"})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("filtered GetResolvedPage error = %v, want context.Canceled", err)
	}
	reuseCtx, reuseCancel := context.WithTimeout(context.Background(), time.Second)
	defer reuseCancel()
	if _, err := rec.store.exec(reuseCtx, `SELECT 1`); err != nil {
		t.Fatalf("reuse SQLite connection after cancellation: %v", err)
	}
}

func TestGetResolvedPage_FilteredScanBudgetPartialAndPastEndPages(t *testing.T) {
	withResolvedScanChunkSize(t, 5)
	rec, _ := newTestRecorder(t)
	seedResolvedTiedPage(t, rec.store)

	for _, tc := range []struct {
		name    string
		offset  int
		wantLen int
	}{
		{name: "partial first page", offset: 0, wantLen: 5},
		{name: "offset past the matches found so far", offset: 20, wantLen: 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page, err := rec.store.GetResolvedPage(context.Background(), ResolvedPageQuery{
				Limit: 10, Offset: tc.offset, Search: "PageAlert",
				CountBudget: time.Nanosecond, ScanBudget: time.Nanosecond,
			})
			if err != nil {
				t.Fatalf("GetResolvedPage: %v", err)
			}
			if page.Total != 5 || page.TotalExact || !page.SearchLimited || len(page.Alerts) != tc.wantLen {
				t.Fatalf("page = total %d exact %v limited %v len %d, want 5/false/true/%d",
					page.Total, page.TotalExact, page.SearchLimited, len(page.Alerts), tc.wantLen)
			}
		})
	}
}
