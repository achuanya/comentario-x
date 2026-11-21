import { Wrap } from './element-wrap';
import { Dialog, DialogPositioning } from './dialog';
import { UIToolkit } from './ui-toolkit';
import { TranslateFunc } from './models';
import { CaptchaAction, CaptchaWidget, WidgetCaptcha } from './captcha';
import { CaptchaDemand } from '../../shared/captcha';

/**
 * Dialog hosting the challenge of a visible third-party CAPTCHA provider. It closes by itself once the challenge is
 * solved.
 */
export class CaptchaDialog extends Dialog {

    private container?: Wrap<HTMLDivElement>;
    private widget?: CaptchaWidget;
    private token?: string;
    private error?: unknown;
    private closed = false;

    private constructor(
        t: TranslateFunc,
        parent: Wrap<any>,
        pos: DialogPositioning | undefined,
        private readonly info: CaptchaDemand,
        private readonly action: CaptchaAction,
    ) {
        super(t, parent, t('dlgTitleCaptcha'), pos);
    }

    /**
     * Solve a challenge of the given third-party provider, showing the dialog if the provider is a visible one. Return a
     * promise resolving with the solution, or rejecting if the challenge fails or the user closes the dialog.
     * @param t Function for obtaining translated messages.
     * @param parent Parent element for the dialog.
     * @param pos Positioning options.
     * @param info CAPTCHA in effect.
     * @param action Action the challenge is solved for.
     */
    static async solve(t: TranslateFunc, parent: Wrap<any>, pos: DialogPositioning | undefined, info: CaptchaDemand, action: CaptchaAction): Promise<string> {
        // An invisible provider needs no dialog
        if (!WidgetCaptcha.isVisible(info.provider)) {
            return (await WidgetCaptcha.render(info, action)).token;
        }

        // Show the dialog and wait for it to close
        const dlg = new CaptchaDialog(t, parent, pos, info, action);
        await dlg.run(null);
        dlg.closed = true;
        dlg.widget?.remove();
        if (dlg.token) {
            return dlg.token;
        }
        throw dlg.error ?? new Error('CAPTCHA challenge cancelled');
    }

    override renderContent(): Wrap<any> {
        this.container = UIToolkit.div('captcha-widget');
        return UIToolkit.div()
            .append(
                UIToolkit.div('dialog-centered').inner(this.t('captchaPrompt')),
                this.container);
    }

    override onShow() {
        WidgetCaptcha.render(this.info, this.action, this.container!.element)
            .then(w => {
                this.widget = w;
                // The dialog may have been closed while the provider's script was loading
                if (this.closed) {
                    w.remove();
                }
                return w.token;
            })
            .then(token => {
                if (!this.closed) {
                    this.token = token;
                    this.dismiss(true);
                }
            })
            .catch(err => {
                if (!this.closed) {
                    this.error = err;
                    this.dismiss();
                }
            });
    }
}
