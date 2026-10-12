import { AuditAudiencePipe } from './audit-audience.pipe';
import { AuditEntry } from '../../../../../generated-api';

describe('AuditAudiencePipe', () => {

    let pipe: AuditAudiencePipe;

    beforeEach(() => pipe = new AuditAudiencePipe());

    it('is created', () => {
        expect(pipe).toBeTruthy();
    });

    [
        {in: undefined,                         want: ''},
        {in: null,                              want: ''},
        {in: '',                                want: ''},
        {in: 'whatever',                        want: ''},
        {in: 'superuser',                       want: 'Superusers'},
        {in: 'domain',                          want: 'Domain owners'},
        {in: 'self',                            want: 'The user'},
        {in: AuditEntry.AudienceEnum.Superuser, want: 'Superusers'},
        {in: AuditEntry.AudienceEnum.Domain,    want: 'Domain owners'},
        {in: AuditEntry.AudienceEnum.Self,      want: 'The user'},
    ]
        .forEach(test =>
            it(`given '${test.in}', returns '${test.want}'`, () =>
                expect(pipe.transform(test.in)).toBe(test.want)));
});
