package svc

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/doug-martin/goqu/v9/exp"
	"github.com/google/uuid"
	xintf "gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/intf"
	"gitlab.com/comentario/comentario/internal/persistence"
)

// Services is a global service serviceManager interface
var Services ServiceManager = newServiceManager()

// WebAvatarRequest is an avatar request for fetching avatars from the web
type WebAvatarRequest struct {
	UserID    uuid.UUID // ID of the user to fetch an avatar for
	AvatarURL string    // URL of the avatar image
	IsCustom  bool      // Whether the avatar is customised by the user
}

// GravatarRequest is an avatar request tailored to the Gravatar service
type GravatarRequest struct {
	UserID    uuid.UUID // ID of the user to fetch an avatar for
	UserEmail string    // User's email
}

// ServiceManager provides high-level service management routines
type ServiceManager interface {
	// CreateTx creates and returns a new database transaction
	CreateTx() (*persistence.DatabaseTx, error)
	// DBVersion returns the current database version string
	DBVersion() string
	// E2eRecreateDBSchema recreates the DB schema and fills it with the provided seed data (only used for e2e testing)
	E2eRecreateDBSchema(seedSQL string) error
	// Go runs the given function in the background, as a task using the database. E2eRecreateDBSchema waits for such
	// tasks to finish before recreating the schema
	Go(f func())
	// Initialise performs necessary initialisation of the services
	Initialise()
	// Run starts background services
	Run()
	// SetVersionService updates the stored instance of VersionService (used in tests)
	SetVersionService(v intf.VersionService)
	// Shutdown performs necessary teardown of the services
	Shutdown()

	// AuditService returns an instance of AuditService recording the host's own entries
	AuditService(tx *persistence.DatabaseTx) AuditService
	// AuthService returns an instance of AuthService
	AuthService(tx *persistence.DatabaseTx) AuthService
	// AuthSessionService returns an instance of AuthSessionService
	AuthSessionService(tx *persistence.DatabaseTx) AuthSessionService
	// AvatarService returns an instance of AvatarService
	AvatarService(tx *persistence.DatabaseTx) AvatarService
	// CaptchaService returns the CaptchaService singleton
	CaptchaService() CaptchaService
	// CommentService returns an instance of CommentService
	CommentService(tx *persistence.DatabaseTx) CommentService
	// DomainAttrStore returns an instance of a generic domain AttrStore
	DomainAttrStore(tx *persistence.DatabaseTx) xintf.AttrStore
	// DomainConfigService returns an instance of DomainConfigService
	DomainConfigService(tx *persistence.DatabaseTx) DomainConfigService
	// DomainExtensionRegistry returns the DomainExtensionRegistry singleton
	DomainExtensionRegistry() DomainExtensionRegistry
	// DomainService returns an instance of DomainService
	DomainService(tx *persistence.DatabaseTx) DomainService
	// DynConfigService returns an instance of DynConfigService
	DynConfigService() DynConfigService
	// GravatarProcessor returns an instance of Gravatar avatar processor
	GravatarProcessor() AvatarProcessor[*GravatarRequest]
	// I18nService returns an instance of I18nService
	I18nService() I18nService
	// ImportExportService returns an instance of ImportExportService
	ImportExportService(tx *persistence.DatabaseTx) ImportExportService
	// KVStore returns the named key-value store, optionally scoped to a plugin with the given ID; if no store by that
	// name exists yet, it will be created on first write. tx is the transaction the store's operations run in, nil if
	// the database doesn't support transactions, in which case they run on the database itself. defaultTTL is the
	// store's default lifetime
	KVStore(tx *persistence.DatabaseTx, pluginID, name string, defaultTTL time.Duration) xintf.KVStore
	// MailService returns an instance of MailService
	MailService() MailService
	// PageService returns an instance of PageService
	PageService(tx *persistence.DatabaseTx) PageService
	// PageTitleFetcher returns an instance of PageTitleFetcher
	PageTitleFetcher() PageTitleFetcher
	// PerlustrationService returns an instance of PerlustrationService
	PerlustrationService() PerlustrationService
	// PluginAuditLog returns the audit log recording entries on behalf of the plugin with the given ID, in the given
	// optional transaction (nil when there's none)
	PluginAuditLog(tx *persistence.DatabaseTx, pluginID string) xintf.AuditLog
	// PluginManager returns an instance of PluginManager
	PluginManager() PluginManager
	// StartOfDay returns an expression for truncating the given datetime database table column to the start of day
	StartOfDay(col string) exp.LiteralExpression
	// StatsService returns an instance of StatsService
	StatsService(tx *persistence.DatabaseTx) StatsService
	// TokenService returns an instance of TokenService
	TokenService(tx *persistence.DatabaseTx) TokenService
	// UserAttrStore returns an instance of a generic user AttrStore
	UserAttrStore(tx *persistence.DatabaseTx) xintf.AttrStore
	// UserService returns an instance of UserService
	UserService(tx *persistence.DatabaseTx) UserService
	// VersionService returns an instance of VersionService
	VersionService() intf.VersionService
	// WebAvatarProcessor returns an instance of a web avatar processor
	WebAvatarProcessor() AvatarProcessor[*WebAvatarRequest]
	// WebSocketsService returns an instance of WebSocketsService
	WebSocketsService() WebSocketsService
	// WebhookDispatcher returns an instance of WebhookDispatcher
	WebhookDispatcher() WebhookDispatcher
	// WebhookService returns an instance of WebhookService
	WebhookService(tx *persistence.DatabaseTx) WebhookService
	// WithTx executes the given function in the context of a newly-created transaction (passed to the function)
	WithTx(func(tx *persistence.DatabaseTx) error) error
	// WithTxEx is like WithTx, but takes a function that returns a *exmodels.Error instead of error
	WithTxEx(func(tx *persistence.DatabaseTx) *exmodels.Error) *exmodels.Error
}

