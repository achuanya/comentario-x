import { DynConfigItemOptionPipe } from './dyn-config-item-option.pipe';

describe('DynConfigItemOptionPipe', () => {

    let pipe: DynConfigItemOptionPipe;

    beforeEach(() => pipe = new DynConfigItemOptionPipe());

    [
        {value: undefined,   key: undefined,               want: ''},
        {value: 'foo',       key: 'bar',                   want: 'foo'},
        {value: 'foo',       key: 'auth.captcha.provider', want: 'foo'},
        {value: 'none',      key: 'auth.captcha.provider', want: 'None'},
        {value: 'pow',       key: 'auth.captcha.provider', want: 'Proof of work (built in)'},
        {value: 'turnstile', key: 'auth.captcha.provider', want: 'Cloudflare Turnstile'},
        {value: 'hcaptcha',  key: 'auth.captcha.provider', want: 'hCaptcha'},
        {value: 'recaptcha2', key: 'auth.captcha.provider', want: 'Google reCAPTCHA v2'},
        {value: 'recaptcha3', key: 'auth.captcha.provider', want: 'Google reCAPTCHA v3'},
    ]
        .forEach(test =>
            it(`transforms '${test.value}' of '${test.key}' into '${test.want}'`, () =>
                expect(pipe.transform(test.value, test.key)).toBe(test.want)));
});
