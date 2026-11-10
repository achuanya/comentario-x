import { TestBed } from '@angular/core/testing';
import { InstanceBadgeComponent } from './instance-badge.component';
import { ConfigService } from '../../../_services/config.service';
import { provideMockConfigService } from '../../../_testing/_mocks';

describe('InstanceBadgeComponent', () => {

    const render = (instanceLabel?: string) => {
        TestBed.configureTestingModule({providers: [provideMockConfigService()]});
        TestBed.inject(ConfigService).staticConfig.instanceLabel = instanceLabel;
        const fixture = TestBed.createComponent(InstanceBadgeComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    };

    it('displays the label', () => {
        expect(render('edge').querySelector('.instance-badge')?.textContent).toBe('edge');
    });

    it('renders nothing with no label', () => {
        expect(render().querySelector('.instance-badge')).toBeNull();
    });
});
