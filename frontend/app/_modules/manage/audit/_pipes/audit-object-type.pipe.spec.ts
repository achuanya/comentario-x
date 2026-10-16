import { AuditObjectTypePipe } from './audit-object-type.pipe';

describe('AuditObjectTypePipe', () => {

    let pipe: AuditObjectTypePipe;

    beforeEach(() => pipe = new AuditObjectTypePipe());

    it('is created', () => {
        expect(pipe).toBeTruthy();
    });

    [
        {in: undefined,     want: ''},
        {in: null,          want: ''},
        {in: '',            want: ''},
        {in: 'user',        want: 'User'},
        {in: 'domain',      want: 'Domain'},
        {in: 'page',        want: 'Page'},
        {in: 'comment',     want: 'Comment'},
        {in: 'webhook',     want: 'Webhook'},
        {in: 'config',      want: 'Configuration'},
        {in: 'acme-widget', want: 'acme-widget'},
    ]
        .forEach(test =>
            it(`given '${test.in}', returns '${test.want}'`, () =>
                expect(pipe.transform(test.in)).toBe(test.want)));
});
