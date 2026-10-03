import { TestBed } from '@angular/core/testing';
import { AnnounceService } from './announce.service';

describe('AnnounceService', () => {

    let service: AnnounceService;

    beforeEach(() => {
        vi.useFakeTimers();
        service = TestBed.inject(AnnounceService);
    });

    afterEach(() => vi.useRealTimers());

    it('is created with no announcement', () => {
        expect(service).toBeTruthy();
        expect(service.current()).toBeUndefined();
    });

    it('announces a message for a while', () => {
        service.announce('data-saved');
        expect(service.current()?.messageId).toBe('data-saved');

        vi.advanceTimersByTime(AnnounceService.DURATION);
        expect(service.current()).toBeUndefined();
    });

    it('makes a repeated message a new announcement', () => {
        service.announce('data-saved');
        const first = service.current()!;
        vi.advanceTimersByTime(AnnounceService.DURATION - 1);

        service.announce('data-saved');
        expect(service.current()!.seq).toBeGreaterThan(first.seq);

        // The timer starts over
        vi.advanceTimersByTime(AnnounceService.DURATION - 1);
        expect(service.current()).toBeDefined();
        vi.advanceTimersByTime(1);
        expect(service.current()).toBeUndefined();
    });
});
