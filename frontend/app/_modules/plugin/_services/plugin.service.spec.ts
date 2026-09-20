import { TestBed } from '@angular/core/testing';
import { PluginService } from './plugin.service';
import { provideMockConfigService, provideMockPluginMessageService } from '../../../_testing/_mocks';

describe('PluginService', () => {

    let service: PluginService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideMockConfigService(),
                provideMockPluginMessageService(),
            ],
        });
        service = TestBed.inject(PluginService);
    });

    it('is created', () => {
        expect(service).toBeTruthy();
    });
});
