import { Component, computed, input } from '@angular/core';
import { FieldTree, FormField } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { DomainExtension, DomainExtensionKind } from '../../../../../../generated-api';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { ConfiguredDomainExtension, DomainEditModel } from '../domain-edit-model';
import { ValidationErrorsDirective } from '../../../../tools/validation-errors/validation-errors.directive';
import { NoticeComponent } from '../../../../tools/notice/notice.component';

@Component({
    selector: 'app-domain-edit-extensions',
    templateUrl: './domain-edit-extensions.component.html',
    imports: [
        NoticeComponent,
        FaIconComponent,
        NoDataComponent,
        FormField,
        ValidationErrorsDirective,
    ],
})
export class DomainEditExtensionsComponent {

    /** Domain settings field tree. */
    readonly fieldTree = input.required<FieldTree<DomainEditModel>>();

    /** Domain extensions enabled on the current instance. */
    readonly extensions = input<DomainExtension[]>();

    /** Extensions grouped by kind, in the order the kinds first appear. */
    readonly groups = computed<ExtensionGroup[]>(() => {
        const groups = new Map<DomainExtensionKind | undefined, ExtensionGroup>();
        this.extensions()?.forEach(e => {
            const g = groups.get(e.kind);
            if (g) {
                g.extensions.push(e);
            } else {
                groups.set(e.kind, {kind: e.kind, exclusive: !!e.exclusive, extensions: [e]});
            }
        });
        return [...groups.values()];
    });

    // Icons
    readonly faExclamationTriangle = faExclamationTriangle;

    /**
     * Handle a change of an extension's enabled state: enabling an extension of an exclusive kind disables the other
     * extensions of the same kind.
     * @param ext Extension whose state has changed.
     * @param enabled Whether the extension has been enabled.
     */
    enabledChanged(ext: DomainExtension, enabled: boolean) {
        if (enabled && ext.exclusive) {
            this.extensions()
                ?.filter(e => e.kind === ext.kind && e.id !== ext.id)
                .forEach(e => this.extTreeFor(e).enabled().value.set(false));
        }
    }

    /**
     * Whether the given extension has any secret parameters.
     * @param ext Extension to check.
     */
    hasSecrets(ext: DomainExtension): boolean {
        return !!ext.params?.some(p => p.secret);
    }

    /**
     * Find and return a form field tree for the given extension by its ID.
     * @param ext Extension to get a field tree for.
     */
    extTreeFor(ext: DomainExtension): FieldTree<ConfiguredDomainExtension> {
        return this.fieldTree().extensions[ext.id];
    }

    /**
     * Get a HTML-safe ID for an extension. Replaces all dots with hyphens.
     * @param ext Extension to get ID for.
     */
    htmlIdFor(ext: DomainExtension): string {
        return `extension-${ext.id.replaceAll('.', '-')}`;
    }
}

/** Extensions of the same kind. */
interface ExtensionGroup {
    kind?:      DomainExtensionKind;
    exclusive:  boolean;
    extensions: DomainExtension[];
}
