import { Component, inject, signal } from '@angular/core';
import { FieldTree, form, FormField, FormRoot } from '@angular/forms/signals';
import { DOCUMENT } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { ApiGeneralService, Domain } from '../../../../../generated-api';
import { processingStatus } from '../../../../_utils/processing-status';
import { Paths } from '../../../../_utils/consts';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { SubmitFormDirective } from '../../../tools/_directives/submit-form.directive';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';

@Component({
    selector: 'app-domain-export',
    templateUrl: './domain-export.component.html',
    imports: [
        RouterLink,
        SpinnerDirective,
        FormRoot,
        SubmitFormDirective,
        FormField,
        NoticeOutletComponent,
    ],
})
export class DomainExportComponent {

    private readonly doc      = inject<Document>(DOCUMENT);
    private readonly router   = inject(Router);
    private readonly api      = inject(ApiGeneralService);

    /** The current domain/user metadata. */
    readonly domain = inject(DomainSelectorService).domain;

    readonly domainExportModel = signal({exportAvatars: true});

    readonly domainExportForm = form(this.domainExportModel, {submission: {action: f => this.submit(f)}});

    readonly exporting = processingStatus();

    readonly Paths = Paths;

    async submit(form: FieldTree<ReturnType<typeof this.domainExportModel>>) {
        const domain = this.domain();
        if (!domain) {
            return;
        }

        // Trigger an export, then download it as soon as it's there, and go back after the tick
        await this.exporting.runAsync(
            this.api.domainExport(domain.id!, form().value().exportAvatars).pipe(tap(blob => this.download(domain, blob))),
            {done: 'file-downloaded'});

        // Go back to the operations page after the tick, unless the user has already moved on
        if (await this.exporting.afterDone()) {
            await this.router.navigate([Paths.manage.domains, domain.id, 'operations']);
        }
    }

    /**
     * Have the browser download the given exported data.
     */
    private download(domain: Domain, blob: Blob) {
        // Create a link element, with a filename
        const a = this.doc.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${domain.host}-${new Date().toISOString()}.json.gz`.replaceAll(':', '');

        // "Click" the link: this should cause a file download
        a.click();

        // Cleanup
        URL.revokeObjectURL(a.href);
    }
}
