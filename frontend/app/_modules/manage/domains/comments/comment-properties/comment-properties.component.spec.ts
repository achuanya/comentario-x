import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { CommentPropertiesComponent } from './comment-properties.component';
import { MockHighlightDirective, mockProvider, provideMockApiGeneralService, provideMockDialogService, provideMockDomainSelectorService, provideMockHighlightLoaderStub } from '../../../../../_testing/_mocks';
import { ApiGeneralService, Comment, CommentGet200Response, Domain } from '../../../../../../generated-api';
import { DomainMeta, DomainSelectorService } from '../../../_services/domain-selector.service';
import { provideLanguage } from '../../../../../../environments/languages';

describe('CommentPropertiesComponent', () => {

    let component: CommentPropertiesComponent;
    let fixture: ComponentFixture<CommentPropertiesComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [CommentPropertiesComponent, MockHighlightDirective],
            providers: [
                provideMockApiGeneralService(),
                provideMockDialogService(),
                provideMockDomainSelectorService(),
                provideMockHighlightLoaderStub(),
                provideRouter([]),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(CommentPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});

describe('CommentPropertiesComponent routed', () => {

    let moderate: ReturnType<typeof vi.spyOn>;
    let del: ReturnType<typeof vi.spyOn>;

    /** Navigate to the given URL, then let the comment arrive the way it does from the backend: some time later. */
    const open = async (url: string, comment: Comment) => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([{path: 'comments/:id', component: CommentPropertiesComponent}], withComponentInputBinding()),
                provideMockApiGeneralService(),
                provideMockDialogService(),
                provideMockHighlightLoaderStub(),
                provideLanguage(),
                mockProvider(DomainSelectorService, {domainMeta: signal(new DomainMeta({id: 'd1', host: 'example.com'} as Domain))}),
            ],
        });
        const api = TestBed.inject(ApiGeneralService);
        const loaded = new Subject<CommentGet200Response>();
        vi.spyOn(api, 'commentGet').mockReturnValue(loaded as any);
        moderate = vi.spyOn(api, 'commentModerate').mockReturnValue(of(undefined) as any);
        del      = vi.spyOn(api, 'commentDelete').mockReturnValue(of(undefined) as any);
        const h = await RouterTestingHarness.create(url);
        loaded.next({comment});
        loaded.complete();
        await h.fixture.whenStable();
        h.detectChanges();
        await h.fixture.whenStable();
    };

    it.each`
        action       | approve
        ${'approve'} | ${true}
        ${'reject'}  | ${false}
    `('moderates a pending comment as the URL says: $action', async ({action, approve}) => {
        await open(`/comments/c1?action=${action}`, {id: 'c1', isPending: true});
        expect(moderate).toHaveBeenCalledExactlyOnceWith('c1', {pending: false, approve});
    });

    it('doesn\'t moderate a comment that isn\'t pending', async () => {
        await open('/comments/c1?action=approve', {id: 'c1', isPending: false, isApproved: true});
        expect(moderate).not.toHaveBeenCalled();
    });

    it('deletes the comment as the URL says, once confirmed', async () => {
        await open('/comments/c1?action=delete', {id: 'c1'});
        expect(del).toHaveBeenCalledExactlyOnceWith('c1');
    });

    it('does nothing without an action', async () => {
        await open('/comments/c1', {id: 'c1', isPending: true});
        expect(moderate).not.toHaveBeenCalled();
        expect(del).not.toHaveBeenCalled();
    });
});
