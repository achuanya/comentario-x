import { DomainExtensionParam } from '../../../../../generated-api';
import { clearExtensionSecrets } from './domain-edit-model';

describe('clearExtensionSecrets', () => {

    const params: DomainExtensionParam[] = [
        {name: 'apiKey',  type: 'string', secret: true},
        {name: 'siteKey', type: 'string', public: true},
        {name: 'level',   type: 'number', default: '0.5'},
    ];

    [
        {name: 'empty config',      config: '',                                   want: ''},
        {name: 'no secrets',        config: 'siteKey=pub\nlevel=1',               want: 'siteKey=pub\nlevel=1'},
        {name: 'secret',            config: 'apiKey=********',                    want: 'apiKey='},
        {name: 'spaced secret',     config: '  apiKey = ********',                want: '  apiKey ='},
        {name: 'commented secret',  config: '#apiKey=...',                        want: '#apiKey=...'},
        {name: 'mixed',             config: '# Keys\napiKey=x\n\nsiteKey=pub',    want: '# Keys\napiKey=\n\nsiteKey=pub'},
        {name: 'line without =',    config: 'apiKey',                             want: 'apiKey'},
    ]
        .forEach(test => it(`handles ${test.name}`, () =>
            expect(clearExtensionSecrets(test.config, params)).toBe(test.want)));

    it('leaves the config as is without params', () =>
        expect(clearExtensionSecrets('apiKey=x', undefined)).toBe('apiKey=x'));
});