//----------------------------------------------------------------------------------------------------------------------

// dbTxAware is a database implementation of persistence.Tx
type dbTxAware struct {
	tx *persistence.DatabaseTx // Optional transaction
	db *persistence.Database   // Connected database instance
}

// dbx returns a database executor to be used with database statements and queries: the transaction, if set, otherwise
// the database itself
func (d *dbTxAware) dbx() persistence.DBX {
	if d.tx != nil {
		return d.tx
	}
	if d.db == nil {
		panic("dbTxAware.dbx: db not assigned")
	}
	return d.db
}

//----------------------------------------------------------------------------------------------------------------------

type serviceManager struct {
	inited        bool
	db            *persistence.Database              // Connected database instance
	audThrottle   *auditThrottle                     // Audit throttle singleton
	captchaSvc    *captchaService                    // CAPTCHA service singleton
	webAvatarProc AvatarProcessor[*WebAvatarRequest] // Instance of a web avatar processor
	gravatarProc  AvatarProcessor[*GravatarRequest]  // Instance of a Gravatar processor
	ptf           *pageTitleFetcher                  // Instance of a PageTitleFetcher (lazy-inited)
	ptfMu         sync.Mutex                         // Mutex for ptf
	bgWG          sync.WaitGroup                     // Wait group for the background DB tasks and page title requests
	cleanSvc      CleanupService                     // Cleanup service singleton
	domCfgCache   *domainConfigCache                 // Domain config cache singleton
	domExtReg     *domainExtensionRegistry           // Domain extension registry singleton
	dynCfgSvc     DynConfigService                   // Dynamic config service singleton
	i18nSvc       I18nService                        // I18n service singleton
	mailSvc       MailService                        // Mail service singleton
	perlSvc       PerlustrationService               // Perlustration service singleton
	plugMgr       PluginManager                      // Plugin manager singleton
	verSvc        intf.VersionService                // Version service singleton
	wsSvc         WebSocketsService                  // WebSockets service singleton
	whDisp        *webhookDispatcher                 // Webhook dispatcher singleton
	domainAttrs   *attrStore                         // Cached domain attribute store singleton
	userAttrs     *attrStore                         // Cached user attribute store singleton
}

func newServiceManager() *serviceManager {
	sm := &serviceManager{
		captchaSvc:  newCaptchaService(),
		domCfgCache: newDomainConfigCache(),
		domExtReg:   newDomainExtensionRegistry(),
		i18nSvc:     newI18nService(),
		mailSvc:     newMailService(),
		perlSvc:     &perlustrationService{},
		plugMgr:     newPluginManager(),
		verSvc:      &versionService{},
		wsSvc:       newWebSocketsService(),
		whDisp:      newWebhookDispatcher(),
		domainAttrs: newAttrStore("domain", "cm_domain_attrs", "domain_id", false),
		userAttrs:   newAttrStore("user", "cm_user_attrs", "user_id", true),
	}
	sm.audThrottle = newAuditThrottle(sm.auditThrottleRecord)
	sm.gravatarProc = newAvatarProcessor(func(req *GravatarRequest) error {
		return sm.AvatarService(nil).SetFromGravatar(&req.UserID, req.UserEmail, false)
	})
	sm.webAvatarProc = newAvatarProcessor(func(req *WebAvatarRequest) error {
		return sm.AvatarService(nil).DownloadAndUpdateByUserID(&req.UserID, req.AvatarURL, req.IsCustom)
	})
	return sm
}

