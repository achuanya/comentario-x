package svc

import (
	"testing"

	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/data"
)

func Test_domainExtensionRegistry(t *testing.T) {
	r := newDomainExtensionRegistry()

	// Nothing is available initially
	if got := r.List(); len(got) != 0 {
		t.Errorf("List() on an empty registry = %v, want none", got)
	}
	if got := r.Find(models.DomainExtensionIDAkismet); got != nil {
		t.Errorf("Find() on an empty registry = %v, want nil", got)
	}

	// Unknown extensions can't be registered
	if err := r.Register("bogus", false); err == nil {
		t.Error("Register() of an unknown extension succeeded, want an error")
	}

	// Register two known extensions, out of order
	if err := r.Register(models.DomainExtensionIDPerspective, false); err != nil {
		t.Fatalf("Register() = %v", err)
	}
	if err := r.Register(models.DomainExtensionIDAkismet, true); err != nil {
		t.Fatalf("Register() = %v", err)
	}

	// Find returns a copy carrying the default config and the key status
	ak := r.Find(models.DomainExtensionIDAkismet)
	if ak == nil {
		t.Fatal("Find() = nil, want Akismet")
	}
	if ak.Config != "#apiKey=..." || !ak.KeyProvided || ak.Kind != models.DomainExtensionKindCommentScanner {
		t.Errorf("Find() = %+v, want default config, a provided key, and the scanner kind", ak)
	}
	if r.Find(models.DomainExtensionIDAPILayerDotSpamChecker) != nil {
		t.Error("Find() returned an extension that wasn't registered")
	}

	// Changing the copy affects neither the registry nor the catalogue
	ak.Config = "apiKey=x"
	ak.Params[0].Name = "changed"
	if got := r.Find(models.DomainExtensionIDAkismet); got.Config != "#apiKey=..." || got.Params[0].Name != "apiKey" {
		t.Errorf("Find() after changing a copy = %+v, want it unchanged", got)
	}
	if def := data.DomainExtensions[models.DomainExtensionIDAkismet]; def.Params[0].Name != "apiKey" || def.KeyProvided {
		t.Errorf("catalogue entry = %+v, want it unchanged", def)
	}

	// List returns the available extensions sorted by ID
	got := r.List()
	if len(got) != 2 || got[0].ID != models.DomainExtensionIDAkismet || got[1].ID != models.DomainExtensionIDPerspective {
		t.Errorf("List() = %v, want Akismet and Perspective, in that order", got)
	}
}
