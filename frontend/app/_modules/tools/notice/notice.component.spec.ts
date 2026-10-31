import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { vi } from 'vitest';
import { NoticeComponent } from './notice.component';
import { Notice } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { MockHighlightDirective, mockProvider, provideMockDocsService, provideMockHighlightLoaderStub } from '../../../_testing/_mocks';

describe('NoticeComponent', () => {

    let noticeSvc: NoticeService;
    let dismissed: Set<string>;

    const notice = (props: Partial<Notice>): Notice =>
        ({key: 'k', severity: 'info', placement: 'page', lifetime: 'flash', dismissal: 'once', seq: 1, ...props});

    beforeEach(async () => {
        dismissed = new Set();
        await TestBed.configureTestingModule({
            imports: [NoticeComponent, MockHighlightDirective],
            providers: [
                provideMockDocsService(),
                provideMockHighlightLoaderStub(),
                mockProvider(NoticeService, {
                    isDismissed:       vi.fn((k: string) => dismissed.has(k)),
                    rememberDismissal: vi.fn((k: string) => dismissed.add(k)),
                }),
            ],
        })
            .compileComponents();
        noticeSvc = TestBed.inject(NoticeService);
    });

    describe('with a service notice', () => {

        let fixture: ComponentFixture<NoticeComponent>;
        let el: HTMLElement;

        const render = (n: Notice) => {
            fixture = TestBed.createComponent(NoticeComponent);
            fixture.componentRef.setInput('notice', n);
            fixture.detectChanges();
            el = fixture.nativeElement;
        };

        it('renders message, details, severity and role', () => {
            render(notice({severity: 'error', messageId: 'data-saved', details: 'extra'}));
            expect(el.querySelector('.notice')!.classList).toContain('notice-error');
            expect(el.querySelector('.notice')!.getAttribute('role')).toBe('alert');
            expect(el.querySelector('.message-id')!.textContent).toBe('data-saved');
            expect(el.querySelector('.notice-details')!.textContent).toBe('(extra)');
        });

        it('renders an HTML message instead of a text one', () => {
            render(notice({message: 'text', messageHtml: 'Your <strong>trial</strong> ends'}));
            expect(el.querySelector('.notice-body strong')!.textContent).toBe('trial');
            expect(el.querySelector('app-server-message')).toBeNull();
        });

        it('announces non-alarming notices politely', () => {
            render(notice({severity: 'success'}));
            expect(el.querySelector('.notice')!.getAttribute('role')).toBe('status');
        });

        it('dismisses through the service', () => {
            render(notice({}));
            (el.querySelector('.btn-close') as HTMLButtonElement).click();
            expect(noticeSvc.dismiss).toHaveBeenCalledWith('k');
        });

        it('has no close button when not dismissible', () => {
            render(notice({dismissal: 'none'}));
            expect(el.querySelector('.btn-close')).toBeNull();
        });

        it('runs actions', () => {
            const router = TestBed.inject(Router);
            const nav = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
            const cb = vi.fn();
            render(notice({actions: [{label: 'Go', route: '/x', primary: true}, {label: 'Do', callback: cb}]}));
            const buttons = el.querySelectorAll<HTMLButtonElement>('.notice-actions button');
            expect(buttons[0].classList).toContain('btn-primary');
            buttons[0].click();
            buttons[1].click();
            expect(nav).toHaveBeenCalledWith('/x');
            expect(cb).toHaveBeenCalled();
        });

        it('in a modal, closes with a Close button and goes away on an action', () => {
            render(notice({placement: 'modal', actions: [{label: 'Go', callback: vi.fn()}]}));
            expect(el.querySelector('.btn-close')).toBeNull();
            const buttons = el.querySelectorAll<HTMLButtonElement>('.notice-actions button');
            expect(buttons.length).toBe(2);
            buttons[0].click();
            expect(noticeSvc.retract).toHaveBeenCalledWith('k');
            buttons[1].click();
            expect(noticeSvc.dismiss).toHaveBeenCalledWith('k');
        });

        it('in a modal, makes Close the main button when there are no actions, and offers none when not dismissible', () => {
            render(notice({placement: 'modal'}));
            const buttons = el.querySelectorAll<HTMLButtonElement>('.notice-actions button');
            expect(buttons.length).toBe(1);
            expect(buttons[0].classList).toContain('btn-primary');
            fixture.componentRef.setInput('notice', notice({placement: 'modal', dismissal: 'none'}));
            fixture.detectChanges();
            expect(el.querySelector('.notice-actions')).toBeNull();
        });

        it('shows a spinner instead of the severity\'s icon for something under way', () => {
            render(notice({severity: 'info'}));
            expect(el.querySelectorAll('.notice-icon').length).toBe(1);
            expect(el.querySelector('.notice-progress')).toBeNull();

            // The spinner shows after the usual delay of the spinner directive
            vi.useFakeTimers();
            fixture.componentRef.setInput('notice', notice({severity: 'info', placement: 'modal', dismissal: 'none', progress: true}));
            fixture.detectChanges();
            expect(el.querySelector('.notice-icon')).toBeNull();
            const spinner = el.querySelector('.notice-progress')!;
            expect(spinner.classList).not.toContain('is-spinning-lg');
            vi.advanceTimersByTime(500);
            fixture.detectChanges();
            expect(spinner.classList).toContain('is-spinning-lg');
            expect(el.querySelector('.notice')!.classList).toContain('notice-under-way');
            vi.useRealTimers();
            // ...and, not to be closed, nothing to close it with
            expect(el.querySelector('.notice-actions')).toBeNull();
            expect(el.querySelector('.btn-close')).toBeNull();
        });

        it('pauses and resumes the timer on hover', () => {
            render(notice({}));
            el.dispatchEvent(new MouseEvent('mouseenter'));
            expect(noticeSvc.pauseTimer).toHaveBeenCalledWith('k');
            el.dispatchEvent(new MouseEvent('mouseleave'));
            expect(noticeSvc.resumeTimer).toHaveBeenCalledWith('k');
        });

        it('offers technical details for an error', () => {
            render(notice({error: {foo: 1}}));
            expect(el.querySelector('.notice-tech-details')).not.toBeNull();
        });
    });

    describe('inline', () => {

        @Component({
            imports: [NoticeComponent],
            template: '<app-notice severity="warning" [key]="key()" [dismissal]="dismissal()">Hello</app-notice>',
        })
        class HostComponent {
            readonly key = signal<string | undefined>('inl');
            readonly dismissal = signal<'none' | 'once' | 'persist'>('none');
        }

        let fixture: ComponentFixture<HostComponent>;
        const noticeEl = () => fixture.nativeElement.querySelector('app-notice') as HTMLElement;

        beforeEach(() => {
            fixture = TestBed.createComponent(HostComponent);
            fixture.detectChanges();
        });

        it('projects its content', () => {
            expect(noticeEl().textContent).toContain('Hello');
            expect(noticeEl().querySelector('.notice-warning')).not.toBeNull();
            expect(noticeEl().querySelector('.btn-close')).toBeNull();
        });

        it('hides when closed once, remembering nothing', () => {
            fixture.componentInstance.dismissal.set('once');
            fixture.detectChanges();
            (noticeEl().querySelector('.btn-close') as HTMLButtonElement).click();
            fixture.detectChanges();
            expect(noticeEl().hidden).toBe(true);
            expect(noticeSvc.rememberDismissal).not.toHaveBeenCalled();
        });

        it('remembers a persistent dismissal', () => {
            fixture.componentInstance.dismissal.set('persist');
            fixture.detectChanges();
            (noticeEl().querySelector('.btn-close') as HTMLButtonElement).click();
            fixture.detectChanges();
            expect(noticeEl().hidden).toBe(true);
            expect(noticeSvc.rememberDismissal).toHaveBeenCalledWith('inl', undefined);
        });

        it('stays hidden when dismissed for good earlier', () => {
            dismissed.add('inl');
            fixture.componentInstance.dismissal.set('persist');
            fixture.detectChanges();
            expect(noticeEl().hidden).toBe(true);
        });
    });
});
