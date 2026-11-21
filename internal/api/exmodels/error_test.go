package exmodels

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-openapi/runtime"
)

// testDisplayableError is a minimal intf.DisplayableError implementation
type testDisplayableError struct {
	msg, id, details string
	status           int
}

func (e *testDisplayableError) Error() string   { return e.msg }
func (e *testDisplayableError) ID() string      { return e.id }
func (e *testDisplayableError) Details() string { return e.details }
func (e *testDisplayableError) StatusCode() int { return e.status }

func TestError_Error(t *testing.T) {
	t.Run("nil receiver", func(t *testing.T) {
		var e *Error
		if err := e.Error(); err != nil {
			t.Errorf("Error() = %v, want nil", err)
		}
	})

	tests := []struct {
		name string
		e    *Error
		want string
	}{
		{"message only", &Error{ID: "x", Message: "Something failed"}, "Something failed"},
		{"with details", &Error{ID: "x", Message: "Something failed", Details: "disk full"}, "Something failed (disk full)"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.e.Error()
			if err == nil {
				t.Fatal("Error() = nil, want an error")
			}
			if got := err.Error(); got != tt.want {
				t.Errorf("Error().Error() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestError_String(t *testing.T) {
	tests := []struct {
		name string
		e    *Error
		want string
	}{
		{"empty", &Error{}, ""},
		{"message only", &Error{Message: "Oops"}, "Oops"},
		{"message and details", &Error{Message: "Oops", Details: "more"}, "Oops (more)"},
		{"details only", &Error{Details: "more"}, " (more)"},
		{"ID is not included", &Error{ID: "some-id", Message: "Oops"}, "Oops"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.e.String(); got != tt.want {
				t.Errorf("String() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestError_WithDetails(t *testing.T) {
	orig := &Error{ID: "x", Message: "Oops", Details: "old", Status: http.StatusConflict}
	got := orig.WithDetails("new")

	if want := (Error{ID: "x", Message: "Oops", Details: "new", Status: http.StatusConflict}); *got != want {
		t.Errorf("WithDetails() = %#v, want %#v", *got, want)
	}
	if got == orig {
		t.Error("WithDetails() returned the receiver, want a copy")
	}
	if orig.Details != "old" {
		t.Errorf("WithDetails() modified the receiver: Details = %q", orig.Details)
	}
}

func TestError_WithDetails_predefinedUnchanged(t *testing.T) {
	// Predefined errors are shared, so deriving from one must never alter it
	_ = ErrorNotFound.WithDetails("something")
	if ErrorNotFound.Details != "" {
		t.Errorf("ErrorNotFound.Details = %q after WithDetails(), want empty", ErrorNotFound.Details)
	}
}

func TestError_WithDetailsf(t *testing.T) {
	orig := &Error{ID: "x", Message: "Oops"}
	got := orig.WithDetailsf("%d items, %q", 3, "abc")

	if want := `3 items, "abc"`; got.Details != want {
		t.Errorf("WithDetailsf() Details = %q, want %q", got.Details, want)
	}
	if got == orig || orig.Details != "" {
		t.Error("WithDetailsf() must return a copy and leave the receiver intact")
	}
}

func TestError_WithStatus(t *testing.T) {
	orig := &Error{ID: "x", Message: "Oops", Details: "d"}
	got := orig.WithStatus(http.StatusTeapot)

	if want := (Error{ID: "x", Message: "Oops", Details: "d", Status: http.StatusTeapot}); *got != want {
		t.Errorf("WithStatus() = %#v, want %#v", *got, want)
	}
	if got == orig || orig.Status != 0 {
		t.Error("WithStatus() must return a copy and leave the receiver intact")
	}

	// Resetting the status to 0 brings back the default
	if code := got.WithStatus(0).StatusCode(); code != http.StatusBadRequest {
		t.Errorf("WithStatus(0).StatusCode() = %d, want %d", code, http.StatusBadRequest)
	}
}

func TestError_Matches(t *testing.T) {
	a := &Error{ID: "a", Message: "A", Status: http.StatusForbidden}
	tests := []struct {
		name  string
		e     *Error
		other *Error
		want  bool
	}{
		{"same instance         ", a, a, true},
		{"copy with details     ", a.WithDetails("x"), a, true},
		{"copy with status      ", a.WithStatus(http.StatusTeapot), a, true},
		{"other way round       ", a, a.WithDetails("x"), true},
		{"same ID, other message", &Error{ID: "a", Message: "Other"}, a, true},
		{"other ID              ", &Error{ID: "b", Message: "A"}, a, false},
		{"nil receiver          ", nil, a, false},
		{"nil other             ", a, nil, false},
		{"both nil              ", nil, nil, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.e.Matches(tt.other); got != tt.want {
				t.Errorf("Matches() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestError_StatusCode(t *testing.T) {
	tests := []struct {
		name string
		e    *Error
		want int
	}{
		{"unset defaults to 400", ErrorUserBanned, http.StatusBadRequest},
		{"explicit 4xx", ErrorUnknownHost, http.StatusForbidden},
		{"explicit 5xx", ErrorUnknown, http.StatusInternalServerError},
		{"explicit 400", &Error{Status: http.StatusBadRequest}, http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.e.StatusCode(); got != tt.want {
				t.Errorf("StatusCode() = %d, want %d", got, tt.want)
			}

			// The response must carry the same status
			rec := httptest.NewRecorder()
			tt.e.WriteResponse(rec, runtime.JSONProducer())
			if rec.Code != tt.want {
				t.Errorf("WriteResponse() status = %d, want %d", rec.Code, tt.want)
			}
		})
	}
}

func TestError_WriteResponse_body(t *testing.T) {
	tests := []struct {
		name string
		e    *Error
		want map[string]any
	}{
		{
			"all fields",
			&Error{ID: "some-id", Message: "Oops", Details: "more", Status: http.StatusConflict},
			map[string]any{"id": "some-id", "message": "Oops", "details": "more"},
		},
		{
			"empty message and details are omitted",
			&Error{ID: "some-id"},
			map[string]any{"id": "some-id"},
		},
		{
			"empty ID is kept",
			&Error{Message: "Oops"},
			map[string]any{"id": "", "message": "Oops"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tt.e.WriteResponse(rec, runtime.JSONProducer())

			// The status is only passed in the header, never in the body
			var got map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("response body %q isn't valid JSON: %v", rec.Body.String(), err)
			}
			if !maps.Equal(got, tt.want) {
				t.Errorf("response body = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestError_WriteResponse_producerFailure(t *testing.T) {
	ouch := errors.New("ouch")
	failing := runtime.ProducerFunc(func(io.Writer, any) error { return ouch })

	defer func() {
		if r := recover(); r != ouch {
			t.Errorf("WriteResponse() panicked with %v, want %v", r, ouch)
		}
	}()
	(&Error{ID: "x"}).WriteResponse(httptest.NewRecorder(), failing)
	t.Error("WriteResponse() didn't panic on a producer failure")
}

func TestErrorFrom(t *testing.T) {
	de := &testDisplayableError{msg: "Comment is too long", id: "too-long", details: "max 100", status: http.StatusUnprocessableEntity}
	deNoStatus := &testDisplayableError{msg: "Bad input", id: "bad-input"}
	want := Error{ID: "too-long", Message: "Comment is too long", Details: "max 100", Status: http.StatusUnprocessableEntity}

	tests := []struct {
		name       string
		err        error
		want       Error
		wantStatus int
	}{
		{"displayable error", de, want, http.StatusUnprocessableEntity},
		{"wrapped displayable error", fmt.Errorf("saving comment: %w", de), want, http.StatusUnprocessableEntity},
		{"joined displayable error", errors.Join(errors.New("first"), de), want, http.StatusUnprocessableEntity},
		{"displayable error without status", deNoStatus, Error{ID: "bad-input", Message: "Bad input"}, http.StatusBadRequest},
		{"plain error", errors.New("connection refused"), *ErrorUnknown, http.StatusInternalServerError},
		{"nil error", nil, *ErrorUnknown, http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ErrorFrom(tt.err)
			if *got != tt.want {
				t.Errorf("ErrorFrom() = %#v, want %#v", *got, tt.want)
			}
			if code := got.StatusCode(); code != tt.wantStatus {
				t.Errorf("ErrorFrom().StatusCode() = %d, want %d", code, tt.wantStatus)
			}
		})
	}
}

func TestErrorFrom_doesNotExposeDetailsOfPlainErrors(t *testing.T) {
	// Internals of a non-displayable error must never reach the client
	got := ErrorFrom(errors.New("pq: password authentication failed for user \"comentario\""))
	if got.Details != "" || got.Message != ErrorUnknown.Message {
		t.Errorf("ErrorFrom() = %#v, leaks the original error", *got)
	}
}
