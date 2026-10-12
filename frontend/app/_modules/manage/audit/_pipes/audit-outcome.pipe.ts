import { Pipe, PipeTransform } from '@angular/core';
import { AuditOutcome } from '../../../../../generated-api';

/**
 * Resolves the outcome of an audited action into a human-readable name.
 */
@Pipe({
    name: 'auditOutcome',
})
export class AuditOutcomePipe implements PipeTransform {

    transform(value: AuditOutcome | string | null | undefined): string {
        switch (value) {
            case AuditOutcome.Success:
                return $localize`Succeeded`;
            case AuditOutcome.Denied:
                return $localize`Denied`;
            case AuditOutcome.Failed:
                return $localize`Failed`;
        }
        return '';
    }
}
