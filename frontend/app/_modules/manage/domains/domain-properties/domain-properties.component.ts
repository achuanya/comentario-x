import { Component, computed, inject } from '@angular/core';
import { DecimalPipe, KeyValuePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faEdit, faFileContract, faPuzzlePiece, faTags, faTicket } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, DomainExtension, FederatedIdentityProvider } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { DomainBadgeComponent } from '../../badges/domain-badge/domain-badge.component';
import { DomainInstallComponent } from './domain-install/domain-install.component';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { ExternalLinkDirective } from '../../../tools/_directives/external-link.directive';
import { CheckmarkComponent } from '../../../tools/checkmark/checkmark.component';
import { CommentSortPipe } from '../../_pipes/comment-sort.pipe';
import { DynConfigSectionNamePipe } from '../../_pipes/dyn-config-section-name.pipe';
import { DynConfigItemNamePipe } from '../../_pipes/dyn-config-item-name.pipe';
import { DynConfigItemValueComponent } from '../../dyn-config-item-value/dyn-config-item-value.component';
import { InfoIconComponent } from '../../../tools/info-icon/info-icon.component';
import { IdentityProviderIconComponent } from '../../../tools/identity-provider-icon/identity-provider-icon.component';
import { ModeratorNotifyPolicyPipe } from '../../_pipes/moderator-notify-policy.pipe';
import { DatetimePipe } from '../../_pipes/datetime.pipe';
import { AttributeTableComponent } from '../../attribute-table/attribute-table.component';
import { NoDataComponent } from '../../../tools/no-data/no-data.component';
import { DomainRssLinkComponent } from '../domain-rss-link/domain-rss-link.component';
import { CopyTextDirective } from '../../../tools/_directives/copy-text.directive';
import { resValue } from '../../../../_utils/resource';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';
import { NoticeComponent } from '../../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../../audit/audit-entry-list/audit-entry-list.component';

@Component({
    selector: 'app-domain-properties',
    templateUrl: './domain-properties.component.html',
    imports: [
        DomainBadgeComponent,
        DomainInstallComponent,
        SpinnerDirective,
        RouterLink,
        FaIconComponent,
        ExternalLinkDirective,
        CheckmarkComponent,
        CommentSortPipe,
        KeyValuePipe,
        DynConfigSectionNamePipe,
        DynConfigItemNamePipe,
        DynConfigItemValueComponent,
        InfoIconComponent,
        IdentityProviderIconComponent,
        ModeratorNotifyPolicyPipe,
        DatetimePipe,
        DecimalPipe,
        AttributeTableComponent,
        NoDataComponent,
        DomainRssLinkComponent,
        CopyTextDirective,
        PluginPlugComponent,
        NoticeComponent,
        NoticeOutletComponent,
        AuditEntryListComponent,
    ],
})
export class DomainPropertiesComponent {

    private readonly api               = inject(ApiGeneralService);
    private readonly configSvc         = inject(ConfigService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);
    private readonly pluginSvc         = inject(PluginService);

    /** Domain/user metadata. */
    readonly domainMeta = this.domainSelectorSvc.domainMeta;

    /** Whether any specific moderator approval policy is in place. */
    readonly hasApprovalPolicy = computed<boolean>(() => {
        const d = this.domainMeta().domain;
        return !!d && !!(
            d.modAnonymous ||
            d.modAuthenticated ||
            d.modNumComments ||
            d.modUserAgeDays ||
            d.modImages ||
            d.modLinks);
    });

    /** Whether webhooks are (statically) enabled on this instance at all. */
    readonly webhooksAvailable = this.configSvc.staticConfig.webhooksEnabled;

    /** List of federated identity providers configured in the domain. */
    readonly fedIdps = computed<FederatedIdentityProvider[] | undefined>(() => {
        // Only keep those federated identity providers available globally
        const domainIdpIds = this.domainMeta().federatedIdpIds;
        return this.configSvc.staticConfig.federatedIdps?.filter(idp => domainIdpIds?.includes(idp.id));
    });

    /** Enabled domain extensions. */
    readonly extensions = computed<DomainExtension[] | undefined>(() => {
        // Only keep those extensions available globally
        const domainExts = this.domainMeta().extensions;
        return resValue(this.configSvc.rsExtensions)?.filter(ex => domainExts?.some(me => me.id === ex.id));
    });

    /** Enabled CAPTCHA extension, if any. undefined until the extensions are known, null if there's none. */
    readonly captchaExtension = computed<DomainExtension | null | undefined>(() =>
        this.extensions()?.find(ex => ex.kind === 'captcha') ?? (this.extensions() ? null : undefined));

    /** Whether to warn the user about the shutdown of the Perspective service, which the domain they manage relies on. */
    readonly perspectiveShutdown = computed<boolean>(() =>
        this.domainMeta().canManageDomain && !!this.extensions()?.some(ex => ex.id === 'perspective'));

    /** Plugin plugs to render below the title. */
    readonly headerPlugs = this.pluginSvc.uiPlugsForLocation('domain.details.header');

    /** Plugin pages of the domain to offer a button for: those with a label to put on it. */
    readonly pagePlugs = this.pluginSvc.uiPlugsForLocation('domain.page')?.filter(p => p.label && p.path);

    /** Plugin plugs to render below the domain management buttons. */
    readonly buttonPlugs = this.pluginSvc.uiPlugsForLocation('domain.details.buttons');

    /** Source of the domain's latest audit entries, if the user can manage the domain. */
    readonly auditSource = computed<AuditEntrySource | undefined>(() => {
        const meta = this.domainMeta();
        const id = meta.domain?.id;
        return id && meta.canManageDomain ? (before => this.api.domainAuditList(id, before)) : undefined;
    });

    /** Whether the domain data is being loaded. */
    readonly domainLoading = this.domainSelectorSvc.domainLoading;

    // Icons
    readonly faEdit         = faEdit;
    readonly faFileContract = faFileContract;
    readonly faPuzzlePiece  = faPuzzlePiece;
    readonly faTags         = faTags;
    readonly faTicket       = faTicket;
}