func (m *serviceManager) GravatarProcessor() AvatarProcessor[*GravatarRequest] {
	return m.gravatarProc
}

func (m *serviceManager) AuditService(tx *persistence.DatabaseTx) AuditService {
	return &auditService{tx: tx, db: m.db, throttle: m.audThrottle}
}

func (m *serviceManager) AuthService(tx *persistence.DatabaseTx) AuthService {
	return &authService{tx: tx, db: m.db}
}

func (m *serviceManager) AuthSessionService(tx *persistence.DatabaseTx) AuthSessionService {
	return &authSessionService{tx: tx, db: m.db}
}

func (m *serviceManager) AvatarService(tx *persistence.DatabaseTx) AvatarService {
	return &avatarService{tx: tx, db: m.db}
}

func (m *serviceManager) CaptchaService() CaptchaService {
	return m.captchaSvc
}

func (m *serviceManager) CommentService(tx *persistence.DatabaseTx) CommentService {
	return &commentService{tx: tx, db: m.db}
}

func (m *serviceManager) CreateTx() (*persistence.DatabaseTx, error) {
	return m.db.Begin()
}

func (m *serviceManager) DBVersion() string {
	return m.db.Version()
}

func (m *serviceManager) DomainAttrStore(tx *persistence.DatabaseTx) xintf.AttrStore {
	return newTxAttrStore(m.domainAttrs, tx, m.db)
}

func (m *serviceManager) DomainConfigService(tx *persistence.DatabaseTx) DomainConfigService {
	return newDomainConfigService(m.domCfgCache, tx, m.db)
}

func (m *serviceManager) DomainExtensionRegistry() DomainExtensionRegistry {
	return m.domExtReg
}

func (m *serviceManager) DomainService(tx *persistence.DatabaseTx) DomainService {
	return &domainService{tx: tx, db: m.db}
}

func (m *serviceManager) DynConfigService() DynConfigService {
	return m.dynCfgSvc
}

func (m *serviceManager) E2eRecreateDBSchema(seedSQL string) (retErr error) {
	logger.Debug("serviceManager.E2eRecreateDBSchema(...)")

	// Make sure the services are initialised
	if !m.inited {
		logger.Fatal("ServiceManager is not initialised")
	}

	// Quiesce the background services for the duration: they poll the database on their own routines, and would
	// otherwise either trip over their tables vanishing or hold row locks that stall the schema drop
	restartDispatcher := m.whDisp.Active()
	if restartDispatcher {
		m.whDisp.Shutdown()
	}
	restartCleanup := m.cleanSvc != nil && m.cleanSvc.Active()
	if restartCleanup {
		m.cleanSvc.Shutdown()
	}

	// Bring the background services back up whatever the outcome: a failed reset must not leave them stopped for the
	// rest of the run, the next one may well succeed. The cleaners are resumed rather than run: a regular start has each
	// of them clean up right away, which would remove the deliberately expired rows the seed puts in place
	defer func() {
		if restartDispatcher {
			if err := m.whDisp.Run(m.db); err != nil {
				retErr = errors.Join(retErr, err)
			}
		}
		if restartCleanup {
			if err := m.cleanSvc.Resume(); err != nil {
				retErr = errors.Join(retErr, err)
			}
		}
	}()

	// Wait for the background database tasks to finish, such as those started by the request preceding the reset: one
	// still running would otherwise write to the database while it's being swapped. On SQLite that breaks the
	// recreation itself, as the database file is deleted and created anew. Queued page title requests are dropped
	// rather than waited for, as the pages they're for are about to vanish; the one being processed is waited for
	m.ptfMu.Lock()
	if m.ptf != nil {
		m.ptf.clear()
	}
	m.ptfMu.Unlock()
	m.bgWG.Wait()

	// Drop and recreate the current schema
	if err := m.db.RecreateSchema(); err != nil {
		return err
	}

	// Install DB migrations and the seed
	if err := m.db.Migrate(seedSQL); err != nil {
		return err
	}

	// Run post-init tasks
	return m.postDBInit()
}

