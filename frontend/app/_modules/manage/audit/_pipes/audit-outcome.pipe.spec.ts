import { AuditOutcomePipe } from './audit-outcome.pipe';
import { AuditOutcome } from '../../../../../generated-api';

describe('AuditOutcomePipe', () => {

    let pipe: AuditOutcomePipe;

    beforeEach(() => pipe = new AuditOutcomePipe());

    it('is created', () => {
        expect(pipe).toBeTruthy();
    });

    [
        {in: undefined,            want: ''},
        {in: null,                 want: ''},
        {in: '',                   want: ''},
        {in: 'whatever',           want: ''},
        {in: 'success',            want: 'Succeeded'},
        {in: 'denied',             want: 'Denied'},
        {in: 'failed',             want: 'Failed'},
        {in: AuditOutcome.Success, want: 'Succeeded'},
        {in: AuditOutcome.Denied,  want: 'Denied'},
        {in: AuditOutcome.Failed,  want: 'Failed'},
    ]
        .forEach(test =>
            it(`given '${test.in}', returns '${test.want}'`, () =>
                expect(pipe.transform(test.in)).toBe(test.want)));
});
