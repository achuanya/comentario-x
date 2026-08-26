package main

//go:generate rm -rf internal/api/models internal/api/restapi/operations
//go:generate swagger generate server --exclude-main --flag-strategy=flag --name Comentario --target internal/api --spec ./resources/swagger/swagger.yml --principal gitlab.com/comentario/comentario/internal/data.User

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"time"

	"github.com/go-openapi/loads"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/internal/api/restapi"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

// logger represents a package-wide logger instance
var logger = logging.MustGetLogger("main")

// Variables set during build
var (
	version = "(?)"
	date    = "(?)"
)

//go:embed resources/i18n/*.yaml
var i18nFS embed.FS // Translations

//go:embed resources/db
var dbMigrationsFS embed.FS // DB migrations

//go:embed all:resources/templates
var templatesFS embed.FS // Templates

func main() {
	// Initialise the config
	initConfig()

	// Create a new server
	server := createServer()
	defer util.LogError(server.Shutdown, "server.Shutdown()")

	// Load and init plugins. It has to happen *before* API configuration and service initialisation, because they take
	// plugin configs into account
	if err := svc.Services.PluginManager().Init(); err != nil {
		logger.Fatalf("Failed to init plugin manager: %v", err)
	}

	// Configure the API
	server.ConfigureAPI()

	// Initialise the service manager
	svc.Services.Initialise()

	// Open the listening sockets
	if err := listen(server); err != nil {
		logger.Fatalf("Failed to open listener: %v", err)
	}

	// Serve the API
	if err := server.Serve(); err != nil {
		logger.Fatalf("Serve() failed: %v", err)
	}
}

// initConfig initialises server configuration
func initConfig() {
	// Link the embedded filesystem resources
	config.I18nFS = &i18nFS
	config.DBMigrationsFS = &dbMigrationsFS
	config.TemplatesFS = &templatesFS

	// Init the version service
	svc.Services.VersionService().Init(version, date)

	// Load configurations
	if err := config.Load(); err != nil {
		logger.Fatalf("Failed to load config: %v", err)
	}

	// Log the currently used server config
	logger.Infof("Using configuration:\n%s", config.ServerConfig)
}

// listen makes the server open its listening sockets, additionally taking care of the Unix domain socket, if enabled
func listen(server *restapi.Server) error {
	c := config.ServerConfig
	useSocket := c.Scheme == config.SchemeUnix

	// Get rid of a stale socket file, otherwise listening on it fails with "address already in use"
	if useSocket {
		if err := removeStaleSocket(c.SocketPath); err != nil {
			return err
		}
	}

	// Open the sockets
	if err := server.Listen(); err != nil {
		return err
	}

	// Go creates the socket with the mode 0777 masked by the umask, which usually makes it inaccessible to a reverse
	// proxy running as another user, so apply the configured permissions
	if useSocket {
		if err := os.Chmod(c.SocketPath, c.SocketMode()); err != nil {
			return fmt.Errorf("failed to set permissions on socket %q: %w", c.SocketPath, err)
		}
		logger.Infof("Set permissions on socket %q to %#o", c.SocketPath, c.SocketMode())
	}
	return nil
}

// removeStaleSocket removes the socket file at the given path, if it's left over from a previous, uncleanly terminated
// server instance
func removeStaleSocket(path string) error {
	// Nothing to do if there's no such file
	fi, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}

	// Refuse to touch anything that isn't a socket
	if fi.Mode().Type() != fs.ModeSocket {
		return fmt.Errorf("path %q already exists and isn't a socket", path)
	}

	// The socket is only stale if nothing is accepting connections on it anymore
	//goland:noinspection GoResourceLeak
	if conn, err := net.DialTimeout("unix", path, time.Second); err == nil {
		defer util.LogError(conn.Close, "conn.Close()")
		return fmt.Errorf("socket %q is already in use by another process", path)
	}

	// Remove the stale socket
	logger.Warningf("Removing stale socket file %q", path)
	return os.Remove(path)
}

// createServer instantiates and configures a new API server
func createServer() *restapi.Server {
	// Load the embedded Swagger file
	swaggerSpec, err := loads.Analyzed(restapi.SwaggerJSON, "")
	if err != nil {
		logger.Fatal(err)
	}

	// Create new service API and a new API server
	server := restapi.NewServer(operations.NewComentarioAPI(swaggerSpec))

	// Configure the server
	c := config.ServerConfig
	server.EnabledListeners = []string{c.Scheme}
	server.SocketPath = c.SocketPath
	server.CleanupTimeout = c.CleanupTimeout
	server.GracefulTimeout = c.GracefulTimeout
	server.MaxHeaderSize = c.MaxHeaderSize
	server.Host = c.Host
	server.Port = c.Port
	server.ListenLimit = c.MaxListen
	server.KeepAlive = c.KeepAlive
	server.ReadTimeout = c.ReadTimeout
	server.WriteTimeout = c.WriteTimeout

	// The "https" listener is configured with a separate set of properties, which all apply to the same, single
	// listener here
	server.TLSHost = c.Host
	server.TLSPort = c.Port
	server.TLSListenLimit = c.MaxListen
	server.TLSKeepAlive = c.KeepAlive
	server.TLSReadTimeout = c.ReadTimeout
	server.TLSWriteTimeout = c.WriteTimeout
	server.TLSCertificate = string(c.TLS.Certificate)
	server.TLSCertificateKey = string(c.TLS.CertificateKey)
	server.TLSCACertificate = string(c.TLS.CACertificate)
	return server
}
