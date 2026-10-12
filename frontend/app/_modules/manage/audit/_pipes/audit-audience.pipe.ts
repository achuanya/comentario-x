import { Pipe, PipeTransform } from '@angular/core';
import { AuditEntry } from '../../../../../generated-api';

/**
 * Resolves the audience of an audit entry, i.e. who may read it, into a human-readable name.
 */
@Pipe({
    name: 'auditAudience',
})
export class AuditAudiencePipe implements PipeTransform {

    transform(value: AuditEntry.AudienceEnum | string | null | undefined): string {
        switch (value) {
            case AuditEntry.AudienceEnum.Superuser:
                return $localize`Superusers`;
            case AuditEntry.AudienceEnum.Domain:
                return $localize`Domain owners`;
            case AuditEntry.AudienceEnum.Self:
                return $localize`The user`;
        }
        return '';
    }
}
