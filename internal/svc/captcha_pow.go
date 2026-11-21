package svc

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/persistence"
)

const (
	powAlgorithm      = "SHA-256"           // The only hash algorithm used in the challenges
	powChallengeTTL   = 5 * time.Minute     // How long an issued challenge remains valid
	powSpentStoreName = "captcha.pow.spent" // Name of the core key-value store recording spent challenges
	powSaltTerminator = "&"                 // What every salt ends with, separating its parameters from the number
)

// powKey derives the key for signing proof-of-work challenges from the given server signing key, so that the signatures
// can't be replayed against any other use of that key
func powKey(signingKey []byte) []byte {
	h := hmac.New(sha256.New, signingKey)
	h.Write([]byte("comentario.captcha.pow"))
	return h.Sum(nil)
}

// spendPowChallenge records the given challenge as spent for the given time, in the database. Returns false if it was
// already spent
func spendPowChallenge(challenge string, ttl time.Duration) (bool, error) {
	var added bool
	err := Services.WithTx(func(tx *persistence.DatabaseTx) error {
		var err error
		// Key-value store is owned by Comentario itself, hence the empty plugin ID (no real plugin can have an empty ID)
		added, err = Services.KVStore(tx, "", powSpentStoreName, 0).AddTTL(challenge, "", ttl)
		return err
	})
	return added, err
}

//----------------------------------------------------------------------------------------------------------------------

// powSolution is a solution of a proof-of-work challenge, as the client sends it: a base64-encoded JSON object, in the
// ALTCHA payload format
type powSolution struct {
	Algorithm string `json:"algorithm"`
	Challenge string `json:"challenge"`
	Number    int64  `json:"number"`
	Salt      string `json:"salt"`
	Signature string `json:"signature"`
}

// powProvider is a captchaProvider issuing and verifying self-hosted proof-of-work challenges, which follow the ALTCHA
// format. A challenge is stateless: its expiry, action and domain are part of the signed salt. Only solved challenges
// are recorded, to make sure each is used once
type powProvider struct {
	mu        sync.RWMutex
	key       []byte                                                  // Signing key
	maxNumOvr int                                                     // Difficulty of the challenges issued, overriding the requested one (only in e2e testing), 0 for no override
	passToken string                                                  // Token accepted as a solution of any challenge (only in e2e testing), empty for none
	spend     func(challenge string, ttl time.Duration) (bool, error) // Records a challenge as spent for the given time, returning false if it already was
	now       func() time.Time                                        // Returns the current time
}

// newPowProvider returns a new powProvider signing challenges with the given key, and recording the spent ones with the
// given function
func newPowProvider(key []byte, spend func(string, time.Duration) (bool, error)) *powProvider {
	return &powProvider{key: key, spend: spend, now: time.Now}
}

func (p *powProvider) ExtensionID() models.DomainExtensionID {
	return models.DomainExtensionIDComentarioDotPow
}

func (p *powProvider) ID() string {
	return "pow"
}

func (p *powProvider) InstanceKey() (string, string, bool) {
	// Proof of work needs no key
	return "", "", true
}

// Challenge issues a new challenge for the given action on the given domain, nil for the Administration UI, with the
// given difficulty: the secret number is picked from 0 to maxNumber
func (p *powProvider) Challenge(domainID *uuid.UUID, action CaptchaAction, maxNumber int) (*models.CaptchaChallenge, error) {
	p.mu.RLock()
	if p.maxNumOvr > 0 {
		maxNumber = p.maxNumOvr
	}
	p.mu.RUnlock()
	maxNumber = max(maxNumber, 1)

	// Generate a random salt, binding the challenge to its expiry, the action and the domain. The terminator keeps the
	// number, which gets hashed right after the salt, apart from the parameters. Without it, moving the number's leading
	// digits over to the end of the salt would yield the same hash, with a later expiry
	nonce := make([]byte, 12)
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	salt := hex.EncodeToString(nonce) +
		"?" +
		url.Values{
			"action":  {string(action)},
			"d":       {powDomainParam(domainID)},
			"expires": {strconv.FormatInt(p.now().Add(powChallengeTTL).Unix(), 10)},
		}.Encode() +
		powSaltTerminator

	// Pick the secret number
	n, err := rand.Int(rand.Reader, big.NewInt(int64(maxNumber)+1))
	if err != nil {
		return nil, err
	}

	// Hash and sign
	challenge := powHash(salt, n.Int64())
	return &models.CaptchaChallenge{
		Algorithm: new(powAlgorithm),
		Challenge: new(challenge),
		MaxNumber: new(int64(maxNumber)),
		Salt:      new(salt),
		Signature: new(p.sign(challenge)),
	}, nil
}

