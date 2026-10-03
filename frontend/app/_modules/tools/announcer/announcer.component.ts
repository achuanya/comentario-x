import { Component, computed, inject } from '@angular/core';
import { AnnounceService } from '../../../_services/announce.service';
import { ServerMessageComponent } from '../server-message/server-message.component';

/**
 * Live region reading out AnnounceService's messages without showing them. The app renders one, and a modal notice's
 * dialog another: a modal dialog makes the rest of the page inert, the app's live region included.
 */
@Component({
    selector: 'app-announcer',
    templateUrl: './announcer.component.html',
    imports: [
        ServerMessageComponent,
    ],
})
export class AnnouncerComponent {

    private readonly announceSvc = inject(AnnounceService);

    /** Message currently in the live region, as a list of at most one. */
    readonly announcements = computed(() => {
        const a = this.announceSvc.current();
        return a ? [a] : [];
    });
}
