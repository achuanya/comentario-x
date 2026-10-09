import { Component, DebugElement, input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Subject } from 'rxjs';
import { SpinnerDirective, SpinnerSize } from './spinner.directive';
import { DONE_DURATION_MS, processingStatus } from '../../../_utils/processing-status';
import { AnnounceService } from '../../../_services/announce.service';

@Component({
    template: '<button [appSpinner]="spinner()" [spinnerSize]="size()" [spinnerText]="text()" [disable]="disable()">text</button>',
    imports: [SpinnerDirective],
})
class TestComponent {
    readonly spinner = input(false);
    readonly size = input<SpinnerSize>('sm');
    readonly text = input<string>();
    readonly disable = input(false);
}

describe('SpinnerDirective', () => {

    let fixture: ComponentFixture<TestComponent>;
    let de: DebugElement[];
    let button: HTMLButtonElement;

    const expectClasses = (classes: string[]) => {
        fixture.detectChanges();
        expect(Array.from(button.classList)).toEqual(classes);
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [SpinnerDirective, TestComponent],
        })
            .compileComponents();
        fixture = TestBed.createComponent(TestComponent);
        fixture.detectChanges();

        // All elements with an attached directive
        de = fixture.debugElement.queryAll(By.directive(SpinnerDirective));

        // Fetch the native element
        button = de[0].nativeElement as HTMLButtonElement;
    });

    afterEach(() => vi.useRealTimers());

    it('has one element', () => {
        expect(de.length).toBe(1);
        expect(button).toBeTruthy();
    });

    it('is initially enabled and not spinning', () => {
        expect(button.disabled).toBe(false);
        expectClasses([]);
    });

    it('updates disabled', async () => {
        // Enable spinning: initially not disabled
        vi.useFakeTimers();
        fixture.componentRef.setInput('spinner', true);
        fixture.detectChanges();
        expect(button.disabled).toBe(false);

        // It gets disabled after a delay
        await vi.advanceTimersByTimeAsync(500);
        fixture.detectChanges();
        expect(button.disabled).toBe(true);

        // Disable spinning
        fixture.componentRef.setInput('spinner', false);
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
        expect(button.disabled).toBe(false);

        // Now set the disabled state explicitly
        fixture.componentRef.setInput('disable', true);
        fixture.detectChanges();
        expect(button.disabled).toBe(true);

        // Remove the explicit disabled state
        fixture.componentRef.setInput('disable', false);
        fixture.detectChanges();
        expect(button.disabled).toBe(false);
    });

    it('starts spinner with size "sm"', async () => {
        // Enable spinning
        vi.useFakeTimers();
        fixture.componentRef.setInput('spinner', true);
        fixture.detectChanges();

        // No spinner and not disabled
        expectClasses([]);
        expect(button.disabled).toBe(false);

        // Wait for the timer: the spinner is spinning, the element is disabled
        await vi.advanceTimersByTimeAsync(500);
        expectClasses(['is-spinning-sm']);
        expect(button.disabled).toBe(true);
    });

    it('starts spinner with size "lg"', async () => {
        // Enable spinning
        vi.useFakeTimers();
        fixture.componentRef.setInput('size',    'lg');
        fixture.componentRef.setInput('spinner', true);
        fixture.detectChanges();

        // No spinner and not disabled
        expectClasses([]);
        expect(button.disabled).toBe(false);

        // Wait for the timer: the spinner is spinning, the element is disabled
        await vi.advanceTimersByTimeAsync(500);
        expectClasses(['is-spinning-lg']);
        expect(button.disabled).toBe(true);
    });

    it('places spinner text into data attribute', () => {
        // No text attribute at all initially
        expect(button.getAttribute('data-spinner-text')).toBeNull();

        // Set the spinner text
        fixture.componentRef.setInput('text', 'Spinning');
        fixture.detectChanges();
        expect(button.getAttribute('data-spinner-text')).toBe('Spinning');

        // Update spinner text
        fixture.componentRef.setInput('text', '');
        fixture.detectChanges();
        expect(button.getAttribute('data-spinner-text')).toBe('');

        // Remove spinner text
        fixture.componentRef.setInput('text', undefined);
        fixture.detectChanges();
        expect(button.getAttribute('data-spinner-text')).toBeNull();
    });

    describe('bound to a signal', () => {

        @Component({
            template: '<button [appSpinner]="status" class="btn" (click)="clicks = clicks + 1">text</button>',
            imports: [SpinnerDirective],
        })
        class StatusComponent {
            readonly status = processingStatus();
            clicks = 0;
        }

        let fx: ComponentFixture<StatusComponent>;
        let btn: HTMLButtonElement;
        let announceSvc: AnnounceService;

        beforeEach(() => {
            vi.useFakeTimers();
            announceSvc = TestBed.inject(AnnounceService);
            vi.spyOn(announceSvc, 'announce');
            fx = TestBed.createComponent(StatusComponent);
            fx.detectChanges();
            btn = fx.nativeElement.querySelector('button');
        });

        afterEach(() => vi.useRealTimers());

        it('spins while the status is active', async () => {
            const subj = new Subject<void>();
            fx.componentInstance.status.run(subj);
            fx.detectChanges();
            await vi.advanceTimersByTimeAsync(500);
            fx.detectChanges();
            expect(btn.classList).toContain('is-spinning-sm');

            subj.next();
            await vi.advanceTimersByTimeAsync(0);
            fx.detectChanges();
            expect(btn.classList).not.toContain('is-spinning-sm');
            expect(btn.classList).not.toContain('is-done');
        });

        it('shows the tick instead of the spinner and announces the message while done', async () => {
            const subj = new Subject<number>();
            fx.componentInstance.status.run(subj, {done: 'data-saved'});
            fx.detectChanges();
            await vi.advanceTimersByTimeAsync(500);
            fx.detectChanges();
            expect(btn.classList).toContain('is-spinning-sm');

            subj.next(1);
            await vi.advanceTimersByTimeAsync(0);
            fx.detectChanges();
            expect(btn.classList).not.toContain('is-spinning-sm');
            expect(btn.classList).toContain('is-done');
            expect(btn.getAttribute('aria-disabled')).toBe('true');
            expect(btn.disabled).toBe(false);
            expect(announceSvc.announce).toHaveBeenCalledExactlyOnceWith('data-saved');

            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
            fx.detectChanges();
            expect(btn.classList).not.toContain('is-done');
            expect(btn.getAttribute('aria-disabled')).toBeNull();
        });

        it('swallows clicks while processing and while done', async () => {
            btn.click();
            expect(fx.componentInstance.clicks).toBe(1);

            // Processing, before the spinner shows and disables the button
            const subj = new Subject<number>();
            fx.componentInstance.status.run(subj, {done: 'data-saved'});
            fx.detectChanges();
            const e = new MouseEvent('click', {bubbles: true, cancelable: true});
            btn.dispatchEvent(e);
            expect(e.defaultPrevented).toBe(true);
            expect(fx.componentInstance.clicks).toBe(1);

            // Done, the button still enabled (it's how a keyboard user's Enter or Space reaches it)
            subj.next(1);
            await vi.advanceTimersByTimeAsync(0);
            fx.detectChanges();
            expect(btn.disabled).toBe(false);
            btn.click();
            expect(fx.componentInstance.clicks).toBe(1);

            // Over
            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
            fx.detectChanges();
            btn.click();
            expect(fx.componentInstance.clicks).toBe(2);
        });
    });
});
