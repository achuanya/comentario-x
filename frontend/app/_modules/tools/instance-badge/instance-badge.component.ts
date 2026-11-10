import { Component, inject } from '@angular/core';
import { ConfigService } from '../../../_services/config.service';

/**
 * Small badge displaying the instance label (if any), centred along the bottom edge of the logo. It's positioned against
 * its closest positioned ancestor, which is expected to be the size of the logo.
 */
@Component({
    selector: 'app-instance-badge',
    templateUrl: './instance-badge.component.html',
    styleUrls: ['./instance-badge.component.scss'],
})
export class InstanceBadgeComponent {

    readonly label = inject(ConfigService).staticConfig.instanceLabel;
}
