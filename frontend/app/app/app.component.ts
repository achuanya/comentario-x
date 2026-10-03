import { AfterViewInit, Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DOCUMENT } from '@angular/common';
import { NavigationEnd, RouteConfigLoadEnd, RouteConfigLoadStart, Router, RouterOutlet } from '@angular/router';
import { Subscription, timer } from 'rxjs';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { SpinnerDirective } from '../_modules/tools/_directives/spinner.directive';
import { NavbarComponent } from '../navbar/navbar.component';
import { NoticeOutletComponent } from '../_modules/tools/notice-outlet/notice-outlet.component';
import { FooterComponent } from '../footer/footer.component';
import { AnnouncerComponent } from '../_modules/tools/announcer/announcer.component';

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
        AnnouncerComponent,
    ],
})
export class AppComponent implements AfterViewInit {

    private readonly doc      = inject<Document>(DOCUMENT);
    private readonly modalSvc = inject(NgbModal);

    title = 'Comentario';
    hasSidebar = false;

    /** Whether a module is being lazy-loaded. */
    moduleLoading = false;
    moduleLoadingSub?: Subscription;

    constructor() {
        // Subscribe to route changes
        inject(Router).events
            .pipe(takeUntilDestroyed())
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
