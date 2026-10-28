import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, of, throwError } from 'rxjs';
import { PluginPlugComponent } from './plugin-plug.component';
import { mockProvider, provideMockPluginService } from '../../../_testing/_mocks';
import { PluginService } from '../_services/plugin.service';
import { PlugLayout, UIPlug } from '../_models/plugs';

describe('PluginPlugComponent', () => {

    let component: PluginPlugComponent;
    let fixture: ComponentFixture<PluginPlugComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PluginPlugComponent],
            providers: [
                provideRouter([]),
                provideMockPluginService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(PluginPlugComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});

describe('PluginPlugComponent with a context', () => {

    const plug: UIPlug = {
        pluginId:     'foo',
        pluginPath:   'foo',
        id:           'foo-badge',
        location:     'domain.list.item.badges',
        componentTag: 'foo-badge',
        path:         '',
    };

    /** Properties the element had at the moment it was attached to the DOM. */
    let propsOnAttach: Record<string, unknown> | undefined;

    const setup = async (available: Observable<boolean>, layout: PlugLayout) => {
        propsOnAttach = undefined;
        await TestBed.configureTestingModule({
            imports: [PluginPlugComponent],
            providers: [
                provideRouter([]),
                mockProvider(PluginService, {
                    pluginConfig:    () => ({id: 'foo'}),
                    pluginAvailable: () => available,
                    insertElement:   (parent: HTMLElement, tag: string, _: unknown, props?: object) => {
                        const el = document.createElement(tag);
                        Object.assign(el, props);
                        propsOnAttach = {...el} as Record<string, unknown>;
                        parent.appendChild(el);
                        return el;
                    },
                }),
            ],
        })
            .compileComponents();

        const f = TestBed.createComponent(PluginPlugComponent);
        f.componentRef.setInput('plug', plug);
        f.componentRef.setInput('context', {domainId: 'd1'});
        f.componentRef.setInput('layout', layout);
        f.detectChanges();
        return f;
    };

    const element = (f: ComponentFixture<PluginPlugComponent>) =>
        (f.nativeElement as HTMLElement).querySelector('foo-badge') as (HTMLElement & {domainId?: string}) | null;

    it('sets the context on the element before attaching it', async () => {
        const f = await setup(of(true), 'inline');
        expect(propsOnAttach).toEqual({domainId: 'd1'});
        expect(element(f)?.domainId).toBe('d1');
    });

    it('updates the context in place', async () => {
        const f = await setup(of(true), 'inline');
        const el = element(f);

        f.componentRef.setInput('context', {domainId: 'd2'});
        f.detectChanges();

        // Same element, new value
        expect(element(f)).toBe(el);
        expect(el?.domainId).toBe('d2');
    });

    it('renders an inline container', async () => {
        const f = await setup(of(true), 'inline');
        expect(element(f)?.parentElement?.classList).toContain('d-inline');
    });

    it.each<PlugLayout>(['block', 'compact'])('renders a %s container that isn\'t inline', async layout => {
        const f = await setup(of(true), layout);
        expect(element(f)?.parentElement?.classList).not.toContain('d-inline');
    });

    it.each<PlugLayout>(['compact', 'inline'])('shows a load error in the %s layout as a badge', async layout => {
        const f = await setup(throwError(() => 'Boom'), layout);
        const el = f.nativeElement as HTMLElement;

        // A badge with an icon in place of the container, and no alert
        expect(el.querySelector('.alert-danger')).toBeNull();
        expect(el.querySelector('div')).toBeNull();
        const badge = el.querySelector('span.badge');
        expect(badge?.querySelector('fa-icon')).not.toBeNull();

        // The icon alone says nothing to a screen reader: the badge carries the name
        expect(badge?.getAttribute('role')).toBe('img');
        expect(badge?.getAttribute('aria-label')).toBe('Plugin failed to load');
    });

    it('shows a load error in the block layout as an error notice', async () => {
        const f = await setup(throwError(() => 'Boom'), 'block');
        const el = f.nativeElement as HTMLElement;
        expect(el.querySelector('app-notice .notice-error')?.textContent).toContain('Failed to load plugin foo.');
        expect(el.querySelector('span.badge')).toBeNull();
    });
});

describe('PluginPlugComponent routed as a page', () => {

    const setup = async (location: string, url: string) => {
        const data = {plugin: {id: 'foo'}, plug: {location, componentTag: 'foo-page', path: 'page'}};
        await TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    // A domain's page is a child of the domain's route, a user's page has the user's ID in its own
                    {path: 'domains/:domainId', children: [{path: 'page', component: PluginPlugComponent, data}]},
                    {path: 'users/:id',         component: PluginPlugComponent, data},
                    {path: 'page',              component: PluginPlugComponent, data},
                ]),
                mockProvider(PluginService, {
                    pluginConfig:    () => ({id: 'foo'}),
                    pluginAvailable: () => of(true),
                    insertElement:   (parent: HTMLElement, tag: string, _: unknown, props?: object) => {
                        const el = document.createElement(tag);
                        Object.assign(el, props);
                        parent.appendChild(el);
                        return el;
                    },
                }),
            ],
        })
            .compileComponents();

        const harness = await RouterTestingHarness.create();
        await harness.navigateByUrl(url, PluginPlugComponent);
        return harness;
    };

    const element = (h: RouterTestingHarness) =>
        h.routeNativeElement?.querySelector('foo-page') as (HTMLElement & {domainId?: string, userId?: string}) | null;

    it('passes a domain page the domain in the route, following it in place', async () => {
        const h = await setup('domain.page', '/domains/d1/page');
        const comp = h.routeDebugElement?.componentInstance;
        const el = element(h);
        expect(el?.domainId).toBe('d1');
        expect(el?.userId).toBeUndefined();

        // The same page of another domain reuses the component and keeps the element
        await h.navigateByUrl('/domains/d2/page');
        expect(h.routeDebugElement?.componentInstance).toBe(comp);
        expect(element(h)).toBe(el);
        expect(el?.domainId).toBe('d2');
    });

    it('passes a user page the user in the route, following it in place', async () => {
        const h = await setup('user.page', '/users/u1');
        const comp = h.routeDebugElement?.componentInstance;
        const el = element(h);
        expect(el?.userId).toBe('u1');
        expect(el?.domainId).toBeUndefined();

        // The same page of another user reuses the component and keeps the element
        await h.navigateByUrl('/users/u2');
        expect(h.routeDebugElement?.componentInstance).toBe(comp);
        expect(element(h)).toBe(el);
        expect(el?.userId).toBe('u2');
    });

    it('passes any other page no context', async () => {
        const h = await setup('sidebar.main', '/page');
        expect(element(h)).not.toBeNull();
        expect(element(h)?.domainId).toBeUndefined();
        expect(element(h)?.userId).toBeUndefined();
    });

    it('takes no context from a param of a location it doesn\'t belong to', async () => {
        // A user page under a domain's route doesn't pick up the domain ID
        const h = await setup('user.page', '/domains/d1/page');
        expect(element(h)).not.toBeNull();
        expect(element(h)?.domainId).toBeUndefined();
        expect(element(h)?.userId).toBeUndefined();
    });
});
