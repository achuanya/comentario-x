import { Component, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ConfigService } from '../../../../_services/config.service';
import { ExternalLinkDirective } from '../../../tools/_directives/external-link.directive';
import { DatetimePipe } from '../../_pipes/datetime.pipe';
import { InfoIconComponent } from '../../../tools/info-icon/info-icon.component';
import { IdentityProviderIconComponent } from '../../../tools/identity-provider-icon/identity-provider-icon.component';
import { CheckmarkComponent } from '../../../tools/checkmark/checkmark.component';
import { NoticeComponent } from '../../../tools/notice/notice.component';
import { VersionService } from '../../_services/version.service';

@Component({
    selector: 'app-static-config',
    templateUrl: './static-config.component.html',
    imports: [
        ExternalLinkDirective,
        DatetimePipe,
        InfoIconComponent,
        IdentityProviderIconComponent,
        CheckmarkComponent,
        DecimalPipe,
        NoticeComponent,
    ],
})
export class StaticConfigComponent {

    private readonly configSvc  = inject(ConfigService);
    private readonly versionSvc = inject(VersionService);

    readonly rsExtensions = this.configSvc.rsExtensions;
    readonly versions = this.versionSvc.versions;
    readonly isUpgradable = this.versionSvc.isUpgradable;
    readonly latestRelease = this.versionSvc.latestRelease;

    readonly cfg = this.configSvc.staticConfig;
}
