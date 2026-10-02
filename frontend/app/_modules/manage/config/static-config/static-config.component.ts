import { Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ConfigService } from '../../../../_services/config.service';
import { ExternalLinkDirective } from '../../../tools/_directives/external-link.directive';
import { UpdatesBadgeComponent } from '../../badges/updates-badge/updates-badge.component';
import { DatetimePipe } from '../../_pipes/datetime.pipe';
import { InfoIconComponent } from '../../../tools/info-icon/info-icon.component';
import { IdentityProviderIconComponent } from '../../../tools/identity-provider-icon/identity-provider-icon.component';
import { CheckmarkComponent } from '../../../tools/checkmark/checkmark.component';
import { NoticeComponent } from '../../../tools/notice/notice.component';

@Component({
    selector: 'app-static-config',
    templateUrl: './static-config.component.html',
    imports: [
        ExternalLinkDirective,
        UpdatesBadgeComponent,
        DatetimePipe,
        InfoIconComponent,
        IdentityProviderIconComponent,
        CheckmarkComponent,
        DecimalPipe,
        NoticeComponent,
    ],
})
export class StaticConfigComponent {

    private readonly configSvc = inject(ConfigService);

    readonly rsExtensions = this.configSvc.rsExtensions;
    readonly isUpgradable = this.configSvc.isUpgradable;
    readonly latestRelease = this.configSvc.latestRelease;

    readonly cfg = this.configSvc.staticConfig;
}
