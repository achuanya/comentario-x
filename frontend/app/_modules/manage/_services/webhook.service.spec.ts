import { TestBed } from '@angular/core/testing';
import { WebhookService } from './webhook.service';
import { provideMockApiGeneralService, provideMockConfigService } from '../../../_testing/_mocks';

describe('WebhookService', () => {

    let service: WebhookService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                WebhookService,
                provideMockApiGeneralService(),
                provideMockConfigService(),
            ],
        });
        service = TestBed.inject(WebhookService);
    });

    it('is created', () => {
        expect(service).toBeTruthy();
    });

    it('is disabled while the dynamic config says so', () => {
        expect(service.enabled()).toBe(false);
    });
});
