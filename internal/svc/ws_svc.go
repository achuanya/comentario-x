package svc

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"gitlab.com/comentario/comentario/internal/config"
)

const (
	wsWriteTimeout   = 10 * time.Second      // Time allowed to send a message to the peer
	wsPongWait       = 60 * time.Second      // Time allowed to read the next pong message from the peer
	wsPingInterval   = (wsPongWait * 9) / 10 // Interval for pinging the peer. Must be shorter than wsPongWait
	wsMaxMessageSize = 2999                  // Maximum allowed incoming/outgoing message size. Must accommodate a complete wsMsgPayload
	wsLimitWarnEvery = time.Minute           // Minimum interval between two warnings about the client limit being reached
)

var (
	ErrWSInactive     = errors.New("websockets service isn't active")
	ErrWSLimitReached = errors.New("maximum number of websocket clients is reached")
)

// wsExpectedCloseCodes lists the close codes that signify a regular disconnection of the peer, which isn't worth logging
var wsExpectedCloseCodes = []int{
	websocket.CloseNormalClosure,    // The peer closed the connection deliberately
	websocket.CloseGoingAway,        // The peer navigated away or is shutting down
	websocket.CloseNoStatusReceived, // The peer closed the connection without a code, as in a bare WebSocket.close()
	websocket.CloseAbnormalClosure,  // The connection dropped without a close frame
}

// WebSocketsService is a service interface for managing WebSocket subscriptions
type WebSocketsService interface {
	// Active returns whether the service is running
	Active() bool
	// Add a new WebSocket subscription by upgrading the provided HTTP request
	Add(w http.ResponseWriter, r *http.Request) error
	// Run the service
	Run() error
	// Send a message to relevant clients
	Send(domainID, commentID, parentCommentID *uuid.UUID, path string, action string)
	// Shutdown the service
	Shutdown()
}

//----------------------------------------------------------------------------------------------------------------------

// wsMsgPayload is the WebSocket message payload
type wsMsgPayload struct {
	DomainID        uuid.UUID  `json:"domain"`        // ID of the domain the message is for
	Path            string     `json:"path"`          // Path on the domain
	CommentID       *uuid.UUID `json:"comment"`       // Optional ID of the comment (outgoing messages only)
	ParentCommentID *uuid.UUID `json:"parentComment"` // Optional ID of the parent comment (outgoing messages only)
	Action          string     `json:"action"`        // Optional action (outgoing messages only)
}

//----------------------------------------------------------------------------------------------------------------------

// webSocketsService is a blueprint WebSocketsService implementation
type webSocketsService struct {
	active     atomic.Bool        // Whether the service has been started
	numClients atomic.Int64       // Number of connected clients
	numRefused atomic.Int64       // Number of clients refused due to the client limit since the last warning about it
	lastWarned atomic.Int64       // Time (Unix nanoseconds) of the last warning about the client limit
	clients    map[*wsClient]bool // Map of all registered clients
	send       chan *wsMsgPayload // Channel accepting messages for the clients
	register   chan *wsClient     // Register requests from the clients
	unregister chan *wsClient     // Unregister requests from the clients
	quit       chan bool          // Channel for shutting down the service
}

// newWebSocketsService creates an instance of webSocketsService
func newWebSocketsService() *webSocketsService {
	return &webSocketsService{
		clients:    make(map[*wsClient]bool),
		send:       make(chan *wsMsgPayload),
		register:   make(chan *wsClient),
		unregister: make(chan *wsClient),
		quit:       make(chan bool),
	}
}

func (svc *webSocketsService) Active() bool {
	return svc.active.Load()
}

func (svc *webSocketsService) Add(w http.ResponseWriter, r *http.Request) error {
	logger.Debug("webSocketsService.Add()")

	// Make sure the service is running
	if !svc.active.Load() {
		svc.error(w, http.StatusForbidden)
		return ErrWSInactive
	}

	// Make sure the maximum number of clients hasn't been exceeded
	if i := config.ServerConfig.LiveUpdate.MaxClients; svc.numClients.Load() >= i {
		svc.error(w, http.StatusTooManyRequests)
		svc.warnLimitReached(i)
		return fmt.Errorf("%w (%d)", ErrWSLimitReached, i)
	}

	// Upgrade the request to a websocket
	// Configure a protocol upgrader
	var upgrader = websocket.Upgrader{
		ReadBufferSize:  1024,
		WriteBufferSize: 1024,
		CheckOrigin:     func(*http.Request) bool { return true }, // Allow any origin to let webpages initiate a websocket subscription
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		// No need to write out an error header here as it's done by the upgrader
		return fmt.Errorf("upgrade failed: %w", err)
	}

	// Increment the number of clients BEFORE sending the new client over the channel (because its handling may not
	// occur in a while)
	svc.numClients.Add(1)

	// Register a new client, unless the service has shut down in the meantime
	c := &wsClient{wss: svc, conn: conn, send: make(chan *wsMsgPayload, 100)}
	select {
	case svc.register <- c:
		// Proceed
	case <-svc.quit:
		svc.numClients.Add(-1)
		_ = conn.Close()
		return ErrWSInactive
	}

	// Start the client's reader and writer loops in the background
	go c.readMessages()
	go c.writeMessages()

	// Succeeded
	return nil
}

