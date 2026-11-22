import { Pipe, PipeTransform } from '@angular/core';
import { InstanceConfigItemKey } from '../../../_models/config';

/**
 * Pipe returning the display name of a value of a dynamic configuration item limited to a fixed set of values.
 */
@Pipe({
    name: 'dynConfigItemOption',
})
export class DynConfigItemOptionPipe implements PipeTransform {

    private static OPTION_NAMES: Partial<Record<InstanceConfigItemKey, Record<string, string>>> = {
        [InstanceConfigItemKey.authCaptchaProvider]: {
            none:       $localize`None`,
            pow:        $localize`Proof of work (built in)`,
            turnstile:  'Cloudflare Turnstile',
            hcaptcha:   'hCaptcha',
            recaptcha2: 'Google reCAPTCHA v2',
            recaptcha3: 'Google reCAPTCHA v3',
        },
    };

    /**
     * Return the display name of the given value of the item with the given key, or the value itself if there's none.
     */
    transform(value: unknown, key: string | null | undefined): string {
        const v = String(value ?? '');
        return DynConfigItemOptionPipe.OPTION_NAMES[key as InstanceConfigItemKey]?.[v] ?? v;
    }
}
