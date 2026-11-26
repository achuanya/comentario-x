import { Component, inject } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faGitlab, faLinkedin, faXTwitter } from '@fortawesome/free-brands-svg-icons';
import { DocsService } from '../_services/docs.service';
import { Paths } from '../_utils/consts';
import { ConfigService } from '../_services/config.service';
import { PluginService } from '../_modules/plugin/_services/plugin.service';
import { PrincipalService } from '../_services/principal.service';
import { VersionService } from '../_modules/manage/_services/version.service';

@Component({
    selector: 'app-footer',
    templateUrl: './footer.component.html',
    styleUrls: ['./footer.component.scss'],
    imports: [
        RouterLink,
        FaIconComponent,
        RouterLinkActive,
        NgOptimizedImage,
    ],
})
export class FooterComponent {

    readonly docsSvc = inject(DocsService);
    readonly config  = inject(ConfigService).staticConfig;

    /** Authenticated principal, if any. */
    readonly principal = inject(PrincipalService).principal;

    /** Current Comentario version, only available for a superuser or domain owner. */
    readonly version = inject(VersionService).current;

    readonly Paths = Paths;
    readonly year = new Date().getFullYear();

    /** UI plugs destined for the footer. */
    readonly plugs = inject(PluginService).uiPlugsForLocation('footer.menu');

    /** Logo to show: the host's own, or its replacement supplied by a plugin. */
    readonly logo = inject(PluginService).logo();

    // Icons
    readonly faGitlab   = faGitlab;
    readonly faLinkedin = faLinkedin;
    readonly faXTwitter = faXTwitter;
}
