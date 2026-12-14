package svc

import (
	"fmt"
	"net"
	"net/http"
	"syscall"
	"time"
)

// Guard for outbound requests to URLs coming from users or third parties (webhook targets, avatar, and page URLs): it
// keeps them away from the server's own network, which they could otherwise be used to probe (SSRF)

// cgnatPrefix is the RFC 6598 shared address space, which net.IP has no predicate for
var cgnatPrefix = net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}

// errTargetBlocked is returned by a guarded dialer when the target address is out of bounds
type errTargetBlocked struct {
	what   string // What the target is, e.g. "webhook target"
	reason string // Why it's blocked
}

func (e *errTargetBlocked) Error() string {
	return e.what + " blocked: " + e.reason
}

// outboundCheckAddress verifies that the given resolved address is a public one, returning a description of the reason
// if it isn't. It sees the IP the connection is being made to, which is the only thing that can't be swapped out from
// under us by re-pointing a DNS record
func outboundCheckAddress(ip net.IP) string {
	// Normalise IPv4-mapped IPv6 addresses (::ffff:127.0.0.1 and friends) down to their IPv4 form, otherwise the
	// predicates below would happily pass them through
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}

	switch {
	case ip.IsUnspecified():
		return "unspecified address"
	case ip.IsLoopback():
		return "loopback address"
	case ip.IsPrivate():
		return "private address"
	case ip.IsLinkLocalUnicast(), ip.IsLinkLocalMulticast():
		return "link-local address"
	case ip.IsInterfaceLocalMulticast(), ip.IsMulticast():
		return "multicast address"
	case cgnatPrefix.Contains(ip):
		return "shared address space (CGNAT)"
	}
	return ""
}

// newGuardedDialer returns a dialer that refuses to connect to anything but public addresses, failing with an
// errTargetBlocked naming the target as what. allowPrivate is consulted on every connection, so it can follow a
// configuration change; when it returns true, every address is allowed
func newGuardedDialer(timeout time.Duration, what string, allowPrivate func() bool) *net.Dialer {
	return &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 30 * time.Second,
		// Control runs after the name resolution, with the address the connection is actually about to be made to,
		// which makes it apply to every connection, including those following a redirect
		Control: func(_, address string, _ syscall.RawConn) error {
			if allowPrivate() {
				return nil
			}
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return &errTargetBlocked{what: what, reason: fmt.Sprintf("unparseable address %q", address)}
			}
			ip := net.ParseIP(host)
			if ip == nil {
				return &errTargetBlocked{what: what, reason: fmt.Sprintf("unparseable IP %q", host)}
			}
			if reason := outboundCheckAddress(ip); reason != "" {
				return &errTargetBlocked{what: what, reason: fmt.Sprintf("%s (%s)", reason, ip)}
			}
			return nil
		},
	}
}

// newGuardedHTTPClient returns an HTTP client for downloading from URLs, which connects using a guarded dialer (see
// newGuardedDialer for what and allowPrivate) and follows a limited number of redirects: the dialer checks every
// connection, a redirected one too. timeout applies to the entire download, including the redirects it takes
func newGuardedHTTPClient(timeout time.Duration, maxRedirects int, what string, allowPrivate func() bool) *http.Client {
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(_ *http.Request, via []*http.Request) error {
			if len(via) >= maxRedirects {
				return fmt.Errorf("stopped after %d redirects", maxRedirects)
			}
			return nil
		},
		// No proxy: the dialer would only ever see the proxy's address, not the target's
		Transport: &http.Transport{
			DialContext:         newGuardedDialer(timeout, what, allowPrivate).DialContext,
			ForceAttemptHTTP2:   true,
			MaxIdleConns:        10,
			IdleConnTimeout:     30 * time.Second,
			TLSHandshakeTimeout: timeout,
		},
	}
}
