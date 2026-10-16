package svc

import (
	"database/sql"
	"fmt"
	"sync"
	"time"

	"github.com/doug-martin/goqu/v9"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// CleanupService is a service that cleans up stale data and deals with data inconsistencies
type CleanupService interface {
	// Active returns whether the service is running
	Active() bool
	// Resume the service after a Shutdown. Unlike Run, it doesn't kick the cleaners off right away, but only lets each
	// of them run once its interval has elapsed
	Resume() error
	// Run the service
	Run() error
	// Shutdown the service
	Shutdown()
}

// NewCleanupService instantiates and returns a new CleanupService
func NewCleanupService(db *persistence.Database) CleanupService {
	cs := &cleanupService{db: db, stop: make(chan bool, 1)}
	cs.cl = []*cleaner{
		newCleaner("expired auth sessions", "Removed %d expired auth sessions", time.Hour, cs.cleanupExpiredAuthSessions),
		newCleaner("expired tokens", "Removed %d expired tokens", time.Hour, cs.cleanupExpiredTokens),
		newCleaner("expired user sessions", "Removed %d expired user sessions", util.OneDay, cs.cleanupExpiredUserSessions),
		newCleaner("expired plugin store entries", "Removed %d expired plugin store entries", time.Hour, cs.cleanupExpiredPluginStoreEntries),
		newCleaner("stale page views", "Removed %d stale page views", util.OneDay, cs.cleanupStalePageViews),
		newCleaner("stale webhook deliveries", "Removed %d stale webhook deliveries", util.OneDay, cs.cleanupStaleWebhookDeliveries),
		newCleaner("domain comment count", "Updated comment count in %d domains", 12*time.Hour, cs.updateDomainCommentCounts),
		newCleaner("domain page comment count", "Updated comment count in %d domain pages", 12*time.Hour, cs.updateDomainPageCommentCounts),
		newBatchCleaner("stale audit entries", "Removed %d stale audit entries", 12*time.Hour, auditCleanupBatchSize, cs.cleanupStaleAuditEntries),
	}
	return cs
}

// auditCleanupBatchSize is the maximum number of audit entries deleted by a single statement
const auditCleanupBatchSize = 10_000

//----------------------------------------------------------------------------------------------------------------------

// newCleaner instantiates and returns a new cleaner
func newCleaner(title, logFmt string, interval time.Duration, proc func() persistence.Executable) *cleaner {
	return &cleaner{
		title:    title,
		logFmt:   logFmt,
		interval: interval,
		proc:     proc,
		stop:     make(chan bool, 1),
	}
}

// cleaner describes a cleanup routine
type cleaner struct {
	title    string                        // Routine title
	logFmt   string                        // Log line format, using %d as a placeholder for the number of rows affected by the Executable
	interval time.Duration                 // Sleep interval between consecutive runs
	proc     func() persistence.Executable // Cleanup procedure, which returns an Executable to execute
	batch    int64                         // Maximum number of rows the Executable affects, which makes a run repeat it while it affects that many; 0 for no limit
	stop     chan bool                     // Cleaner stop signal
}

// String returns a string representation of this instance
func (c *cleaner) String() string {
	if c == nil {
		return "*cleaner[nil]"
	}
	return fmt.Sprintf("*cleaner[title=%q]", c.title)
}

// newBatchCleaner instantiates and returns a new cleaner whose procedure affects at most batch rows at a time, so that a
// run repeats it for as long as it affects that many. The procedure is given the batch size as its limit
func newBatchCleaner(title, logFmt string, interval time.Duration, batch uint, proc func(limit uint) persistence.Executable) *cleaner {
	c := newCleaner(title, logFmt, interval, func() persistence.Executable { return proc(batch) })
	c.batch = int64(batch)
	return c
}

// run the cleaner routine, returning the total number of rows affected
func (c *cleaner) run() (total int64, err error) {
	for {
		var res sql.Result
		var i int64
		if res, err = c.proc().Executor().Exec(); err != nil {
			logger.Errorf("cleanupService.runCleaner/Exec[%s]: %v", c, err)
			break
		} else if i, err = res.RowsAffected(); err != nil {
			logger.Errorf("cleanupService.runCleaner/RowsAffected[%s]: %v", c, err)
			break
		}
		total += i

		// A full batch may have more rows after it, unless the cleaner is being stopped. The stop signal is only looked
		// at, and left for runCleaner() to act on
		if c.batch <= 0 || i < c.batch || len(c.stop) > 0 {
			break
		}
	}
	if total > 0 {
		logger.Infof(c.logFmt, total)
	}
	return
}

//----------------------------------------------------------------------------------------------------------------------

// cleanupService is a blueprint CleanupService implementation
type cleanupService struct {
	dbTxAware
	cl     []*cleaner     // List of available cleaners
	stop   chan bool      // Service stop signal
	wg     sync.WaitGroup // Wait group for shutting down the cleaners and their startup routine
	active bool           // Whether the service is running
}

func (svc *cleanupService) Active() bool {
	return svc.active
}

func (svc *cleanupService) Resume() error {
	logger.Debugf("cleanupService.Resume()")
	return svc.run(true)
}

func (svc *cleanupService) Run() error {
	logger.Debugf("cleanupService.Run()")
	return svc.run(false)
}

func (svc *cleanupService) Shutdown() {
	logger.Debugf("cleanupService.Shutdown()")
	if !svc.active {
		return
	}
	svc.active = false

	// Interrupt cleaner startup, if it's running
	svc.stop <- true

	// Stop all cleaners
	for _, c := range svc.cl {
		logger.Debugf("Stopping cleaner: %s", c.title)
		c.stop <- true
	}
	svc.wg.Wait()
}

// cleanupExpiredAuthSessions removes all expired auth sessions from the database
func (svc *cleanupService) cleanupExpiredAuthSessions() persistence.Executable {
	return svc.dbx().Delete("cm_auth_sessions").Where(goqu.I("ts_expires").Lt(time.Now().UTC()))
}

// cleanupExpiredTokens removes all expired tokens from the database
func (svc *cleanupService) cleanupExpiredTokens() persistence.Executable {
	return svc.dbx().Delete("cm_tokens").Where(goqu.I("ts_expires").Lt(time.Now().UTC()))
}

// cleanupExpiredUserSessions removes all expired user sessions from the database
func (svc *cleanupService) cleanupExpiredUserSessions() persistence.Executable {
	return svc.dbx().Delete("cm_user_sessions").Where(goqu.I("ts_expires").Lt(time.Now().UTC()))
}

// cleanupExpiredPluginStoreEntries removes expired entries of the plugin key-value stores from the database. The
// stores themselves are left alone: an empty store is still a store its plugin asked for
func (svc *cleanupService) cleanupExpiredPluginStoreEntries() persistence.Executable {
	return svc.dbx().Delete("cm_plugin_store_data").
		Where(goqu.C("ts_expires").IsNotNull(), goqu.C("ts_expires").Lt(time.Now().UTC()))
}

// cleanupStalePageViews removes stale page view stats from the database
func (svc *cleanupService) cleanupStalePageViews() persistence.Executable {
	// Retain pageviews for a day longer than max. number of days to account for date changes
	retainFor := util.OneDay * time.Duration(config.ServerConfig.Stats.MaxDays+1)
	return svc.dbx().Delete("cm_domain_page_views").
		Where(goqu.I("ts_created").Lt(time.Now().UTC().Add(-retainFor)))
}

// cleanupStaleWebhookDeliveries removes finished webhook deliveries that have outlived the configured retention
func (svc *cleanupService) cleanupStaleWebhookDeliveries() persistence.Executable {
	retainFor := util.OneDay * time.Duration(config.ServerConfig.Webhooks.LogRetentionDays)
	return svc.dbx().Delete("cm_webhook_deliveries").
		Where(
			goqu.C("status").In(data.WebhookTerminalDeliveryStatuses),
			goqu.I("ts_created").Lt(time.Now().UTC().Add(-retainFor)))
}

// cleanupStaleAuditEntries removes up to limit audit entries that have outlived the retention period. It runs even when
// the audit log is disabled, so that the entries recorded before still go in time
func (svc *cleanupService) cleanupStaleAuditEntries(limit uint) persistence.Executable {
	return stmtDeleteStaleAuditEntries(svc.dbx(), time.Now().UTC().Add(-util.AuditRetention), limit)
}

// countedCommentsFilter returns a filter matching the comments that count towards the domain/page comment counts,
// namely the approved, non-deleted ones. Mirrors data.Comment.IsCounted()
func countedCommentsFilter(alias string) goqu.Expression {
	return goqu.And(
		goqu.T(alias).Col("is_pending").IsFalse(),
		goqu.T(alias).Col("is_approved").IsTrue(),
		goqu.T(alias).Col("is_deleted").IsFalse())
}

// updateDomainCommentCounts ensures the number of comments for each domain is correct
func (svc *cleanupService) updateDomainCommentCounts() persistence.Executable {
	qCnt := svc.dbx().
		From(goqu.T("cm_comments").As("c")).
		Select(goqu.COUNT("*")).
		Join(goqu.T("cm_domain_pages").As("dp"), goqu.On(goqu.Ex{"dp.id": goqu.I("c.page_id")})).
		Where(countedCommentsFilter("c"), goqu.Ex{"dp.domain_id": goqu.I("cm_domains.id")})
	return svc.dbx().Update("cm_domains").
		Set(goqu.Record{"count_comments": qCnt}).
		Where(goqu.C("count_comments").Neq(qCnt))
}

// updateDomainPageCommentCounts ensures the number of comments for each domain page is correct
func (svc *cleanupService) updateDomainPageCommentCounts() persistence.Executable {
	qCnt := svc.dbx().
		From(goqu.T("cm_comments").As("c")).
		Select(goqu.COUNT("*")).
		Where(countedCommentsFilter("c"), goqu.Ex{"c.page_id": goqu.I("cm_domain_pages.id")})
	return svc.dbx().Update("cm_domain_pages").
		Set(goqu.Record{"count_comments": qCnt}).
		Where(goqu.C("count_comments").Neq(qCnt))
}

// runCleaner runs the given cleaner in an endless loop, sleeping between the runs. If delay is true, the very first
// run is preceded by a sleep, too
func (svc *cleanupService) runCleaner(c *cleaner, delay bool) {
	defer svc.wg.Done()
	for {
		// Run the cleaner, ignoring any errors
		if delay {
			delay = false
		} else {
			_, _ = c.run()
		}

		select {
		// Pause for the given duration
		case <-time.After(c.interval):
			break
		// Interrupt the cleaner loop whenever a stop signal arrives
		case <-c.stop:
			logger.Debugf("Stopped cleaner: %s", c.title)
			return
		}
	}
}

// run starts all cleaners, optionally postponing their first run, and returns
func (svc *cleanupService) run(delay bool) error {
	// Recreate the stop channels: the service can be restarted after a shutdown, and a signal left over from its
	// previous incarnation would stop the new one right away. Reassigning them is safe here because Shutdown() has
	// waited for every routine reading them to exit
	svc.stop = make(chan bool, 1)
	for _, c := range svc.cl {
		c.stop = make(chan bool, 1)
	}

	svc.active = true
	svc.wg.Add(1)
	go svc.startCleaners(delay)
	return nil
}

// startCleaners starts all cleaner routines
func (svc *cleanupService) startCleaners(delay bool) {
	defer svc.wg.Done()
	logger.Info("Starting up cleaners")
	for _, c := range svc.cl {
		logger.Debugf("Starting cleaner: %s", c.title)

		// Register the cleaner in the wait group before starting it, otherwise Shutdown() could get past its Wait()
		// while the routine is still coming up
		svc.wg.Add(1)
		go svc.runCleaner(c, delay)

		// Space the processes out a bit
		select {
		case <-time.After(time.Second):
			break
		case <-svc.stop:
			logger.Info("Cleaner startup interrupted")
			return
		}
	}
}