func (svc *webSocketsService) Run() error {
	logger.Debug("webSocketsService.Run()")

	// Run the worker routine in the background
	svc.active.Store(true)
	go svc.run()
	return nil
}

func (svc *webSocketsService) Send(domainID, commentID, parentCommentID *uuid.UUID, path string, action string) {
	logger.Debugf("webSocketsService.Send(%s, %s, %s, %q, %q)", domainID, commentID, parentCommentID, path, action)

	// Make sure the service is running
	if !svc.active.Load() {
		logger.Error("cannot Send: webSocketsService isn't active")
		return
	}

	// Push a new message to the send channel, dropping it if the service shuts down in the meantime
	select {
	case svc.send <- &wsMsgPayload{
		DomainID:        *domainID,
		CommentID:       commentID,
		ParentCommentID: parentCommentID,
		Path:            path,
		Action:          action,
	}:
	case <-svc.quit:
		// The service's been shut down, ignore the message
	}
}

func (svc *webSocketsService) Shutdown() {
	logger.Debugf("webSocketsService.Shutdown()")
	if svc.active.CompareAndSwap(true, false) {
		close(svc.quit)
	}
}

// addClient adds a new client
func (svc *webSocketsService) addClient(c *wsClient) {
	logger.Debug("webSocketsService.addClient(?)") // Useless to log client data as it's still pristine and hence indistinguishable
	svc.clients[c] = true
}

// error writes an error header using the provided response
// NB: even though the response gets properly written out, the status isn't readable on the client-side socket due to
// security considerations
func (svc *webSocketsService) error(w http.ResponseWriter, code int) {
	http.Error(w, http.StatusText(code), code)
}

// removeClient removes a registered client. A client can get here twice: once evicted by sendMessage, and once more
// when its read loop ends, so a client that's no longer registered is ignored
func (svc *webSocketsService) removeClient(c *wsClient) {
	if !svc.clients[c] {
		return
	}
	logger.Debugf("webSocketsService.removeClient(%s)", c)

	// Close the client's connection channel
	close(c.send)

	// Remove the client from the map
	delete(svc.clients, c)
	svc.numClients.Add(-1)
}

// run is the main worker routine of the service
func (svc *webSocketsService) run() {
	for {
		select {
		// New client is added
		case c := <-svc.register:
			svc.addClient(c)

		// Client is removed
		case c := <-svc.unregister:
			svc.removeClient(c)

		// Incoming message
		case m := <-svc.send:
			svc.sendMessage(m)

		// Shutting down: disconnect all clients. Closing a client's send channel makes its writer send a close frame
		// and close the connection, which in turn ends its reader
		case <-svc.quit:
			logger.Debugf("webSocketsService: shutting down")
			for c := range svc.clients {
				svc.removeClient(c)
			}
			return
		}
	}
}

// sendMessage sends a message to all clients
func (svc *webSocketsService) sendMessage(m *wsMsgPayload) {
	// Iterate all registered clients
	for c := range svc.clients {
		select {
		// Send the message
		case c.send <- m:
		// The client's buffer is full, meaning it doesn't keep up: drop it
		default:
			svc.removeClient(c)
		}
	}
}

// warnLimitReached logs a warning about the client limit being reached, at most once per wsLimitWarnEvery, reporting
// the number of clients refused since the previous warning
func (svc *webSocketsService) warnLimitReached(maxClients int64) {
	svc.numRefused.Add(1)
	now := time.Now().UnixNano()
	last := svc.lastWarned.Load()
	if now-last < int64(wsLimitWarnEvery) || !svc.lastWarned.CompareAndSwap(last, now) {
		return
	}
	logger.Warningf(
		"Maximum number of websocket clients (%d) is reached, %d connection(s) refused since the last warning",
		maxClients,
		svc.numRefused.Swap(0))
}

//----------------------------------------------------------------------------------------------------------------------