func (m *serviceManager) Go(f func()) {
	m.bgWG.Go(f)
}

func (m *serviceManager) I18nService() I18nService {
	if !m.i18nSvc.Inited() {
		panic("serviceManager: I18nService hasn't been initialised yet")
	}
	return m.i18nSvc
}

func (m *serviceManager) ImportExportService(tx *persistence.DatabaseTx) ImportExportService {
	return &importExportService{tx: tx, db: m.db}
}

func (m *serviceManager) Initialise() {
	logger.Debug("serviceManager.Initialise()")

	// Make sure init isn't called twice
	if m.inited {
		logger.Fatal("ServiceManager is already initialised")
	}
	m.inited = true

	// Init i18n
	var err error
	if err = m.i18nSvc.Init(); err != nil {
		logger.Fatalf("Failed to initialise i18n: %v", err)
	}

	// Init dynamic config
	if err = initDefaultDynConfig("", config.ServerConfig.DynCfgDefaults); err != nil {
		logger.Fatalf("Failed to initialise dynamic config defaults: %v", err)
	}

	// Init content scanners
	if err = m.perlSvc.Init(m.domExtReg); err != nil {
		logger.Fatalf("Failed to initialise comment scanners: %v", err)
	}

	// Init CAPTCHA providers
	if err = m.captchaSvc.Init(m.domExtReg); err != nil {
		logger.Fatalf("Failed to initialise CAPTCHA providers: %v", err)
	}

	// Initiate a DB connection
	if m.db, err = persistence.InitDB(); err != nil {
		logger.Fatalf("Failed to connect to database: %v", err)
	}

	// Without transactions, an audit log entry can't be kept or discarded along with the action it records
	if !config.ServerConfig.NoAudit && !m.db.SupportsTx() {
		logger.Warning("Database is used without transactions, so the audit log is best-effort")
	}

	// Run post-init tasks
	if err := m.postDBInit(); err != nil {
		logger.Fatalf("Post-DB-init tasks failed: %v", err)
	}

	// Activate the plugin manager, if there are any plugins
	if m.plugMgr.Active() {
		if err := m.WithTx(func(tx *persistence.DatabaseTx) error { return m.plugMgr.Activate(m.db, tx) }); err != nil {
			logger.Fatalf("Failed to activate plugin manager: %v", err)
		}
	}
}

func (m *serviceManager) KVStore(tx *persistence.DatabaseTx, pluginID, name string, defaultTTL time.Duration) xintf.KVStore {
	return newKVStore(tx, m.db, pluginID, name, defaultTTL)
}

func (m *serviceManager) MailService() MailService {
	return m.mailSvc
}

func (m *serviceManager) PageService(tx *persistence.DatabaseTx) PageService {
	return &pageService{tx: tx, db: m.db}
}

func (m *serviceManager) PageTitleFetcher() PageTitleFetcher {
	m.ptfMu.Lock()
	defer m.ptfMu.Unlock()
	if m.ptf == nil {
		m.ptf = newPageTitleFetcher(&m.bgWG, func(domain *data.Domain, page *data.DomainPage) {
			// We intentionally run this in a non-transactional context, since it's a background operation
			_, _ = m.PageService(nil).FetchUpdatePageTitle(domain, page)
		})
	}
	return m.ptf
}

func (m *serviceManager) PerlustrationService() PerlustrationService {
	return m.perlSvc
}

func (m *serviceManager) PluginAuditLog(tx *persistence.DatabaseTx, pluginID string) xintf.AuditLog {
	return newPluginAuditLog(&auditService{tx: tx, db: m.db, pluginID: pluginID})
}

func (m *serviceManager) PluginManager() PluginManager {
	return m.plugMgr
}

func (m *serviceManager) Run() {
	// Start summarising throttled audit entries, if the audit log is enabled
	if !config.ServerConfig.NoAudit {
		m.audThrottle.run()
	}

	// Start the cleanup service
	m.cleanSvc = NewCleanupService(m.db)
	if err := m.cleanSvc.Run(); err != nil {
		logger.Fatalf("Failed to run cleanup service: %v", err)
	}

	// Start the websockets service, if enabled
	if config.ServerConfig.LiveUpdate.Disable {
		logger.Info("Live update is disabled")
	} else {
		logger.Info("Live update is enabled, starting WebSockets service")
		if err := m.wsSvc.Run(); err != nil {
			logger.Fatalf("Failed to start websockets service: %v", err)
		}
	}

	// Start the webhook dispatcher, if enabled
	if config.ServerConfig.Webhooks.Disable {
		logger.Info("Webhooks are disabled")
	} else {
		logger.Info("Webhooks are enabled, starting the webhook dispatcher")
		if err := m.whDisp.Run(m.db); err != nil {
			logger.Fatalf("Failed to start webhook dispatcher: %v", err)
		}
	}
}

