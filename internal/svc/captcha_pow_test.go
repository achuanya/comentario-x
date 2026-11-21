package svc

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/util"
)

// testPowMaxNumber is the difficulty of the challenges issued in the tests: easy
const testPowMaxNumber = 50

// newTestPowProvider returns a powProvider with an easy difficulty and an in-memory spent challenge store, whose clock
// is controlled by the returned pointer
func newTestPowProvider(t *testing.T) (*powProvider, *time.Time) {
	t.Helper()
	spent := map[string]bool{}
	p := newPowProvider(powKey([]byte("test-key")), func(challenge string, _ time.Duration) (bool, error) {
		if spent[challenge] {
			return false, nil
		}
		spent[challenge] = true
		return true, nil
	})
	now := time.Now()
	p.now = func() time.Time { return now }
	return p, &now
}

// solvePow brute-forces the given challenge and returns the encoded solution
func solvePow(t *testing.T, ch *models.CaptchaChallenge) string {
	t.Helper()
	for n := int64(0); n <= *ch.MaxNumber; n++ {
		if powHash(*ch.Salt, n) == *ch.Challenge {
			return encodePowSolution(t, &powSolution{
				Algorithm: *ch.Algorithm,
				Challenge: *ch.Challenge,
				Number:    n,
				Salt:      *ch.Salt,
				Signature: *ch.Signature,
			})
		}
	}
	t.Fatalf("challenge %q has no solution up to %d", *ch.Challenge, *ch.MaxNumber)
	return ""
}

// encodePowSolution returns the given solution encoded the way a client sends it
func encodePowSolution(t *testing.T, sol *powSolution) string {
	t.Helper()
	b, err := json.Marshal(sol)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(b)
}

// decodePowSolution decodes the given encoded solution
func decodePowSolution(t *testing.T, token string) *powSolution {
	t.Helper()
	b, err := base64.StdEncoding.DecodeString(token)
	if err != nil {
		t.Fatal(err)
	}
	var sol powSolution
	if err := json.Unmarshal(b, &sol); err != nil {
		t.Fatal(err)
	}
	return &sol
}

// wantCaptchaFailed checks the given error is a *CaptchaFailedError
func wantCaptchaFailed(t *testing.T, name string, err error) {
	t.Helper()
	if _, ok := errors.AsType[*CaptchaFailedError](err); !ok {
		t.Errorf("%s: got error %v, want a *CaptchaFailedError", name, err)
	}
}

func Test_powProvider_Challenge(t *testing.T) {
	p, _ := newTestPowProvider(t)
	domainID := uuid.New()
	ch, err := p.Challenge(&domainID, CaptchaActionSignup, testPowMaxNumber)
	if err != nil {
		t.Fatalf("Challenge() errored: %v", err)
	}
	if *ch.Algorithm != "SHA-256" {
		t.Errorf("Algorithm = %q, want SHA-256", *ch.Algorithm)
	}
	if *ch.MaxNumber != 50 {
		t.Errorf("MaxNumber = %d, want 50", *ch.MaxNumber)
	}
	if *ch.Signature != p.sign(*ch.Challenge) {
		t.Errorf("Signature = %q, want %q", *ch.Signature, p.sign(*ch.Challenge))
	}

	// Two challenges never share a salt
	if ch2, _ := p.Challenge(&domainID, CaptchaActionSignup, testPowMaxNumber); *ch2.Salt == *ch.Salt {
		t.Errorf("two challenges got the same salt %q", *ch.Salt)
	}
}

func Test_powProvider_Challenge_maxNumber(t *testing.T) {
	p, _ := newTestPowProvider(t)
	tests := []struct {
		name      string
		override  int
		requested int
		want      int64
	}{
		{"requested", 0, 1234, 1234},
		{"overridden", 77, 1234, 77},
		{"override lifted", 0, 1234, 1234},
		{"at least one", 0, 0, 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p.setup(new(tt.override), nil)
			ch, err := p.Challenge(nil, CaptchaActionLogin, tt.requested)
			if err != nil {
				t.Fatalf("Challenge() errored: %v", err)
			}
			if *ch.MaxNumber != tt.want {
				t.Errorf("MaxNumber = %d, want %d", *ch.MaxNumber, tt.want)
			}
		})
	}
}

