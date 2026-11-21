import { HttpErrorResponse } from '@angular/common/http';
import { CaptchaInfo } from '../../generated-api';
import { CaptchaErrorIds, parseCaptchaDemand } from '../../../shared/captcha';

/**
 * Helpers for solving CAPTCHA challenges in the Administration UI. The provider plumbing itself is shared with the
 * embedded comments, in shared/captcha.ts.
 */
export class CaptchaUtils {

    /**
     * Return the CAPTCHA the server asks to solve in the given error, or undefined if it's no CAPTCHA error, or its
     * details don't name a provider.
     * @param err Error to examine.
     */
    static demandedCaptcha(err: unknown): CaptchaInfo | undefined {
        if (!(err instanceof HttpErrorResponse) || !CaptchaErrorIds.includes(err.error?.id)) {
            return undefined;
        }
        const d = parseCaptchaDemand(err.error?.details);
        return d && {...d, actions: []};
    }
}
