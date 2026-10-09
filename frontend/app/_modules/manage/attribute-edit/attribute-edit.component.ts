import { Component, computed, inject, input, linkedSignal, output, signal, TemplateRef, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { applyEach, disabled, form, FormField, FormRoot, maxLength, required, validate } from '@angular/forms/signals';
import { Observable } from 'rxjs';
import { faPlus, faTrashAlt, faUndo } from '@fortawesome/free-solid-svg-icons';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { AttrChange, AttrEditNotification, AttrEditRequest, AttrEditResult } from '../../../../generated-api';
import { processingStatus } from '../../../_utils/processing-status';
import { DialogService } from '../_services/dialog.service';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { SubmitFormDirective } from '../../tools/_directives/submit-form.directive';
import { ValidationErrorsDirective } from '../../tools/validation-errors/validation-errors.directive';
import { NoDataComponent } from '../../tools/no-data/no-data.component';

/** A row of the attribute edit form. */
interface AttrRow {
    /** Attribute key. */
    key: string;
    /** Value the attribute had when the editing started, empty for an added attribute. */
    oldValue: string;
    /** Value being edited. */
    value: string;
    /** Whether the attribute has been added in the editor. */
    added: boolean;
    /** Whether the attribute is to be removed. */
    removed: boolean;
}

/**
 * Form for a superuser's direct edit of the attributes of a user or a domain, which lets the user decide whether to
 * apply the edit anyway should plugins object to it.
 */
@Component({
    selector: 'app-attribute-edit',
    templateUrl: './attribute-edit.component.html',
    imports: [
        RouterLink,
        FaIconComponent,
        FormRoot,
        FormField,
        SpinnerDirective,
        SubmitFormDirective,
        ValidationErrorsDirective,
        NoDataComponent,
    ],
})
export class AttributeEditComponent {

    private readonly dialogSvc = inject(DialogService);

    /** Attributes to edit. */
    readonly attributes = input<Record<string, string>>();

    /** Function that applies the edit. */
    readonly update = input.required<(req: AttrEditRequest) => Observable<AttrEditResult>>();

    /** Emitted once the edit has been applied, after the tick on the Save button. */
    readonly updated = output();

    readonly saving = processingStatus();

    /** Objections plugins have raised to the edit being saved. */
    readonly objections = signal<AttrEditNotification[]>([]);

    readonly editModel = linkedSignal<{rows: AttrRow[]}>(() => ({
        rows: Object.entries(this.attributes() ?? {})
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]) => ({key, oldValue: value, value, added: false, removed: false})),
    }));

    readonly editForm = form(
        this.editModel,
        path => {
            applyEach(path.rows, row => {
                required(row.key, {when: ({valueOf}) => valueOf(row.added)});
                maxLength(row.key, 255);
                maxLength(row.value, 4096);
                validate(row.key, ({value, valueOf}) => {
                    const k = value();
                    if (k !== k.trim()) {
                        return {kind: 'keySpace', message: $localize`Key must not start or end with a space.`};
                    }
                    return k && valueOf(path.rows).filter(r => r.key === k).length > 1 ?
                        {kind: 'keyDuplicate', message: $localize`This key is already used.`} :
                        null;
                });
                disabled(row.value, {when: ({valueOf}) => valueOf(row.removed)});
            });
        },
        {submission: {action: () => this.save()}});

    /** Changes the form currently amounts to. */
    readonly changes = computed<AttrChange[]>(() =>
        this.editModel().rows
            .map(r => ({key: r.key, oldValue: r.oldValue, newValue: r.removed ? '' : r.value}))
            .filter(c => c.key && c.newValue !== c.oldValue));

    readonly removeTitle  = $localize`Remove`;
    readonly restoreTitle = $localize`Restore`;

    /** Template for the content of the objections dialog. */
    private readonly objectionsDlg = viewChild.required<TemplateRef<any>>('objectionsDlg');

    // Icons
    readonly faPlus     = faPlus;
    readonly faTrashAlt = faTrashAlt;
    readonly faUndo     = faUndo;

    /**
     * Add an empty row for a new attribute.
     */
    add() {
        this.editModel.update(m => ({rows: [...m.rows, {key: '', oldValue: '', value: '', added: true, removed: false}]}));
    }

    /**
     * Toggle the removal of the attribute with the given index: an added one is dropped right away, an existing one is
     * marked for removal (or unmarked).
     */
    toggleRemove(index: number) {
        this.editModel.update(m => ({
            rows: m.rows[index].added ?
                m.rows.filter((_, i) => i !== index) :
                m.rows.map((r, i) => i === index ? {...r, removed: !r.removed} : r),
        }));
    }

    /**
     * Save the changes, letting the user decide whether to apply them anyway should plugins object.
     */
    async save() {
        const changes = this.changes();
        if (!changes.length) {
            return;
        }

        // Try to apply the edit
        const update = this.update();
        const done = (r: AttrEditResult) => r.applied ? 'data-saved' : undefined;
        const r = await this.saving.run(update({changes}), {done});

        // If plugins object, show the objections and ask whether to apply the edit regardless
        if (!r.applied) {
            this.objections.set(r.notifications ?? []);
            if (!await this.dialogSvc.confirm(this.objectionsDlg(), $localize`Apply anyway`, {title: $localize`Changes not applied`})) {
                return;
            }
            await this.saving.run(update({changes, force: true}), {done});
        }

        // Let the owner move on after the tick, unless the user already has
        if (await this.saving.afterDone()) {
            this.updated.emit();
        }
    }
}