func Test_powProvider_Verify(t *testing.T) {
	p, now := newTestPowProvider(t)
	domainID := uuid.New()
	issue := func(action CaptchaAction) string {
		ch, err := p.Challenge(&domainID, action, testPowMaxNumber)
		if err != nil {
			t.Fatalf("Challenge() errored: %v", err)
		}
		return solvePow(t, ch)
	}

	// A correct solution passes once
	token := issue(CaptchaActionUnregisteredComment)
	if err := p.verify(token, &domainID, CaptchaActionUnregisteredComment); err != nil {
		t.Errorf("correct solution: got error %v", err)
	}
	wantCaptchaFailed(t, "replay", p.verify(token, &domainID, CaptchaActionUnregisteredComment))

	// Bound to the action and the domain
	wantCaptchaFailed(t, "wrong action", p.verify(issue(CaptchaActionSignup), &domainID, CaptchaActionUnregisteredComment))
	otherID := uuid.New()
	wantCaptchaFailed(t, "wrong domain", p.verify(issue(CaptchaActionSignup), &otherID, CaptchaActionSignup))

	// The Administration UI (no domain) is a scope of its own
	wantCaptchaFailed(t, "domain's used in Admin UI", p.verify(issue(CaptchaActionSignup), nil, CaptchaActionSignup))
	ch, err := p.Challenge(nil, CaptchaActionPasswordReset, testPowMaxNumber)
	if err != nil {
		t.Fatalf("Challenge(nil) errored: %v", err)
	}
	adminToken := solvePow(t, ch)
	wantCaptchaFailed(t, "Admin UI's used on domain", p.verify(adminToken, &domainID, CaptchaActionPasswordReset))
	if err := p.Verify(&captchaVerification{Token: adminToken, Action: CaptchaActionPasswordReset}); err != nil {
		t.Errorf("Admin UI solution: got error %v", err)
	}

	// Expires
	token = issue(CaptchaActionSignup)
	*now = now.Add(powChallengeTTL + time.Second)
	wantCaptchaFailed(t, "expired", p.verify(token, &domainID, CaptchaActionSignup))
	*now = now.Add(-powChallengeTTL - time.Second)

	// Tampered with
	sol := decodePowSolution(t, issue(CaptchaActionSignup))
	wrongNumber := *sol
	wrongNumber.Number = (sol.Number + 1) % 51
	wantCaptchaFailed(t, "wrong number", p.verify(encodePowSolution(t, &wrongNumber), &domainID, CaptchaActionSignup))
	badSig := *sol
	badSig.Signature = p.sign("something else")
	wantCaptchaFailed(t, "bad signature", p.verify(encodePowSolution(t, &badSig), &domainID, CaptchaActionSignup))
	badAlg := *sol
	badAlg.Algorithm = "SHA-1"
	wantCaptchaFailed(t, "bad algorithm", p.verify(encodePowSolution(t, &badAlg), &domainID, CaptchaActionSignup))

	// A salt re-signed with another key, e.g. issued by an instance with a different signing key
	other, _ := newTestPowProvider(t)
	other.key = powKey([]byte("another key"))
	ch, _ = other.Challenge(&domainID, CaptchaActionSignup, testPowMaxNumber)
	wantCaptchaFailed(t, "foreign key", p.verify(solvePow(t, ch), &domainID, CaptchaActionSignup))

	// Garbage
	wantCaptchaFailed(t, "not base64", p.verify("!!!", &domainID, CaptchaActionSignup))
	wantCaptchaFailed(t, "not JSON", p.verify(base64.StdEncoding.EncodeToString([]byte("nope")), &domainID, CaptchaActionSignup))

	// The pass token is only accepted once set, and only in the e2e mode
	origE2e := config.ServerConfig.Dev.E2e
	t.Cleanup(func() { config.ServerConfig.Dev.E2e = origE2e })
	config.ServerConfig.Dev.E2e = true
	wantCaptchaFailed(t, "pass token unset", p.verify("pass", &domainID, CaptchaActionSignup))
	p.setup(nil, new("pass"))
	config.ServerConfig.Dev.E2e = false
	wantCaptchaFailed(t, "pass token outside e2e mode", p.verify("pass", &domainID, CaptchaActionSignup))
	config.ServerConfig.Dev.E2e = true
	if err := p.verify("pass", &domainID, CaptchaActionSignup); err != nil {
		t.Errorf("pass token: got error %v", err)
	}
	if err := p.verify("pass", &domainID, CaptchaActionSignup); err != nil {
		t.Errorf("pass token, again: got error %v", err)
	}
}

