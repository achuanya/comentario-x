package handlers

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-openapi/runtime"
	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func DomainAttrsUpdate(params api_general.DomainAttrsUpdateParams, user *data.User) middleware.Responder {
	// Verify the user is a superuser
	if errm := Verifier.UserIsSuperuser(user); errm != nil {
		return errm
	}

	// Find the domain
	d, errm := domainGet(data.UUIDOf(params.UUID))
	if errm != nil {
		return errm
	}

	// Apply the edit
	r, errm := attrEditApply(user, params.Body, svc.Services.DomainAttrStore(nil), &d.ID,
		func(tx *persistence.DatabaseTx, changes []plugin.AttrChange, force bool) error {
			if err := svc.Services.DomainService(tx).WithActor(user, correlationID(params.HTTPRequest)).UpdateAttrs(d, changes, force); err != nil {
				return err
			}

			// Post an audit record
			return audit(
				tx,
				user,
				params.HTTPRequest,
				svc.AuditDomainEvent("domain.attrs", d, auditAttrDetails(changes, force)).
					// Attributes are only edited, and seen, by superusers
					WithAudience(intf.AuditAudienceSuperuser))
		})
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainAttrsUpdateOK().WithPayload(r)
}

func DomainClear(params api_general.DomainClearParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Clear all domain's users/pages/comments
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.DomainService(tx).ClearByID(&d.ID); err != nil {
			return err
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditDomainEvent("domain.clear", d, nil))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainClearNoContent()
}

func DomainCount(params api_general.DomainCountParams, user *data.User) middleware.Responder {
	// Query domain count
	if cnt, err := svc.Services.DomainService(nil).CountForUser(&user.ID, conv.Value(params.Owner), conv.Value(params.Moderator)); err != nil {
		return newError(err)
	} else {
		// Succeeded
		return api_general.NewDomainCountOK().WithPayload(int64(cnt))
	}
}

// DomainDelete deletes an existing domain belonging to the current user
func DomainDelete(params api_general.DomainDeleteParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Delete the domain and all dependent objects
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.DomainService(tx).WithActor(user, correlationID(params.HTTPRequest)).DeleteByID(d); err != nil {
			return err
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditDomainEvent("domain.delete", d, nil))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainDeleteNoContent()
}

func DomainExport(params api_general.DomainExportParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Export the data
	var b []byte
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		var err error
		if b, err = svc.Services.ImportExportService(tx).Export(&d.ID, conv.Value(params.Avatars)); err != nil {
			return err
		}

		// Record the action: an export carries every comment and commenter of the domain off the instance
		return audit(
			tx,
			user,
			params.HTTPRequest,
			svc.AuditDomainEvent("domain.export", d, data.AuditDetails{"avatars": conv.Value(params.Avatars)}))
	}); err != nil {
		return newError(err)
	}

	// Succeeded. Send the data as a file
	return api_general.NewDomainExportOK().
		WithContentDisposition(
			fmt.Sprintf(
				`inline; filename="%s-%s.json.gz"`,
				strings.ReplaceAll(d.Host, ":", "-"),
				time.Now().UTC().Format("2006-01-02-15-04-05"))).
		WithPayload(io.NopCloser(bytes.NewReader(b)))
}

// DomainGet returns properties of a domain belonging to the current user
func DomainGet(params api_general.DomainGetParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, du, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, false)
	if errm != nil {
		return errm
	}

	// Fetch domain config
	cfg, err := svc.Services.DomainConfigService(nil).GetAll(&d.ID)
	if err != nil {
		return newError(err)
	}

	// Prepare a list of federated IdP IDs
	idps, err := svc.Services.DomainService(nil).ListDomainFederatedIdPs(&d.ID)
	if err != nil {
		return newError(err)
	}

	// Prepare a list of extensions, stripping their configuration according to the user's authorisation level
	exts, err := svc.Services.DomainService(nil).ListDomainExtensions(&d.ID)
	if err != nil {
		return newError(err)
	}
	for i, ex := range exts {
		exts[i] = ex.CloneWithClearance(user.IsSuperuser, du.IsAnOwner())
	}

	// If the user is a superuser, fetch domain attributes
	var attr intf.AttrValues
	if user.IsSuperuser {
		if attr, err = svc.Services.DomainAttrStore(nil).GetAll(&d.ID); err != nil {
			return newError(err)
		}
	}

	// Succeeded
	return api_general.NewDomainGetOK().WithPayload(&api_general.DomainGetOKBody{
		Attributes:      attr,
		Configuration:   cfg.ToDTO(),
		Domain:          d.ToDTO(),
		DomainUser:      du.ToDTO(),
		Extensions:      data.SliceToDTOs[*data.DomainExtension, *models.DomainExtension](exts),
		FederatedIdpIDs: idps,
	})
}

