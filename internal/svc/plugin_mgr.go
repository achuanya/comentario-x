package svc

import (
	"errors"
	"fmt"
	"iter"
	"net/http"
	"os"
	"path"
	"plugin"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/extend/intf"
	cplugin "gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// PluginManager is a service interface for managing plugins
type PluginManager interface {
	// Active returns whether the plugin manager is active (i.e. there's at least one plugin)
	Active() bool
	// Activate activates the manager and every plugin
	Activate(db *persistence.Database, tx *persistence.DatabaseTx) error
	// HandleEvent passes the given event to available plugins, in order, until it's successfully handled or errored.
	// The operation initiated the event will result in a "500 Internal Server Error" unless the returned error
	// implements intf.DisplayableError
	HandleEvent(event any, tx *persistence.DatabaseTx) error
	// Init the manager
	Init() error
	// PluginConfigs returns an iterator for each plugin's ID and configuration
	PluginConfigs() iter.Seq2[string, *cplugin.Config]
	// ServeHandler returns an HTTP handler for processing requests
	ServeHandler(next http.Handler) http.Handler
	// Shutdown the manager
	Shutdown(db *persistence.Database, tx *persistence.DatabaseTx) error
}

//----------------------------------------------------------------------------------------------------------------------

// PluginConnector is a HostApp implementation aimed at a specific plugin instance
type PluginConnector interface {
	cplugin.HostApp
}

//----------------------------------------------------------------------------------------------------------------------

// pluginLogger is a Logger implementation
type pluginLogger struct {
	l *logging.Logger
}

func (p *pluginLogger) Error(args ...any) {
	p.l.Error(args...)
}

func (p *pluginLogger) Errorf(format string, args ...any) {
	p.l.Errorf(format, args...)
}

func (p *pluginLogger) Warning(args ...any) {
	p.l.Warning(args...)
}

func (p *pluginLogger) Warningf(format string, args ...any) {
	p.l.Warningf(format, args...)
}

func (p *pluginLogger) Info(args ...any) {
	p.l.Info(args...)
}

func (p *pluginLogger) Infof(format string, args ...any) {
	p.l.Infof(format, args...)
}

func (p *pluginLogger) Debug(args ...any) {
	p.l.Debug(args...)
}

func (p *pluginLogger) Debugf(format string, args ...any) {
	p.l.Debugf(format, args...)
}

//----------------------------------------------------------------------------------------------------------------------

// pluginConnector implements PluginConnector
type pluginConnector struct {
	id string // ID of the plugin the connector is created for
	px string // Prefix used for scoping domain/user stores
}

// newPluginConnector returns a new PluginConnector instance
func newPluginConnector(pluginID string) PluginConnector {
	return &pluginConnector{
		id: pluginID,
		px: pluginID + cplugin.AttrKeySeparator,
	}
}

func (c *pluginConnector) CreateTx() (intf.Tx, error) {
	// Don't hand the concrete transaction type straight to the return: on failure it's a nil *persistence.DatabaseTx,
	// and returning that as an intf.Tx would widen it into a non-nil interface holding a nil pointer, which every
	// plugin would then have to know about
	tx, err := Services.CreateTx()
	if err != nil {
		return nil, err
	}
	return tx, nil
}

func (c *pluginConnector) AuditLog(tx intf.Tx) intf.AuditLog {
	return Services.PluginAuditLog(castNillableTx(tx), c.id)
}

func (c *pluginConnector) AuthenticateBySessionCookie(value string) (*intf.User, error) {
	// Hand over to the cookie auth handler
	u, err := Services.AuthService(nil).AuthenticateUserByCookieHeader(value)
	if err != nil {
		return nil, err
	}
	return u.ToPluginUser(), nil
}

func (c *pluginConnector) Config() *cplugin.HostConfig {
	return &cplugin.HostConfig{
		BaseURL:       config.ServerConfig.ParsedBaseURL(),
		BaseDocsURL:   config.ServerConfig.ParsedBaseDocsURL(),
		DefaultLangID: util.DefaultLanguage.String(),
		E2eMode:       config.ServerConfig.Dev.E2e,
	}
}

func (c *pluginConnector) CreateLogger(module string) cplugin.Logger {
	return &pluginLogger{l: logging.MustGetLogger(c.id + "." + module)}
}

func (c *pluginConnector) DomainAttrStore(tx intf.Tx) intf.AttrStore {
	return &pluginAttrStore{p: c.px, s: Services.DomainAttrStore(castTx(tx))}
}

func (c *pluginConnector) DomainStore(tx intf.Tx) intf.DomainStore {
	return &domainStore{tx: castTx(tx)}
}

func (c *pluginConnector) KVStore(tx intf.Tx, name string, defaultTTL time.Duration) intf.KVStore {
	return Services.KVStore(castTx(tx), c.id, name, defaultTTL)
}

func (c *pluginConnector) Mailer() intf.Mailer {
	return &pluginMailer{id: c.id}
}

func (c *pluginConnector) StatsStore(tx intf.Tx) intf.StatsStore {
	return &statsStore{tx: castTx(tx)}
}

func (c *pluginConnector) UILangFor(langID string) string {
	// The same guard FrontendURL() applies to the app's own UI links
	if Services.I18nService().IsFrontendLang(langID) {
		return langID
	}
	return util.DefaultLanguage.String()
}

func (c *pluginConnector) UserAttrStore(tx intf.Tx) intf.AttrStore {
	return &pluginAttrStore{p: c.px, s: Services.UserAttrStore(castTx(tx))}
}

func (c *pluginConnector) UserStore(tx intf.Tx) intf.UserStore {
	return &userStore{tx: castTx(tx)}
}

// castTx panics if the passed Tx is nil, casting it to DatabaseTx otherwise
func castTx(tx intf.Tx) *persistence.DatabaseTx {
	if tx == nil {
		panic("tx must not be nil")
	}
	return tx.(*persistence.DatabaseTx)
}

// castNillableTx casts the passed optional Tx to DatabaseTx, returning nil if it's nil
func castNillableTx(tx intf.Tx) *persistence.DatabaseTx {
	if tx == nil {
		return nil
	}
	return tx.(*persistence.DatabaseTx)
}

//----------------------------------------------------------------------------------------------------------------------

// pluginMailer is an intf.Mailer implementation that sends a specific plugin's mails
type pluginMailer struct {
	id string // ID of the plugin the mailer is created for
}

func (m *pluginMailer) Send(mail *intf.Mail) error {
	return Services.MailService().SendPluginMail(m.id, mail)
}

//----------------------------------------------------------------------------------------------------------------------

// pluginAttrStore is an AttrStore implementation scoped to a specific plugin
type pluginAttrStore struct {
	p string         // Prefix derived from the plugin ID
	s intf.AttrStore // Reference to the underlying, complete store, which holds all attributes
}

func (as *pluginAttrStore) FindByAttrValue(key, value string) ([]uuid.UUID, error) {
	// Delegate to the underlying store, prefixing the key
	return as.s.FindByAttrValue(as.p+key, value)
}

func (as *pluginAttrStore) GetAll(ownerID *uuid.UUID) (intf.AttrValues, error) {
	// Delegate fetching to the underlying store
	av, err := as.s.GetAll(ownerID)
	if err != nil {
		return nil, err
	}

	// Filter by prefix
	r := intf.AttrValues{}
	pLen := len(as.p)
	for k, v := range av {
		if strings.HasPrefix(k, as.p) {
			// De-prefix the key
			r[k[pLen:]] = v
		}
	}
	return r, nil
}

func (as *pluginAttrStore) Set(ownerID *uuid.UUID, attrs intf.AttrValues) error {
	return as.s.Set(ownerID, as.prefixKeys(attrs))
}

// prefixKeys returns a copy of attrs, with each key prefixed
func (as *pluginAttrStore) prefixKeys(attrs intf.AttrValues) intf.AttrValues {
	r := intf.AttrValues{}
	for k, v := range attrs {
		r[as.p+k] = v
	}
	return r
}

//----------------------------------------------------------------------------------------------------------------------

// userStore is an implementation of plugin.UserStore
type userStore struct {
	tx *persistence.DatabaseTx // Reference to the database transaction the store operates within
}

func (us *userStore) FindUserByID(id *uuid.UUID) (*intf.User, error) {
	if u, err := Services.UserService(us.tx).FindUserByID(id); err == nil {
		return u.ToPluginUser(), nil
	} else if errors.Is(err, ErrNotFound) {
		return nil, nil
	} else {
		return nil, err
	}
}

//----------------------------------------------------------------------------------------------------------------------

// domainStore is an implementation of plugin.DomainStore
type domainStore struct {
	tx *persistence.DatabaseTx // Reference to the database transaction the store operates within
}

func (ds *domainStore) Delete(id *uuid.UUID) error {
	// Find the domain, which may already be gone
	d, err := Services.DomainService(ds.tx).FindByID(id)
	if errors.Is(err, ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}

	// Delete it with no actor: it's the plugin acting, not a user
	return Services.DomainService(ds.tx).DeleteByID(d)
}

func (ds *domainStore) FindAllByOwnerID(id *uuid.UUID) ([]*intf.Domain, error) {
	// Collect domains the user owns
	if domains, _, err := Services.DomainService(ds.tx).ListOwnedBy(id); err != nil {
		return nil, err
	} else {
		return ds.convertSlice(domains), nil
	}
}

func (ds *domainStore) FindDomainByHost(host string) (*intf.Domain, error) {
	if d, err := Services.DomainService(ds.tx).FindByHost(host); err == nil {
		return d.ToPluginDomain(), nil
	} else if errors.Is(err, ErrNotFound) {
		return nil, nil
	} else {
		return nil, err
	}
}

func (ds *domainStore) FindDomainByID(id *uuid.UUID) (*intf.Domain, error) {
	if d, err := Services.DomainService(ds.tx).FindByID(id); err == nil {
		return d.ToPluginDomain(), nil
	} else if errors.Is(err, ErrNotFound) {
		return nil, nil
	} else {
		return nil, err
	}
}

func (ds *domainStore) ListIDs(after *uuid.UUID, limit int) ([]uuid.UUID, error) {
	return Services.DomainService(ds.tx).ListIDs(after, limit)
}

func (ds *domainStore) ListOwnerIDs(domainID *uuid.UUID) ([]uuid.UUID, error) {
	return Services.DomainService(ds.tx).ListOwnerIDs(domainID)
}

// convertSlice converts a slice of domains into plugin domains
func (ds *domainStore) convertSlice(domains []*data.Domain) []*intf.Domain {
	dd := make([]*intf.Domain, len(domains))
	for i, d := range domains {
		dd[i] = d.ToPluginDomain()
	}
	return dd
}

//----------------------------------------------------------------------------------------------------------------------

// statsStore is an implementation of plugin.StatsStore
type statsStore struct {
	tx *persistence.DatabaseTx // Reference to the database transaction the store operates within
}

func (s *statsStore) GetPageViewCount(domainID *uuid.UUID, from, to time.Time) (int64, error) {
	return Services.StatsService(s.tx).GetDomainPageViewCount(domainID, from, to)
}

//----------------------------------------------------------------------------------------------------------------------

// pluginEntry groups a loaded plugin's info
type pluginEntry struct {
	id string                   // Unique plugin ID
	p  cplugin.ComentarioPlugin // Plugin implementation
	c  *cplugin.Config          // Configuration obtained from the plugin
}

// pluginManager is a blueprint PluginManager implementation
type pluginManager struct {
	plugs map[string]*pluginEntry // Map of loaded plugin entries by ID
}

// newPluginManager instantiates a new pluginManager
func newPluginManager() *pluginManager {
	return &pluginManager{
		plugs: map[string]*pluginEntry{},
	}
}

func (pm *pluginManager) Active() bool {
	return len(pm.plugs) > 0
}

func (pm *pluginManager) Activate(db *persistence.Database, tx *persistence.DatabaseTx) error {
	// Let the plugins hear about the events of a transaction once it's been committed
	db.SetTxCommitObserver(pm.handleTxCommitted)

	// Activate every plugin by sending an ActivateEvent
	return pm.HandleEvent(&cplugin.ActivateEvent{}, tx)
}

func (pm *pluginManager) HandleEvent(event any, tx *persistence.DatabaseTx) error {
	// Convert the transaction explicitly: handing a nil *DatabaseTx to the plugin as-is would reach it as a non-nil
	// interface holding a nil pointer, and "there's no transaction" has to be something a plugin can check for
	var ptx intf.Tx
	if tx != nil {
		ptx = tx
	}

	// Iterate over plugins
	nc, collectsNotifications := event.(cplugin.NotificationCollector)
	for _, pe := range pm.plugs {
		// If the event collects notifications, namespace those the plugin is about to add with its ID, the same way
		// its messages are namespaced
		if collectsNotifications {
			nc.SetNotificationNamespace(pe.id + util.PluginMessageIDSeparator)
		}

		// Try to handle the event
		if err := pe.p.HandleEvent(event, ptx); err != nil {
			// Event handling errored
			logger.Warningf("Plugin %q returned error while handling event %T: %v", pe.id, event, err)
			return err
		}
	}

	// Restore the host's own (empty) namespace, so that a notification the host adds to the event afterwards resolves
	// against its own messages
	if collectsNotifications {
		nc.SetNotificationNamespace("")
	}

	// Make a note of the successfully handled event so that the plugins can be notified once the transaction it
	// belongs to is committed
	switch event.(type) {
	// Lifecycle events are left out: the plugin is either not up yet or already down by the time the transaction they
	// belong to is committed. So is the commit notification itself, which is never fired within a transaction anyway
	case *cplugin.ActivateEvent, *cplugin.ShutdownEvent, *cplugin.TxCommittedEvent:
		break

	default:
		if tx != nil && pm.Active() {
			tx.AddEvent(event)
		}
	}

	// Succeeded (or no plugins)
	return nil
}

func (pm *pluginManager) Init() error {
	// Don't bother if plugin dir not provided
	if config.ServerConfig.PluginPath == "" {
		logger.Info("Plugin directory isn't specified, not looking for plugins")
		return nil
	}

	// Scan for plugins
	if cnt, err := pm.scanDir(path.Clean(config.ServerConfig.PluginPath)); err != nil {
		return err
	} else if cnt == 0 {
		logger.Info("No plugins found")
	} else {
		logger.Infof("Loaded %d plugins", cnt)
	}

	// Succeeded
	return nil
}

func (pm *pluginManager) PluginConfigs() iter.Seq2[string, *cplugin.Config] {
	return func(yield func(string, *cplugin.Config) bool) {
		for _, pe := range pm.plugs {
			if !yield(pe.id, pe.c) {
				return
			}
		}
	}
}

func (pm *pluginManager) ServeHandler(next http.Handler) http.Handler {
	// Pass through if no plugins available
	if len(pm.plugs) == 0 {
		return next
	}

	// Make a new handler
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Verify the URL is a subpath of base
		if ok, p := config.ServerConfig.PathOfBaseURL(r.URL.Path); ok {
			// Check if it's a plugin API call
			if strings.HasPrefix(p, util.APIPath) {
				if pe := pm.findByPath(p, util.APIPath); pe != nil {
					pe.p.APIHandler().ServeHTTP(w, util.RequestReplacePath(r, p))
					return
				}
			}

			// Not an API call. Check if it's a statics request: resource can only be served via GET/HEAD/OPTIONS
			if r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions {
				if pe := pm.findByPath(p, ""); pe != nil {
					pe.p.StaticHandler().ServeHTTP(w, util.RequestReplacePath(r, p))
					return
				}
			}
		}

		// Not handled, pass on to the next handler
		next.ServeHTTP(w, r)
	})
}