// wsClient holds a connection to a websocket client
type wsClient struct {
	wss         *webSocketsService // The manager instance that owns this client
	conn        *websocket.Conn    // The websocket connection
	send        chan *wsMsgPayload // Buffered channel of outbound messages
	subMU       sync.Mutex         // Mutex for the subscription parameters
	subDomainID uuid.UUID          // ID of the domain the subscription is for
	subPath     string             // Path on the domain the subscription is for
}

func (c *wsClient) String() string {
	if c == nil {
		return "*wsClient[nil]"
	}

	c.subMU.Lock()
	defer c.subMU.Unlock()
	return fmt.Sprintf("*wsClient[subDomainID=%s, subPath=%q]", c.subDomainID, c.subPath)
}

// handleIncoming handles an incoming message
func (c *wsClient) handleIncoming(data []byte) {
	// Try to unmarshal the JSON payload. Ignore the message if this fails
	var msg wsMsgPayload
	if err := json.Unmarshal(data, &msg); err != nil {
		logger.Debugf("%s.handleIncoming: ignoring malformed message: %v", c, err)
		return
	}

	// The message is supposed to communicate the subscription details
	c.subMU.Lock()
	c.subDomainID = msg.DomainID
	c.subPath = msg.Path
	c.subMU.Unlock()

	// Log the event AFTER the lock is released
	logger.Debugf("Acquired subscription by %s", c)
}

// handleOutgoing sends an outgoing message
func (c *wsClient) handleOutgoing(msg *wsMsgPayload) error {
	// Ignore if the message isn't intended for this subscriber
	if !c.isSubscribed(msg) {
		return nil
	}

	// Marshal the message into a JSON string
	b, err := json.Marshal(msg)
	if err != nil {
		logger.Errorf("wsClient.handleOutgoing/Marshal: %v", err)
		return err
	}

	// Write the message
	return c.conn.WriteMessage(websocket.TextMessage, b)
}

// isSubscribed checks if the message is intended for this subscriber
func (c *wsClient) isSubscribed(msg *wsMsgPayload) bool {
	c.subMU.Lock()
	defer c.subMU.Unlock()
	return msg.DomainID == c.subDomainID && msg.Path == c.subPath
}

// readMessages continuously reads incoming messages from the websocket and notifies the service
func (c *wsClient) readMessages() {
	// Shut down as soon as the read loop is done
	defer c.shutdown()

	// Set up the connection
	c.conn.SetReadLimit(wsMaxMessageSize)
	c.updatePongDeadline()

	// Set up a ping responder
	c.conn.SetPongHandler(func(string) error { c.updatePongDeadline(); return nil })

	// Loop until the connection is closed
	for {
		// Read the next message
		_, m, err := c.conn.ReadMessage()
		if err != nil {
			// Anything but a regular disconnection is the peer's or the network's doing, so only worth a debug entry
			if !websocket.IsCloseError(err, wsExpectedCloseCodes...) {
				logger.Debugf("%s.readMessages: ReadMessage() failed: %v", c, err)
			}
			return
		}

		// Handle the incoming message
		c.handleIncoming(m)
	}
}

// shutdown closes the websocket connection and deregisters the client. Once the service has shut down, nothing reads
// the unregister channel anymore, and there's nothing to deregister from either
func (c *wsClient) shutdown() {
	select {
	case c.wss.unregister <- c:
	case <-c.wss.quit:
	}
	_ = c.conn.Close()
}

// updatePongDeadline updates the pong deadline according to wsPongWait
func (c *wsClient) updatePongDeadline() {
	_ = c.conn.SetReadDeadline(time.Now().Add(wsPongWait))
}

// updateWriteDeadline updates the write deadline according to wsWriteTimeout
func (c *wsClient) updateWriteDeadline() {
	_ = c.conn.SetWriteDeadline(time.Now().Add(wsWriteTimeout))
}

// writeMessages continuously writes outbound messages to the websocket client
func (c *wsClient) writeMessages() {
	// Prepare a ping ticker
	ticker := time.NewTicker(wsPingInterval)
	defer func() {
		ticker.Stop()
		_ = c.conn.Close()
	}()

	// Loop until the connection is closed
	for {
		select {
		// Outgoing message arrived
		case msg, ok := <-c.send:
			c.updateWriteDeadline()

			// Notify the peer and exit if the send channel is closed
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, nil)
				return
			}

			// Send the message. A failure here is normally a dead connection (a marshalling error is logged as such)
			if err := c.handleOutgoing(msg); err != nil {
				logger.Debugf("%s.writeMessages/handleOutgoing: %v", c, err)
				return
			}

		// Ping the peer
		case <-ticker.C:
			c.updateWriteDeadline()
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