func DomainImport(params api_general.DomainImportParams, user *data.User) middleware.Responder {
	defer util.LogError(params.Data.Close, "DomainImport, defer Data.Close()")

	// Validate input file size
	file := params.Data.(*runtime.File).Data
	if size, err := file.Seek(0, io.SeekEnd); err != nil {
		return newError(fmt.Errorf("DomainImport(): failed to seek to input file end: %w", err))
	} else if size > int64(config.ServerConfig.MaxImportFileSize) {
		return exmodels.ErrorInputTooLarge.WithDetailsf("%d > %d", size, int(config.ServerConfig.MaxImportFileSize))
	} else if _, err := file.Seek(0, io.SeekStart); err != nil {
		return newError(fmt.Errorf("DomainImport(): failed to seek to input file start: %w", err))
	}

	// Read the entire data buffer into memory
	expData, err := io.ReadAll(params.Data)
	if err != nil {
		return newError(fmt.Errorf("DomainImport(): failed to read data buffer: %w", err))
	}

	// Detect data content type and decompress if needed
	ct := http.DetectContentType(expData)
	switch ct {
	case "application/x-gzip", "application/gzip":
		expData, err = util.DecompressGzip(expData)
	case "application/zip":
		expData, err = util.DecompressZip(expData)
	case "application/octet-stream":
		return exmodels.ErrorInvalidInputData.WithDetails("unsupported binary data format")
	}
	if err != nil {
		logger.Debugf("DomainImport(): failed to decompress data: %v", err)
		return exmodels.ErrorInvalidInputData.WithDetails("decompression failed")
	}

	// Find the domain and verify the user's privileges
	domain, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Perform import
	var res *svc.ImportResult
	if errm := svc.Services.WithTxEx(func(tx *persistence.DatabaseTx) *exmodels.Error {
		switch params.Source {
		case "comentario":
			res = svc.Services.ImportExportService(tx).Import(user, domain, expData)
			return nil

		case "disqus":
			res = svc.Services.ImportExportService(tx).ImportDisqus(user, domain, expData)
			return nil

		case "wordpress":
			res = svc.Services.ImportExportService(tx).ImportWordPress(user, domain, expData)
			return nil

		default:
			return exmodels.ErrorInvalidPropertyValue.WithDetailsf("unknown import source: %q", params.Source)
		}
	}); errm != nil {
		return errm
	}

	// Record the action. An import is committed even if it stopped halfway, so its entry says how far it got. The
	// import runs outside the transaction it's given (for want of one), so its entry is written outside one as well
	details := data.AuditDetails{
		"source":           params.Source,
		"usersAdded":       res.UsersAdded,
		"domainUsersAdded": res.DomainUsersAdded,
		"pagesAdded":       res.PagesAdded,
		"commentsImported": res.CommentsImported,
		"commentsSkipped":  res.CommentsSkipped,
	}
	if res.Error != nil {
		details["error"] = res.Error.Error()
	}
	auditDetached(
		user, params.HTTPRequest, svc.AuditDomainEvent("domain.import", domain, details), intf.AuditOutcomeSuccess)

	// Succeeded
	return api_general.NewDomainImportOK().WithPayload(res.ToDTO())
}

func DomainList(params api_general.DomainListParams, user *data.User) middleware.Responder {
	// Fetch domains the current user has access to
	ds, dus, err := svc.Services.DomainService(nil).ListByDomainUser(
		&user.ID, // Fetch domain users for the current user themselves
		&user.ID,
		user.IsSuperuser,
		false,
		conv.Value(params.Filter),
		conv.Value(params.SortBy),
		data.SortDirection(conv.Value(params.SortDesc)),
		data.PageIndex(params.Page))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainListOK().
		WithPayload(&api_general.DomainListOKBody{
			DomainUsers: data.SliceToDTOs[*data.DomainUser, *models.DomainUser](dus),
			Domains:     data.SliceToDTOs[*data.Domain, *models.Domain](ds),
		})
}

