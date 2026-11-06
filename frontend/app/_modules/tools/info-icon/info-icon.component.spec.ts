import { Component, TemplateRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap';
import { InfoIconComponent } from './info-icon.component';
import { provideMockDocsService } from '../../../_testing/_mocks';

describe('InfoIconComponent', () => {

    let component: InfoIconComponent;
    let fixture: ComponentFixture<InfoIconComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [InfoIconComponent],
            providers: [
                provideMockDocsService(),
            ],
        })
            .compileComponents();
    });

    beforeEach(() => {
        fixture = TestBed.createComponent(InfoIconComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    describe('tooltip', () => {

        const tooltip = () => fixture.debugElement.injector.get(NgbTooltip).ngbTooltip;

        it('carries the text on a non-clickable icon', () => {
            fixture.componentRef.setInput('tooltip', 'Some text');
            fixture.detectChanges();
            expect(tooltip()).toBe('Some text');
        });

        it('takes the template on a clickable icon', () => {
            fixture.componentRef.setInput('tooltip', 'Some text');
            fixture.componentRef.setInput('docLink', '/kb/domain');
            fixture.detectChanges();
            expect(tooltip()).toBeInstanceOf(TemplateRef);
        });

        it('goes back to the text when the link is gone', () => {
            fixture.componentRef.setInput('tooltip', 'Some text');
            fixture.componentRef.setInput('docLink', '/kb/domain');
            fixture.detectChanges();
            fixture.componentRef.setInput('docLink', undefined);
            fixture.detectChanges();
            expect(tooltip()).toBe('Some text');
        });
    });

    describe('content', () => {

        @Component({
            template: `
                <app-info-icon id="empty"> </app-info-icon>
                <app-info-icon id="full" tooltip="Hint"><b>Plan</b> Pro</app-info-icon>
                <app-info-icon id="linked" docLink="/kb/domain">Domain</app-info-icon>`,
            imports: [InfoIconComponent],
        })
        class HostComponent {}

        const body = (id: string) => {
            const f = TestBed.createComponent(HostComponent);
            f.detectChanges();
            return f.nativeElement.querySelector(`#${id} > .info-icon-body`) as HTMLAnchorElement;
        };
        const content = (id: string) => body(id).querySelector(':scope > .info-icon-content') as HTMLElement;

        it('is empty with nothing projected, whitespace aside', () => expect(content('empty').childNodes.length).toBe(0));

        it('precedes the icon', () => {
            const el = content('full');
            expect(el.innerHTML).toBe('<b>Plan</b> Pro');
            expect(el.nextElementSibling?.tagName).toBe('FA-ICON');
        });

        it('is no link without a doc URL', () => {
            const a = body('full');
            expect(a.hasAttribute('href')).toBe(false);
            expect(a.hasAttribute('target')).toBe(false);
        });

        it('is a link, content and icon alike, with a doc URL', () => {
            const a = body('linked');
            expect(a.getAttribute('href')).toBeTruthy();
            expect(a.getAttribute('target')).toBe('_blank');
            expect(a.getAttribute('rel')).toBe('noopener');
            expect(content('linked').textContent).toBe('Domain');
        });
    });
});