func Test_powProvider_Verify_saltSplicing(t *testing.T) {
	// Moving the number's leading digits to the end of the salt keeps the hash, and so the signature, intact. Without a
	// terminator, they would extend the last parameter, the expiry
	p, now := newTestPowProvider(t)
	domainID := uuid.New()
	for {
		ch, err := p.Challenge(&domainID, CaptchaActionSignup, 99)
		if err != nil {
			t.Fatalf("Challenge() errored: %v", err)
		}
		sol := decodePowSolution(t, solvePow(t, ch))

		// It takes a two-digit number, whose second digit isn't a zero, to split
		if sol.Number < 10 || sol.Number%10 == 0 {
			continue
		}
		spliced := *sol
		spliced.Salt += strconv.FormatInt(sol.Number/10, 10)
		spliced.Number = sol.Number % 10
		if powHash(spliced.Salt, spliced.Number) != sol.Challenge {
			t.Fatal("the spliced solution doesn't hash to the challenge")
		}

		// Refused, even while the challenge is valid, and more so once it has expired
		wantCaptchaFailed(t, "spliced", p.verify(encodePowSolution(t, &spliced), &domainID, CaptchaActionSignup))
		*now = now.Add(powChallengeTTL + time.Second)
		wantCaptchaFailed(t, "spliced, expired", p.verify(encodePowSolution(t, &spliced), &domainID, CaptchaActionSignup))
		wantCaptchaFailed(t, "expired", p.verify(encodePowSolution(t, sol), &domainID, CaptchaActionSignup))
		return
	}
}

func Test_powProvider_Verify_spendTTL(t *testing.T) {
	// A spent challenge is recorded for its remaining lifetime plus a margin
	p, now := newTestPowProvider(t)
	var gotTTL time.Duration
	p.spend = func(_ string, ttl time.Duration) (bool, error) { gotTTL = ttl; return true, nil }
	domainID := uuid.New()
	ch, _ := p.Challenge(&domainID, CaptchaActionSignup, testPowMaxNumber)
	*now = now.Add(time.Minute)
	if err := p.verify(solvePow(t, ch), &domainID, CaptchaActionSignup); err != nil {
		t.Fatalf("Verify() errored: %v", err)
	}
	if want := powChallengeTTL; gotTTL < want-time.Second || gotTTL > want {
		t.Errorf("spent for %v, want about %v", gotTTL, want)
	}
}

func Test_powProvider_Verify_spendError(t *testing.T) {
	p, _ := newTestPowProvider(t)
	wantErr := errors.New("db down")
	p.spend = func(string, time.Duration) (bool, error) { return false, wantErr }
	domainID := uuid.New()
	ch, _ := p.Challenge(&domainID, CaptchaActionSignup, testPowMaxNumber)
	if err := p.verify(solvePow(t, ch), &domainID, CaptchaActionSignup); !errors.Is(err, wantErr) {
		t.Errorf("got error %v, want %v", err, wantErr)
	}
}

func Test_powKey(t *testing.T) {
	// The derived key differs from the signing key, and is stable
	k := []byte("signing key")
	if string(powKey(k)) == string(k) {
		t.Error("powKey() returned the signing key itself")
	}
	if string(powKey(k)) != string(powKey(k)) {
		t.Error("powKey() isn't deterministic")
	}
}

func Test_captchaService_E2eSetup(t *testing.T) {
	origE2e := config.ServerConfig.Dev.E2e
	t.Cleanup(func() { config.ServerConfig.Dev.E2e = origE2e })
	p, _ := newTestPowProvider(t)
	sv := newTurnstileProvider(&config.KeySecret{})
	s := &captchaService{pow: p, siteverify: []*siteverifyProvider{sv}}

	// Refused outside the e2e mode, leaving everything unchanged
	config.ServerConfig.Dev.E2e = false
	if err := s.E2eSetup(new(7), new("pass"), new("http://x.test/")); !errors.Is(err, ErrCaptchaNotE2e) {
		t.Fatalf("E2eSetup() outside e2e mode: got %v, want ErrCaptchaNotE2e", err)
	}
	if n, tok, u := s.E2eState(); n != 0 || tok != "" || u != "" {
		t.Errorf("E2eState() after refused setup = (%d, %q, %q), want all empty", n, tok, u)
	}

	// Applied in the e2e mode
	config.ServerConfig.Dev.E2e = true
	if err := s.E2eSetup(new(7), new("pass"), new("http://x.test/")); err != nil {
		t.Fatalf("E2eSetup() in e2e mode errored: %v", err)
	}
	if n, tok, u := s.E2eState(); n != 7 || tok != "pass" || u != "http://x.test/" {
		t.Errorf("E2eState() = (%d, %q, %q), want (7, \"pass\", \"http://x.test/\")", n, tok, u)
	}
}

func Test_captchaService_Verify_login(t *testing.T) {
	// Login depends on the account, so Verify refuses it, solution or not
	s := &captchaService{}
	r, _ := http.NewRequest(http.MethodPost, "/", nil)
	r.Header.Set(util.HeaderCaptcha, "pass")
	if p, err := s.Verify(r, nil, CaptchaActionLogin); err == nil || p != nil {
		t.Errorf("Verify(login) = (%v, %v), want (nil, error)", p, err)
	}
}