func DomainNew(params api_general.DomainNewParams, user *data.User) middleware.Responder {
	// Check if the user is allowed to add a domain
	if errm := Verifier.UserCanAddDomain(user); errm != nil {
		return errm
	}

	// Prepare a DB model
	d := &data.Domain{
		ID:          uuid.New(),
		CreatedTime: time.Now().UTC(),
	}
	d.FromDTO(params.Body.Domain)

	// Properly validate the domain's host (the Swagger pattern only performs a superficial check)
	if errm := Verifier.DomainHostCanBeAdded(d.Host); errm != nil {
		return errm

		// Validate the name
	} else if errm := Verifier.DomainName(d.Name); errm != nil {
		return errm

		// Validate domain configuration
	} else if errm := Verifier.DomainConfigItems(params.Body.Configuration); errm != nil {
		return errm

		// Validate identity providers
	} else if errm := Verifier.FederatedIdProviders(params.Body.FederatedIdpIDs); errm != nil {
		return errm
	}

	// Convert extensions
	exts, errm := domainConvertExtensions(params.Body.Extensions, nil)
	if errm != nil {
		return errm
	}

	// Run in a transaction
	err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		ds := svc.Services.DomainService(tx).WithActor(user, correlationID(params.HTTPRequest))
		return util.RunCheckErr([]util.ErrFunc{
			// Persist a new domain record in the database
			func() error { return ds.Create(&user.ID, d) },
			// Update domain config
			func() error {
				return svc.Services.DomainConfigService(tx).Update(&d.ID, &user.ID, data.DynConfigDTOsToMap(params.Body.Configuration))
			},
			// Store the domain's IdPs
			func() error { return ds.SaveIdPs(&d.ID, params.Body.FederatedIdpIDs) },
			// Store the domain's extensions
			func() error { return ds.SaveExtensions(&d.ID, exts) },
			// Record the action
			func() error {
				return audit(tx, user, params.HTTPRequest, svc.AuditDomainEvent("domain.create", d, nil))
			},
		})
	})
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainNewOK().WithPayload(d.ToDTO())
}

func DomainPurge(params api_general.DomainPurgeParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Purge comments
	var cnt int64
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		var e error
		if cnt, e = svc.Services.DomainService(tx).PurgeByID(&d.ID, params.Body.MarkedDeleted, params.Body.UserCreatedDeleted); e != nil {
			return e
		}

		// Post an audit record
		return audit(
			tx,
			user,
			params.HTTPRequest,
			svc.AuditDomainEvent(
				"domain.purge",
				d,
				data.AuditDetails{
					"markedDeleted":      params.Body.MarkedDeleted,
					"userCreatedDeleted": params.Body.UserCreatedDeleted,
					"countComments":      cnt,
				}))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainPurgeOK().WithPayload(&api_general.DomainPurgeOKBody{CommentCount: cnt})
}

func DomainSsoSecretNew(params api_general.DomainSsoSecretNewParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Generate a new SSO secret for the domain
	var ss string
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		var e error
		if ss, e = svc.Services.DomainService(tx).GenerateSSOSecret(&d.ID); e != nil {
			return e
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditDomainEvent("domain.ssoSecret.new", d, nil))
	}); err != nil {
		return newError(err)

	}

	// Succeeded
	return api_general.NewDomainSsoSecretNewOK().WithPayload(&api_general.DomainSsoSecretNewOKBody{SsoSecret: ss})
}

// DomainReadonly sets the domain's readonly state
func DomainReadonly(params api_general.DomainReadonlyParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm
	}

	// Update the domain status
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		newValue := conv.Value(params.Body.Readonly)
		if err := svc.Services.DomainService(tx).SetReadonly(&d.ID, newValue); err != nil {
			return err
		}

		// Post an audit record
		return audit(
			tx,
			user,
			params.HTTPRequest,
			svc.AuditDomainEvent("domain.readonly", d, data.AuditChanges{}.Add("readonly", d.IsReadonly, newValue).Details()))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainReadonlyNoContent()
}

