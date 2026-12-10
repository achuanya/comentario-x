import { parseEmbedConfig } from './embed-config';

describe('parseEmbedConfig', () => {

    [
        // The encoded strings below are produced by the backend's url.PathEscape()
        {
            name: 'valid config',
            in:   '%7B%22origin%22:%22https:%2F%2Fexample.com%2Fsub%22%2C%22cdn%22:%22https:%2F%2Fcdn.example.com%22%7D',
            want: {origin: 'https://example.com/sub', cdn: 'https://cdn.example.com'},
        },
        {
            name: 'special and non-ASCII characters',
            in:   '%7B%22origin%22:%22https:%2F%2Fb%C3%BCcher.example%2Fit%27s%20%5C%22q%5C%22%20%5C%5C%20x+y%22%2C%22cdn%22:%22%22%7D',
            want: {origin: 'https://bücher.example/it\'s "q" \\ x+y', cdn: ''},
        },
        {name: 'placeholder not replaced', in: '[[[.EmbedConfig]]]',                             want: {origin: '', cdn: ''}},
        {name: 'empty string',             in: '',                                               want: {origin: '', cdn: ''}},
        {name: 'malformed encoding',       in: '%E0%A4%A',                                       want: {origin: '', cdn: ''}},
        {name: 'JSON null',                in: 'null',                                           want: {origin: '', cdn: ''}},
        {name: 'wrong property types',     in: encodeURIComponent('{"origin":1,"cdn":[]}'),      want: {origin: '', cdn: ''}},
        {name: 'missing CDN',              in: encodeURIComponent('{"origin":"https://x.org"}'), want: {origin: 'https://x.org', cdn: ''}},
    ]
        .forEach(test =>
            it(`given ${test.name}, returns ${JSON.stringify(test.want)}`, () =>
                expect(parseEmbedConfig(test.in)).toEqual(test.want)));
});