func (pm *pluginManager) Shutdown(db *persistence.Database, tx *persistence.DatabaseTx) error {
	// Disconnect transaction notifications before shutting down plugins
	db.SetTxCommitObserver(nil)

	// Shutdown every plugin by sending a ShutdownEvent
	return pm.HandleEvent(&cplugin.ShutdownEvent{}, tx)
}

// findByPath returns a plugin whose path (with the optional prefix) starts the provided path, or nil if nothing found
func (pm *pluginManager) findByPath(requestPath, prefix string) *pluginEntry {
	for _, pe := range pm.plugs {
		// If the plugin can handle this path
		if strings.HasPrefix(requestPath, prefix+pe.c.Path+"/") {
			return pe
		}
	}
	return nil
}

// addEntry adds the given plugin entry, loaded from the given library, to the loaded ones, making sure it doesn't clash
// with any of them
func (pm *pluginManager) addEntry(pe *pluginEntry, filename string) error {
	// Make sure the ID is unique
	if _, ok := pm.plugs[pe.id]; ok {
		return fmt.Errorf("duplicate plugin ID %q returned by library %q", pe.id, filename)
	}

	// Make sure no other plugin replaces the logo already
	if pe.c.UILogo != nil {
		for _, other := range pm.plugs {
			if other.c.UILogo != nil {
				return fmt.Errorf("plugins %q and %q (library %q) both replace the logo", other.id, pe.id, filename)
			}
		}
	}

	// Succeeded
	pm.plugs[pe.id] = pe
	return nil
}

