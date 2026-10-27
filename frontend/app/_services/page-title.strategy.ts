import { inject, Service } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

/**
 * Title strategy that sets the document title to the deepest route's title, suffixed with the product name, such as
 * "Log in - Comentario". Routes without a title get just the product name.
 */
@Service({autoProvided: false})
export class PageTitleStrategy extends TitleStrategy {

    /** Product name, appended to every page title. */
    static readonly PRODUCT_NAME = 'Comentario';

    private readonly title = inject(Title);

    override updateTitle(snapshot: RouterStateSnapshot): void {
        const t = this.buildTitle(snapshot);
        this.title.setTitle(t ? `${t} - ${PageTitleStrategy.PRODUCT_NAME}` : PageTitleStrategy.PRODUCT_NAME);
    }
}
