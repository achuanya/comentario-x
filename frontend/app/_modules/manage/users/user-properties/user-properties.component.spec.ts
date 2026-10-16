import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { of } from 'rxjs';
import { UserPropertiesComponent } from './user-properties.component';
import { mockProvider, provideMockConfigService, provideMockNoticeService, provideMockPrincipalService } from '../../../../_testing/_mocks';
import { ApiGeneralService } from '../../../../../generated-api';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';
import { UIPlug } from '../../../plugin/_models/plugs';
import { provideLanguage } from '../../../../../environments/languages';

describe('UserPropertiesComponent', () => {

    let component: UserPropertiesComponent;
    let fixture: ComponentFixture<UserPropertiesComponent>;

    /** A plug in the user.details location. */
    const detailsPlug: UIPlug = {
        pluginId:     'acme',
        pluginPath:   'acme',
        id:           'acme-user-details-0',
        location:     'user.details',
        componentTag: 'acme-user-panel',
        path:         '',
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [UserPropertiesComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                mockProvider(ApiGeneralService, {
                    userGet:         () => of({user: {id: 'u1', email: 'u1@example.com'}, attributes: {}, domainUsers: [], domains: []}),
                    userSessionList: () => of([]),
                    auditList:       () => of({entries: []}),
                }),
                provideMockNoticeService(),
                provideMockPrincipalService(),
                provideMockConfigService(),
                mockProvider(PluginService, {
                    pluginConfig:       () => undefined,
                    pluginAvailable:    () => of(false),
                    uiPlugsForLocation: (location: string) => location === 'user.details' ? [detailsPlug] : undefined,
                }),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(UserPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('renders a user.details plug with the user as its context', async () => {
        fixture.componentRef.setInput('id', 'u1');
        await fixture.whenStable();
        fixture.detectChanges();

        const plugs = fixture.debugElement.queryAll(By.directive(PluginPlugComponent))
            .map(de => de.componentInstance as PluginPlugComponent);
        expect(plugs.length).toBe(1);
        expect(plugs[0].plug()).toBe(detailsPlug);
        expect(plugs[0].context()).toEqual({userId: 'u1'});
    });
});