// handleTxCommitted notifies the plugins that a database transaction has been committed, passing them the events
// fired within it
func (pm *pluginManager) handleTxCommitted(events []any) {
	// A transaction is finalised, so notify plugins of all events occurred during it. The handlers run synchronously,
	// so a plugin that needs to do something slow has to do it in the background. There's nothing left to roll back at
	// this point, so an error can only be logged
	if err := pm.HandleEvent(&cplugin.TxCommittedEvent{Events: events}, nil); err != nil {
		logger.Errorf("pluginManager.handleTxCommitted: %v", err)
	}
}

// initPlugin initialises the given plugin and fetches its config
func (pm *pluginManager) initPlugin(p cplugin.ComentarioPlugin, secrets intf.Decoder) (*cplugin.Config, error) {
	// Initialise the plugin
	if err := p.Init(newPluginConnector(p.ID()), secrets); err != nil {
		return nil, err
	}

	// Fetch (a copy of) the config
	cfg := p.Config()

	// Make sure the plugin reports its version
	if cfg.Version = strings.TrimSpace(cfg.Version); cfg.Version == "" {
		return nil, errors.New("plugin config provides no version")
	}

	// Correct the path by removing any leading and trailing slash
	cfg.Path = strings.Trim(cfg.Path, "/")

	// Validate the logo, if any, working on a copy so that the plugin's own isn't touched
	if cfg.UILogo != nil {
		logo := *cfg.UILogo
		logo.URL = strings.TrimLeft(strings.TrimSpace(logo.URL), "/")
		logo.IconURL = strings.TrimLeft(strings.TrimSpace(logo.IconURL), "/")
		if logo.URL == "" {
			return nil, errors.New("plugin config provides a logo without a URL")
		}
		cfg.UILogo = &logo
	}
	return &cfg, nil
}