func DomainUpdate(params api_general.DomainUpdateParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	domain, _, errm := domainGetWithUser(data.UUIDOf(params.UUID), user, true)
	if errm != nil {
		return errm

		// Verify the host isn't changing
	} else if string(params.Body.Domain.Host) != domain.Host {
		return exmodels.ErrorImmutableProperty.WithDetails("host")

		// Validate the name
	} else if errm := Verifier.DomainName(params.Body.Domain.Name); errm != nil {
		return errm

		// Validate domain configuration
	} else if errm := Verifier.DomainConfigItems(params.Body.Configuration); errm != nil {
		return errm

		// Validate identity providers
	} else if errm := Verifier.FederatedIdProviders(params.Body.FederatedIdpIDs); errm != nil {
		return errm
	}

	// Convert extensions, keeping the stored secrets sent back masked
	stored, err := svc.Services.DomainService(nil).ListDomainExtensions(&domain.ID)
	if err != nil {
		return newError(err)
	}
	exts, errm := domainConvertExtensions(params.Body.Extensions, stored)
	if errm != nil {
		return errm
	}

	// Update domain properties
	domain.FromDTO(params.Body.Domain)

	// Persist the updated properties
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		ds := svc.Services.DomainService(tx)
		return util.RunCheckErr([]util.ErrFunc{
			// Update the domain record in the database
			func() error { return ds.Update(domain) },
			// Update domain config
			func() error {
				return svc.Services.DomainConfigService(tx).Update(&domain.ID, &user.ID, data.DynConfigDTOsToMap(params.Body.Configuration))
			},
			// Store the domain's IdPs
			func() error { return ds.SaveIdPs(&domain.ID, params.Body.FederatedIdpIDs) },
			// Store the domain's extensions
			func() error { return ds.SaveExtensions(&domain.ID, exts) },
			// Record the action
			func() error {
				return audit(tx, user, params.HTTPRequest, svc.AuditDomainEvent("domain.update", domain, nil))
			},
		})
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainUpdateOK().WithPayload(domain.ToDTO())
}

// domainConvertExtensions converts domain extensions from DTOs into data models, verifying the given extensions are
// available, their configurations are valid, and they can be enabled together. stored lists the domain's currently
// stored extensions (nil for a new domain), whose secret values are kept wherever the DTO sends them back masked
func domainConvertExtensions(exIn []*models.DomainExtension, stored []*data.DomainExtension) ([]*data.DomainExtension, *exmodels.Error) {
	reg := svc.Services.DomainExtensionRegistry()
	var exOut []*data.DomainExtension
	for _, e := range exIn {
		// Check the extension is available
		ex := reg.Find(e.ID)
		if ex == nil {
			if _, known := data.DomainExtensions[e.ID]; !known {
				return nil, exmodels.ErrorInvalidPropertyValue.WithDetailsf("unknown extension (ID=%q)", e.ID)
			}
			return nil, exmodels.ErrorInvalidPropertyValue.WithDetailsf("extension (ID=%q) is disabled", e.ID)
		}

		// Restore masked secrets from the stored extension, then validate the resulting config
		ex.Config = e.Config
		var st *data.DomainExtension
		if i := slices.IndexFunc(stored, func(s *data.DomainExtension) bool { return s.ID == e.ID }); i >= 0 {
			st = stored[i]
		}
		if err := ex.UnmaskSecrets(st); err != nil {
			return nil, exmodels.ErrorInvalidPropertyValue.WithDetailsf("extension (ID=%q): %v", e.ID, err)
		}
		if err := ex.ValidateConfig(); err != nil {
			return nil, exmodels.ErrorInvalidPropertyValue.WithDetailsf("extension (ID=%q): %v", e.ID, err)
		}
		exOut = append(exOut, ex)
	}

	// Check the extensions can be enabled together
	if err := data.ValidateDomainExtensionSet(exOut); err != nil {
		return nil, exmodels.ErrorInvalidPropertyValue.WithDetails(err.Error())
	}
	return exOut, nil
}

// domainGet parses a string UUID and fetches the corresponding domain
func domainGet(domainID *uuid.UUID) (*data.Domain, *exmodels.Error) {
	// Find the domain
	if domain, err := svc.Services.DomainService(nil).FindByID(domainID); err != nil {
		return nil, newError(err)

	} else {
		// Succeeded
		return domain, nil
	}
}

// domainGetWithUser parses a string UUID and fetches the corresponding domain and its user, optionally verifying they
// are allowed to manage the domain
func domainGetWithUser(domainID *uuid.UUID, user *data.User, checkCanManage bool) (*data.Domain, *data.DomainUser, *exmodels.Error) {
	// Find the domain and domain user
	if domain, domainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(domainID, &user.ID, false); err != nil {
		return nil, nil, newError(err)

	} else {
		// Verify the user can manage the domain, if necessary
		if checkCanManage {
			if errm := Verifier.UserCanManageDomain(user, domainUser); errm != nil {
				return nil, nil, errm
			}

			// If no user record is present, the user isn't allowed to view the domain at all (unless it's a superuser)
		} else if !user.IsSuperuser && domainUser == nil {
			return nil, nil, exmodels.ErrorUnauthorized.WithStatus(http.StatusForbidden)
		}

		// Apply the user's authorisations
		domain = domain.CloneWithClearance(user.IsSuperuser, domainUser.IsAnOwner())

		// Succeeded
		return domain, domainUser, nil
	}
}
