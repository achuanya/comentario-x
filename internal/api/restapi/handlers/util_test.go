package handlers

import (
	"errors"
	"net/http"
	"testing"

	"gitlab.com/comentario/comentario/internal/svc"
)

func Test_newError(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want int
	}{
		{"client error", svc.ErrNotFound, http.StatusNotFound},
		{"client error, wrapped", errors.Join(errors.New("lookup"), svc.ErrCommentTooLong), http.StatusUnprocessableEntity},
		{"server error", errors.New("connection refused"), http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := newError(tt.err).StatusCode(); got != tt.want {
				t.Errorf("newError().StatusCode() = %d, want %d", got, tt.want)
			}
		})
	}
}
