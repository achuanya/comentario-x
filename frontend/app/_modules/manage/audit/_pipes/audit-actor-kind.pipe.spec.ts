import { AuditActorKindPipe } from './audit-actor-kind.pipe';
import { AuditEntry } from '../../../../../generated-api';

describe('AuditActorKindPipe', () => {

    let pipe: AuditActorKindPipe;

    beforeEach(() => pipe = new AuditActorKindPipe());

    it('is created', () => {
        expect(pipe).toBeTruthy();
    });

    [
        {in: undefined,                           want: ''},
        {in: null,                                want: ''},
        {in: '',                                  want: ''},
        {in: 'whatever',                          want: ''},
        {in: 'user',                              want: 'User'},
        {in: 'system',                            want: 'System'},
        {in: 'anonymous',                         want: 'Anonymous'},
        {in: AuditEntry.ActorKindEnum.User,      want: 'User'},
        {in: AuditEntry.ActorKindEnum.System,    want: 'System'},
        {in: AuditEntry.ActorKindEnum.Anonymous, want: 'Anonymous'},
    ]
        .forEach(test =>
            it(`given '${test.in}', returns '${test.want}'`, () =>
                expect(pipe.transform(test.in)).toBe(test.want)));
});