// loadPlugin loads a plugin lib and returns either a complete plugin entry, or nil if the plugin is explicitly disabled
func (pm *pluginManager) loadPlugin(filename string) (*pluginEntry, error) {
	// Try to load the plugin library
	plugLib, err := plugin.Open(filename)
	if err != nil {
		return nil, fmt.Errorf("failed to load plugin file %q: %w", filename, err)
	}

	// Look up the implementation
	h, err := plugLib.Lookup("PluginImpl")
	if err != nil {
		return nil, fmt.Errorf("failed to find symbol PluginImpl in file %q: %w", filename, err)
	}

	// Fetch the service interface (hPtr is a pointer, because Lookup always returns a pointer to symbol)
	hPtr, ok := h.(*cplugin.ComentarioPlugin)
	if !ok {
		return nil, fmt.Errorf("symbol PluginImpl from plugin %q doesn't implement ComentarioPlugin", filename)
	}

	// Fetch plugin ID. It can't be empty, which is reserved for Comentario's own key-value stores
	id := (*hPtr).ID()
	if id == "" {
		return nil, fmt.Errorf("plugin %q returned an empty ID", filename)
	}

	// Find the plugin's secrets config
	secConf := config.SecretsConfig.Plugins[id]

	// Check if the plugin is disabled
	var d config.Disableable
	if err := secConf.Decode(&d); err != nil {
		return nil, fmt.Errorf("error decoding secrets config for plugin %q: %w", filename, err)
	} else if d.Disable {
		// Plugin disabled
		return nil, nil
	}

	// Initialise the plugin
	cfg, err := pm.initPlugin(*hPtr, &secConf)
	if err != nil {
		return nil, fmt.Errorf("failed to initialise plugin %q: %w", filename, err)
	}

	// Succeeded
	return &pluginEntry{id: id, p: *hPtr, c: cfg}, nil
}

