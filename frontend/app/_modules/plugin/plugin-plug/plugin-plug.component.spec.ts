import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, ParamMap } from '@angular/router';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { PluginPlugComponent } from './plugin-plug.component';
import { mockProvider, provideMockActivatedRoute, provideMockPluginService } from '../../../_testing/_mocks';
import { PluginService } from '../_services/plugin.service';
import { PlugLayout, UIPlug } from '../_models/plugs';

describe('PluginPlugComponent', () => {

    let component: PluginPlugComponent;
    let fixture: ComponentFixture<PluginPlugComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PluginPlugComponent],
            providers: [
                provideMockActivatedRoute(),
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
                provideMockActivatedRoute(),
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

    /** Param map of the domain's route, which the page's route is a child of. */
    let domainParams: BehaviorSubject<ParamMap>;

    /** Param map of the page's own route, which a user's page has the user's ID in. */
    let ownParams: BehaviorSubject<ParamMap>;

    const setup = async (location: string) => {
        domainParams = new BehaviorSubject(convertToParamMap({domainId: 'd1'}));
        ownParams = new BehaviorSubject(convertToParamMap({id: 'u1'}));
        await TestBed.configureTestingModule({
            imports: [PluginPlugComponent],
            providers: [
                mockProvider(ActivatedRoute, {
                    snapshot:     {data: {plugin: {id: 'foo'}, plug: {location, componentTag: 'foo-page', path: 'page'}}},
                    // The root, the domain's route, the page's own
                    pathFromRoot: [
                        {paramMap: of(convertToParamMap({}))},
                        {paramMap: domainParams},
                        {paramMap: ownParams},
                    ],
                }),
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

        const f = TestBed.createComponent(PluginPlugComponent);
        f.detectChanges();
        return f;
    };

    const element = (f: ComponentFixture<PluginPlugComponent>) =>
        (f.nativeElement as HTMLElement).querySelector('foo-page') as (HTMLElement & {domainId?: string, userId?: string}) | null;

    it('passes a domain page the domain in the route, following it in place', async () => {
        const f = await setup('domain.page');
        const el = element(f);
        expect(el?.domainId).toBe('d1');
        expect(el?.userId).toBeUndefined();

        // The same page of another domain keeps the element
        domainParams.next(convertToParamMap({domainId: 'd2'}));
        f.detectChanges();
        expect(element(f)).toBe(el);
        expect(el?.domainId).toBe('d2');
    });

    it('passes a user page the user in the route, following it in place', async () => {
        const f = await setup('user.page');
        const el = element(f);
        expect(el?.userId).toBe('u1');
        expect(el?.domainId).toBeUndefined();

        // The same page of another user keeps the element
        ownParams.next(convertToParamMap({id: 'u2'}));
        f.detectChanges();
        expect(element(f)).toBe(el);
        expect(el?.userId).toBe('u2');
    });

    it('passes any other page no context', async () => {
        const f = await setup('sidebar.main');
        expect(element(f)).not.toBeNull();
        expect(element(f)?.domainId).toBeUndefined();
        expect(element(f)?.userId).toBeUndefined();
    });
});
