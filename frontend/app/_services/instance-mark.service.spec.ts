import { TestBed } from '@angular/core/testing';
import { MockedFunction } from 'vitest';
import { InstanceMarkService } from './instance-mark.service';
import { ConfigService } from './config.service';
import { provideMockConfigService } from '../_testing/_mocks';

describe('InstanceMarkService', () => {

    let service: InstanceMarkService;
    let config: ConfigService;
    let link: HTMLLinkElement;

    beforeEach(() => {
        TestBed.configureTestingModule({providers: [provideMockConfigService()]});
        service = TestBed.inject(InstanceMarkService);
        config  = TestBed.inject(ConfigService);
        config.init = vi.fn().mockResolvedValue(undefined) as MockedFunction<() => Promise<void>>;

        link = document.createElement('link');
        link.rel  = 'icon';
        link.href = 'https://example.com/favicon.png';
        document.head.appendChild(link);

        // Neither image loading nor canvas drawing are available in the test environment
        vi.stubGlobal('Image', class {
            naturalWidth = 32;
            onload?: () => void;
            set src(_: string) {
                this.onload?.();
            }
        });
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            drawImage: vi.fn(),
            fillRect:  vi.fn(),
        } as unknown as RenderingContext & null);
        vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,marked');
    });

    afterEach(() => {
        link.remove();
        document.documentElement.removeAttribute('data-instance-colour');
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('leaves the page alone with no colour configured', async () => {
        await service.init();
        expect(document.documentElement.hasAttribute('data-instance-colour')).toBe(false);
        expect(link.href).toBe('https://example.com/favicon.png');
    });

    describe('with a colour configured', () => {

        beforeEach(async () => {
            config.staticConfig.instanceColour = 'amber';
            await service.init();
        });

        it('applies the preset', () => {
            expect(document.documentElement.getAttribute('data-instance-colour')).toBe('amber');
        });

        it('marks the favicon', () => {
            expect(link.href).toBe('data:image/png;base64,marked');
        });
    });
});