// scanDir scans the plugin directory recursively, loading every discovered plugin and returning the number of plugins
// found
func (pm *pluginManager) scanDir(dir string) (int, error) {
	logger.Debugf("Scanning directory %s", dir)

	// Scan the plugin dir
	files, err := os.ReadDir(dir)
	if err != nil {
		return 0, err
	}

	// Scan the plugins
	cnt := 0
	for _, file := range files {
		// Only consider .so files
		if !strings.HasSuffix(file.Name(), ".so") {
			continue
		}

		// Dive into directories
		fullPath := path.Join(dir, file.Name())
		if file.IsDir() {
			if i, err := pm.scanDir(fullPath); err != nil {
				return 0, err
			} else {
				cnt += i
			}
			continue
		}

		// Try to load the plugin
		pe, err := pm.loadPlugin(fullPath)
		if err != nil {
			return 0, err

		} else if pe == nil {
			// If a nil is returned, the plugin is explicitly disabled in secrets
			logger.Infof("Plugin library %q has been disabled in the secrets config", fullPath)
			continue
		}

		// Store the implementation
		if err := pm.addEntry(pe, fullPath); err != nil {
			return 0, err
		}
		cnt++
		logger.Infof("Loaded plugin library %q (ID=%s, servePath=%q)", fullPath, pe.id, pe.c.Path)
	}

	// Succeeded
	return cnt, nil
}
