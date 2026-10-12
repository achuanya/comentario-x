import { Pipe, PipeTransform } from '@angular/core';
import { AuditEntry } from '../../../../../generated-api';

/**
 * Resolves the kind of actor that performed an audited action into a human-readable name.
 */
@Pipe({
    name: 'auditActorKind',
})
export class AuditActorKindPipe implements PipeTransform {

    transform(value: AuditEntry.ActorKindEnum | string | null | undefined): string {
        switch (value) {
            case AuditEntry.ActorKindEnum.User:
                return $localize`User`;
            case AuditEntry.ActorKindEnum.System:
                return $localize`System`;
            case AuditEntry.ActorKindEnum.Anonymous:
                return $localize`Anonymous`;
        }
        return '';
    }
}
