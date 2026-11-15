package svc

import (
	"fmt"
	"slices"
	"strings"
	"sync"

	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/data"
)

// DomainExtensionRegistry keeps track of the domain extensions available on this instance. Each service that
// implements a kind of extension registers the extensions it provides on initialisation
type DomainExtensionRegistry interface {
	// Find returns a copy of the available extension with the given ID, carrying its default configuration, or nil if
	// there's no such extension available
	Find(id models.DomainExtensionID) *data.DomainExtension
	// List returns copies of all available extensions, carrying their default configurations, sorted by ID
	List() []*data.DomainExtension
	// Register makes the known extension with the given ID available. keyProvided tells whether an API key for it is
	// configured at the instance level
	Register(id models.DomainExtensionID, keyProvided bool) error
}

//----------------------------------------------------------------------------------------------------------------------

// domainExtensionRegistry is a blueprint DomainExtensionRegistry implementation
type domainExtensionRegistry struct {
	mu   sync.RWMutex
	exts map[models.DomainExtensionID]*data.DomainExtension
}

// newDomainExtensionRegistry returns a new, empty domainExtensionRegistry
func newDomainExtensionRegistry() *domainExtensionRegistry {
	return &domainExtensionRegistry{exts: make(map[models.DomainExtensionID]*data.DomainExtension)}
}

func (r *domainExtensionRegistry) Find(id models.DomainExtensionID) *data.DomainExtension {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if de, ok := r.exts[id]; ok {
		return r.clone(de)
	}
	return nil
}

func (r *domainExtensionRegistry) List() []*data.DomainExtension {
	r.mu.RLock()
	defer r.mu.RUnlock()
	res := make([]*data.DomainExtension, 0, len(r.exts))
	for _, de := range r.exts {
		res = append(res, r.clone(de))
	}
	slices.SortFunc(res, func(a, b *data.DomainExtension) int { return strings.Compare(string(a.ID), string(b.ID)) })
	return res
}

func (r *domainExtensionRegistry) Register(id models.DomainExtensionID, keyProvided bool) error {
	def, ok := data.DomainExtensions[id]
	if !ok {
		return fmt.Errorf("unknown domain extension %q", id)
	}
	de := *def
	de.KeyProvided = keyProvided
	r.mu.Lock()
	defer r.mu.Unlock()
	r.exts[id] = &de
	return nil
}

// clone returns a copy of the given extension, carrying its default configuration
func (r *domainExtensionRegistry) clone(de *data.DomainExtension) *data.DomainExtension {
	c := *de
	c.Params = slices.Clone(de.Params)
	c.Config = de.DefaultConfig()
	return &c
}
