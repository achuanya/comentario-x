import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { NoticeOutletComponent } from './notice-outlet.component';
import { Notice, NoticeLifetime } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { MockHighlightDirective, mockProvider, provideMockDocsService, provideMockHighlightLoaderStub } from '../../../_testing/_mocks';

describe('NoticeOutletComponent', () => {

    let fixture: ComponentFixture<NoticeOutletComponent>;
    let el: HTMLElement;
    const page = signal<Notice[]>([]);
    const global = signal<Notice[]>([]);
    const hasPageOutlet = signal(false);
    const unregister = vi.fn();
    let noticeSvc: NoticeService;

    const notice = (key: string, seq: number, lifetime: NoticeLifetime = 'route'): Notice =>
        ({key, seq, lifetime, severity: 'info', placement: 'page', dismiss: 'once', message: key});

    const render = (placement: 'page' | 'global', fallback = false) => {
        fixture = TestBed.createComponent(NoticeOutletComponent);
        fixture.componentRef.setInput('placement', placement);
        fixture.componentRef.setInput('fallback', fallback);
        fixture.detectChanges();
        el = fixture.nativeElement;
    };
    const keys = (sel = 'app-notice') =>
        Array.from(el.querySelectorAll(sel)).map(e => e.getAttribute('data-notice-key'));

    beforeEach(async () => {
        page.set([]);
        global.set([]);
        hasPageOutlet.set(false);
        await TestBed.configureTestingModule({
            imports: [NoticeOutletComponent, MockHighlightDirective],
            providers: [
                provideMockDocsService(),
                provideMockHighlightLoaderStub(),
                mockProvider(NoticeService, {
                    page,
                    global,
                    hasPageOutlet,
                    latestSeq:          signal(3),
                    isDismissed:        () => false,
                    registerPageOutlet: vi.fn(() => unregister),
                }),
            ],
        })
            .compileComponents();
        noticeSvc = TestBed.inject(NoticeService);
    });

    it('shows its placement\'s notices, marking the latest', () => {
        page.set([notice('a', 3), notice('b', 2)]);
        global.set([notice('g', 1)]);
        render('page');
        expect(keys()).toEqual(['a', 'b']);
        expect(keys('app-notice.notice-latest')).toEqual(['a']);
        expect(el.getAttribute('data-placement')).toBe('page');
    });

    it('puts flash notices in a sticky stack first', () => {
        page.set([notice('r', 3), notice('f', 2, 'flash')]);
        render('page');
        expect(keys('.notice-stack-flash app-notice')).toEqual(['f']);
        expect(keys()).toEqual(['f', 'r']);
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

    it('registers a page\'s own outlet', () => {
        render('page');
        expect(noticeSvc.registerPageOutlet).toHaveBeenCalled();
        fixture.destroy();
        expect(unregister).toHaveBeenCalled();
    });

    it('as a fallback, doesn\'t register and stays empty while the page has an outlet', () => {
        vi.mocked(noticeSvc.registerPageOutlet).mockClear();
        page.set([notice('a', 1)]);
        hasPageOutlet.set(true);
        render('page', true);
        expect(noticeSvc.registerPageOutlet).not.toHaveBeenCalled();
        expect(keys()).toEqual([]);
        hasPageOutlet.set(false);
        fixture.detectChanges();
        expect(keys()).toEqual(['a']);
    });
});
