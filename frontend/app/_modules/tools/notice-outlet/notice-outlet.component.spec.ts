import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { NoticeOutletComponent } from './notice-outlet.component';
import { Notice, NoticeLifetime, NoticePlacement, NoticeSeverity } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { MockHighlightDirective, mockProvider, provideMockDocsService, provideMockHighlightLoaderStub } from '../../../_testing/_mocks';

describe('NoticeOutletComponent', () => {

    let fixture: ComponentFixture<NoticeOutletComponent>;
    let el: HTMLElement;
    const page = signal<Notice[]>([]);
    const global = signal<Notice[]>([]);
    const modal = signal<Notice[]>([]);
    const hasOwnPageOutlet = signal(false);
    const unregister = vi.fn();
    let noticeSvc: NoticeService;

    const notice = (key: string, seq: number, lifetime: NoticeLifetime = 'route', severity: NoticeSeverity = 'info'): Notice =>
        ({key, seq, lifetime, severity, placement: 'page', dismissal: 'once', message: key});

    /**
     * Run change detection along with the after-render effects, which fixture.detectChanges() only runs once the zone is
     * stable: a DOM mutation jsdom made in it leaves a microtask pending until the test yields.
     */
    const detectChanges = () => {
        fixture.detectChanges();
        TestBed.tick();
    };

    const render = (placement: NoticePlacement, fallback = false) => {
        fixture = TestBed.createComponent(NoticeOutletComponent);
        fixture.componentRef.setInput('placement', placement);
        fixture.componentRef.setInput('fallback', fallback);
        detectChanges();
        el = fixture.nativeElement;
    };
    const keys = (sel = 'app-notice') =>
        Array.from(el.querySelectorAll(sel)).map(e => e.getAttribute('data-notice-key'));

    beforeEach(async () => {
        page.set([]);
        global.set([]);
        modal.set([]);
        hasOwnPageOutlet.set(false);
        await TestBed.configureTestingModule({
            imports: [NoticeOutletComponent, MockHighlightDirective],
            providers: [
                provideRouter([{path: '**', children: []}]),
                provideMockDocsService(),
                provideMockHighlightLoaderStub(),
                mockProvider(NoticeService, {
                    page,
                    global,
                    modal,
                    hasOwnPageOutlet,
                    isDismissed:           () => false,
                    registerOwnPageOutlet: vi.fn(() => unregister),
                }),
            ],
        })
            .compileComponents();
        noticeSvc = TestBed.inject(NoticeService);
    });

    it('shows its placement\'s notices, with their sequence numbers', () => {
        page.set([notice('a', 3), notice('b', 2)]);
        global.set([notice('g', 1)]);
        render('page');
        expect(keys()).toEqual(['a', 'b']);
        expect([...el.querySelectorAll('app-notice')].map(e => e.getAttribute('data-seq'))).toEqual(['3', '2']);
        expect(el.getAttribute('data-placement')).toBe('page');
    });

    it('caps the notices shown until expanded', () => {
        global.set([notice('a', 3), notice('b', 2), notice('c', 1)]);
        render('global');
        expect(keys()).toEqual(['a', 'b']);
        const more = el.querySelector('button.btn-link') as HTMLButtonElement;
        expect(more.textContent).toContain('Show 1 more');
        more.click();
        fixture.detectChanges();
        expect(keys()).toEqual(['a', 'b', 'c']);
        expect(el.querySelector('button.btn-link')).toBeNull();
    });

    it('always shows the latest notice, in place of the last one shown', () => {
        global.set([notice('e', 1, 'sticky', 'error'), notice('w', 2, 'sticky', 'warning'), notice('i', 3, 'sticky', 'info')]);
        render('global');
        expect(keys()).toEqual(['e', 'i']);
        expect(el.querySelector('button.btn-link')!.textContent).toContain('Show 1 more');
    });

    it('collapses again once its notices are gone', () => {
        global.set([notice('a', 3), notice('b', 2), notice('c', 1)]);
        render('global');
        (el.querySelector('button.btn-link') as HTMLButtonElement).click();
        fixture.detectChanges();
        global.set([]);
        fixture.detectChanges();
        global.set([notice('a', 6), notice('b', 5), notice('c', 4)]);
        fixture.detectChanges();
        expect(keys()).toEqual(['a', 'b']);
    });

    it('collapses again on navigation', async () => {
        global.set([notice('a', 3), notice('b', 2), notice('c', 1)]);
        render('global');
        (el.querySelector('button.btn-link') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(keys()).toEqual(['a', 'b', 'c']);
        await TestBed.inject(Router).navigateByUrl('/elsewhere');
        fixture.detectChanges();
        expect(keys()).toEqual(['a', 'b']);
    });

    it('registers a page\'s own outlet', () => {
        render('page');
        expect(noticeSvc.registerOwnPageOutlet).toHaveBeenCalled();
        fixture.destroy();
        expect(unregister).toHaveBeenCalled();
    });

    it('as a fallback, doesn\'t register and stays empty while the page has an outlet', () => {
        vi.mocked(noticeSvc.registerOwnPageOutlet).mockClear();
        page.set([notice('a', 1)]);
        hasOwnPageOutlet.set(true);
        render('page', true);
        expect(noticeSvc.registerOwnPageOutlet).not.toHaveBeenCalled();
        expect(keys()).toEqual([]);
        hasOwnPageOutlet.set(false);
        fixture.detectChanges();
        expect(keys()).toEqual(['a']);
    });

    it('shows one modal notice at a time, in a dialog', () => {
        modal.set([notice('a', 3), notice('b', 2)]);
        render('modal');
        expect(keys('dialog app-notice')).toEqual(['a']);
        expect(el.querySelector('button.btn-link')).toBeNull();
        modal.set([notice('b', 2)]);
        fixture.detectChanges();
        expect(keys('dialog app-notice')).toEqual(['b']);
        modal.set([]);
        fixture.detectChanges();
        expect(el.querySelector('dialog')).toBeNull();
    });

    it('dismisses a modal notice on Escape, keeping the dialog open', () => {
        modal.set([notice('a', 1)]);
        render('modal');
        const e = new KeyboardEvent('keydown', {key: 'Escape', cancelable: true});
        el.querySelector('dialog')!.dispatchEvent(e);
        expect(e.defaultPrevented).toBe(true);
        expect(noticeSvc.dismiss).toHaveBeenCalledWith('a');
    });

    describe('modal dialog', () => {

        beforeEach(() => {
            HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
                this.setAttribute('open', '');
            });
        });

        afterEach(() => delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal);

        const dialog = () => el.querySelector('dialog')!;

        /** Have the browser close the dialog on its own, which leaves the notice up. */
        const browserClose = () => {
            dialog().removeAttribute('open');
            dialog().dispatchEvent(new Event('close'));
        };

        it('shows a dialog the browser closed again, if its notice can\'t be closed', () => {
            modal.set([{...notice('a', 1), placement: 'modal', dismissal: 'none'}]);
            render('modal');
            expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
            browserClose();
            expect(noticeSvc.dismiss).toHaveBeenCalledWith('a');
            expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(2);
            expect(dialog().open).toBe(true);
        });

        it('dismisses the notice of a dialog the browser closed, if it can be closed', () => {
            modal.set([notice('a', 1)]);
            vi.mocked(noticeSvc.dismiss).mockImplementation(() => modal.set([]));
            render('modal');
            browserClose();
            expect(noticeSvc.dismiss).toHaveBeenCalledWith('a');
            expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
            fixture.detectChanges();
            expect(el.querySelector('dialog')).toBeNull();
        });

        it('gives the focus back once the notice is gone', async () => {
            const button = document.createElement('button');
            document.body.appendChild(button);
            button.focus();
            modal.set([notice('a', 1)]);
            render('modal');
            dialog().focus();
            expect(document.activeElement).not.toBe(button);
            modal.set([]);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(document.activeElement).toBe(button);
            button.remove();
        });

        it('has a live region of its own', () => {
            modal.set([notice('a', 1)]);
            render('modal');
            expect(el.querySelector('dialog app-announcer [aria-live="polite"]')).not.toBeNull();
        });
    });

    describe('scrolling into view', () => {

        let scrolled: string[];

        beforeEach(() => {
            scrolled = [];
            Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
                scrolled.push(this.getAttribute('data-notice-key')!);
            });
        });

        afterEach(() => delete (Element.prototype as Partial<Element>).scrollIntoView);

        const update = (nn: Notice[]) => {
            page.set(nn);
            detectChanges();
        };

        it('scrolls the newest error or warning of a page outlet into view, once', () => {
            render('page');
            update([notice('i', 1)]);
            expect(scrolled).toEqual([]);
            update([notice('e', 2, 'route', 'error'), notice('w', 3, 'route', 'warning'), notice('i', 1)]);
            expect(scrolled).toEqual(['w']);
            expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({block: 'nearest', behavior: 'smooth'});
            update([notice('e', 2, 'route', 'error'), notice('w', 3, 'route', 'warning'), notice('s', 4, 'flash', 'success')]);
            expect(scrolled).toEqual(['w']);
        });

        it('scrolls again to an error raised anew', () => {
            render('page');
            update([notice('e', 1, 'route', 'error')]);
            update([notice('e', 2, 'route', 'error')]);
            expect(scrolled).toEqual(['e', 'e']);
        });

        it('doesn\'t scroll in a global outlet', () => {
            global.set([notice('e', 1, 'route', 'error')]);
            render('global');
            expect(scrolled).toEqual([]);
        });
    });
});