func (p *powProvider) Verify(v *captchaVerification) error {
	return p.verify(v.Token, v.DomainID, v.Action)
}

// verify checks the given solution for the given action on the given domain (nil for the Administration UI)
func (p *powProvider) verify(token string, domainID *uuid.UUID, action CaptchaAction) error {
	// Accept the pass token, if any, but only in the e2e mode, in case it got set otherwise
	p.mu.RLock()
	passToken := p.passToken
	p.mu.RUnlock()
	if passToken != "" && token == passToken && config.ServerConfig.Dev.E2e {
		return nil
	}

	// Decode the solution
	b, err := base64.StdEncoding.DecodeString(token)
	if err != nil {
		return captchaFailed("solution isn't valid base64")
	}
	var sol powSolution
	if err := json.Unmarshal(b, &sol); err != nil {
		return captchaFailed("solution isn't valid JSON")
	}
	if sol.Algorithm != powAlgorithm {
		return captchaFailed("unsupported algorithm %q", sol.Algorithm)
	}

	// Verify the signature first: nothing in the salt can be trusted otherwise
	if subtle.ConstantTimeCompare([]byte(sol.Signature), []byte(p.sign(sol.Challenge))) != 1 {
		return captchaFailed("wrong signature")
	}
	if sol.Number < 0 || subtle.ConstantTimeCompare([]byte(sol.Challenge), []byte(powHash(sol.Salt, sol.Number))) != 1 {
		return captchaFailed("wrong number")
	}

	// Check the parameters bound into the salt. The salt must be the one issued, which ends with the terminator, and not
	// one extended with digits taken from the number
	_, query, _ := strings.Cut(sol.Salt, "?")
	query, terminated := strings.CutSuffix(query, powSaltTerminator)
	params, err := url.ParseQuery(query)
	if !terminated || err != nil {
		return captchaFailed("malformed salt")
	}
	now := p.now()
	expires, err := strconv.ParseInt(params.Get("expires"), 10, 64)
	switch {
	case err != nil:
		return captchaFailed("malformed expiry")
	case now.Unix() > expires:
		return captchaFailed("challenge has expired")
	case params.Get("action") != string(action):
		return captchaFailed("challenge was issued for action %q", params.Get("action"))
	case params.Get("d") != powDomainParam(domainID):
		return captchaFailed("challenge was issued for another domain")
	}

	// Make sure the challenge is only used once. The record is kept a little longer than the challenge lives, so that
	// clock skew between instances can't revive it
	if ok, err := p.spend(sol.Challenge, time.Unix(expires, 0).Sub(now)+time.Minute); err != nil {
		return err
	} else if !ok {
		return captchaFailed("challenge has already been used")
	}
	return nil
}

// setup overrides the difficulty (0 to stop overriding it) and the pass token, leaving the nil ones unchanged
func (p *powProvider) setup(maxNumber *int, passToken *string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if maxNumber != nil {
		p.maxNumOvr = max(*maxNumber, 0)
	}
	if passToken != nil {
		p.passToken = *passToken
	}
}

// state returns the difficulty override (0 for none) and the pass token
func (p *powProvider) state() (maxNumber int, passToken string) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.maxNumOvr, p.passToken
}

// sign returns the hex-encoded signature of the given challenge
func (p *powProvider) sign(challenge string) string {
	h := hmac.New(sha256.New, p.key)
	h.Write([]byte(challenge))
	return hex.EncodeToString(h.Sum(nil))
}

// powDomainParam returns the value of the salt parameter binding a challenge to the given domain, which is empty for the
// Administration UI (domainID == nil)
func powDomainParam(domainID *uuid.UUID) string {
	if domainID == nil {
		return ""
	}
	return domainID.String()
}

// powHash returns the hex-encoded hash of the given salt followed by the given number
func powHash(salt string, number int64) string {
	h := sha256.Sum256([]byte(salt + strconv.FormatInt(number, 10)))
	return hex.EncodeToString(h[:])
}
