import { AfterViewInit, Component, computed, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, RouteConfigLoadEnd, RouteConfigLoadStart, Router, RouterOutlet } from '@angular/router';
import { Subscription, timer } from 'rxjs';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { SpinnerDirective } from '../_modules/tools/_directives/spinner.directive';
import { NavbarComponent } from '../navbar/navbar.component';
import { NoticeOutletComponent } from '../_modules/tools/notice-outlet/notice-outlet.component';
import { FooterComponent } from '../footer/footer.component';
import { ServerMessageComponent } from '../_modules/tools/server-message/server-message.component';
import { AnnounceService } from '../_services/announce.service';

@UntilDestroy()
@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.scss'],
    imports: [
        SpinnerDirective,
        NavbarComponent,
        NoticeOutletComponent,
        RouterOutlet,
        FooterComponent,
        ServerMessageComponent,
    ],
})
export class AppComponent implements AfterViewInit {

    private readonly doc         = inject<Document>(DOCUMENT);
    private readonly modalSvc    = inject(NgbModal);
    private readonly announceSvc = inject(AnnounceService);

    /** Message currently in the live region, as a list of at most one. */
    readonly announcements = computed(() => {
        const a = this.announceSvc.current();
        return a ? [a] : [];
    });

    title = 'Comentario';
    hasSidebar = false;

    /** Whether a module is being lazy-loaded. */
    moduleLoading = false;
    moduleLoadingSub?: Subscription;

    constructor() {
        // Subscribe to route changes
        inject(Router).events
            .pipe(untilDestroyed(this))
            .subscribe(event => {
                switch (true) {
                    // After a route change
                    case event instanceof NavigationEnd:
                        // Close any open modal
                        this.modalSvc.dismissAll();

                        // The sidebar is visible if we're inside the Control Center
                        this.hasSidebar = event.url.startsWith('/manage');
                        break;

                    // Lazy-loading a module starting
                    case event instanceof RouteConfigLoadStart:
                        this.moduleLoadingSub = timer(200).subscribe(() => this.moduleLoading = true);
                        break;

                    // Lazy-loading a module ended
                    case event instanceof RouteConfigLoadEnd:
                        this.moduleLoadingSub?.unsubscribe();
                        this.moduleLoadingSub = undefined;
                        this.moduleLoading = false;
                        break;
                }
            });

    }

    ngAfterViewInit(): void {
        // Remove the preloader spinner
        this.doc.body.classList.remove('is-spinning-lg');
    }
}
