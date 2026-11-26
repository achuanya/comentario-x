import { inject, Service } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { ConfigService } from './config.service';

/**
 * Title strategy that sets the document title to the deepest route's title, suffixed with the product name, such as
 * "Log in - Comentario". Routes without a title get just the product name. If the instance has a title prefix (by
 * default, the instance label in brackets), it's prepended to the title, such as "[demo] Log in - Comentario".
 */
@Service({autoProvided: false})
export class PageTitleStrategy extends TitleStrategy {

    /** Product name, appended to every page title. */
    static readonly PRODUCT_NAME = 'Comentario';

    private readonly title     = inject(Title);
    private readonly configSvc = inject(ConfigService);

    override updateTitle(snapshot: RouterStateSnapshot): void {
        const t = this.buildTitle(snapshot);
        const title = t ? `${t} - ${PageTitleStrategy.PRODUCT_NAME}` : PageTitleStrategy.PRODUCT_NAME;
        const prefix = this.configSvc.staticConfig.instanceTitlePrefix;
        this.title.setTitle(prefix ? `${prefix} ${title}` : title);
    }
}
