import { Pipe, PipeTransform } from '@angular/core';

/**
 * Resolves the type of the object an audit entry acted on into a human-readable name. Unknown types (such as a plugin's
 * own ones) are returned as-is.
 */
@Pipe({
    name: 'auditObjectType',
})
export class AuditObjectTypePipe implements PipeTransform {

    static readonly NAMES: Record<string, string> = {
        user:    $localize`User`,
        domain:  $localize`Domain`,
        page:    $localize`Page`,
        comment: $localize`Comment`,
        webhook: $localize`Webhook`,
        config:  $localize`Configuration`,
    };

    transform(value: string | null | undefined): string {
        return value ? (AuditObjectTypePipe.NAMES[value] ?? value) : '';
    }
}