func (m *serviceManager) Shutdown() {
	logger.Debug("serviceManager.Shutdown()")

	// Make sure the services are initialised
	if !m.inited {
		return
	}

	// Shut down the services
	m.whDisp.Shutdown()
	m.wsSvc.Shutdown()
	m.cleanSvc.Shutdown()
	m.audThrottle.shutdown()
	_ = m.WithTx(func(tx *persistence.DatabaseTx) error { return m.plugMgr.Shutdown(m.db, tx) })

	// Teardown the database
	_ = m.db.Shutdown()
	m.db = nil
	m.inited = false
}

func (m *serviceManager) StartOfDay(col string) exp.LiteralExpression {
	return m.db.StartOfDay(col)
}

func (m *serviceManager) StatsService(tx *persistence.DatabaseTx) StatsService {
	return &statsService{tx: tx, db: m.db}
}

func (m *serviceManager) TokenService(tx *persistence.DatabaseTx) TokenService {
	return &tokenService{tx: tx, db: m.db}
}

func (m *serviceManager) UserAttrStore(tx *persistence.DatabaseTx) xintf.AttrStore {
	return newTxAttrStore(m.userAttrs, tx, m.db)
}

func (m *serviceManager) UserService(tx *persistence.DatabaseTx) UserService {
	return &userService{tx: tx, db: m.db}
}

func (m *serviceManager) VersionService() intf.VersionService {
	return m.verSvc
}

func (m *serviceManager) SetVersionService(v intf.VersionService) {
	m.verSvc = v
}

func (m *serviceManager) WebAvatarProcessor() AvatarProcessor[*WebAvatarRequest] {
	return m.webAvatarProc
}

func (m *serviceManager) WebSocketsService() WebSocketsService {
	return m.wsSvc
}

func (m *serviceManager) WebhookDispatcher() WebhookDispatcher {
	return m.whDisp
}

func (m *serviceManager) WebhookService(tx *persistence.DatabaseTx) WebhookService {
	return &webhookService{tx: tx, db: m.db}
}

func (m *serviceManager) WithTx(f func(tx *persistence.DatabaseTx) error) error {
	return m.db.WithTx(f)
}

func (m *serviceManager) WithTxEx(f func(tx *persistence.DatabaseTx) *exmodels.Error) *exmodels.Error {
	var errm *exmodels.Error
	_ = m.db.WithTx(func(tx *persistence.DatabaseTx) error {
		errm = f(tx)
		return errm.Error() // errm is allowed to be nil
	})
	return errm
}

// auditThrottleRecord records the given summary as an entry with the outcome of the entries it summarises, on behalf of
// the system
func (m *serviceManager) auditThrottleRecord(sum *auditSummary) {
	if err := m.AuditService(nil).RecordDetached(NewSystemAuditContext(), sum.Event, sum.Outcome); err != nil {
		logger.Errorf("serviceManager.auditThrottleRecord(%q, %q): %v", sum.Event.Action, sum.Outcome, err)
	}
}

// postDBInit is called after the DB is initialised to finalise schema initialisation
func (m *serviceManager) postDBInit() error {
	// Initialise the config service
	m.dynCfgSvc = newDynConfigService(m.db)
	if err := m.dynCfgSvc.Load(); err != nil {
		return fmt.Errorf("failed to load configuration: %v", err)
	}

	// Reset any cached config and attributes: the schema has just been replaced underneath them
	m.domCfgCache.resetCache()
	m.domainAttrs.resetAllCaches()
	m.userAttrs.resetAllCaches()

	// If superuser's ID or email is provided, turn that user into a superuser
	if s := config.ServerConfig.Superuser; s != "" {
		if err := m.UserService(nil).EnsureSuperuser(s); err != nil {
			return fmt.Errorf("failed to turn user %q into superuser: %v", s, err)
		}
		logger.Infof("User %q is made a superuser", s)
	}

	// Succeeded
	return nil
}
