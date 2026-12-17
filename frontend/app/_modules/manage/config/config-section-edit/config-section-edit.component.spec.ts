import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { ConfigSectionEditComponent } from './config-section-edit.component';
import { DynamicConfig } from '../../../../_models/config';

@Component({
    imports: [ConfigSectionEditComponent],
    template: '<app-config-section-edit [fieldTree]="form" [config]="config" section="misc"/>',
})
class HostComponent {
    readonly config = new DynamicConfig([
        {key: 'embed.origins.allowed', value: '$', defaultValue: '$', datatype: 'string', section: 'misc'},
        {key: 'legal.tosUrl',          value: '',  defaultValue: '',  datatype: 'url',    section: 'misc'},
    ]);
    readonly form = form(signal(this.config.toModel()), this.config.buildSchema());
}

describe('ConfigSectionEditComponent', () => {

    it('renders a URL input for url items only', async () => {
        await TestBed.configureTestingModule({imports: [HostComponent]}).compileComponents();
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(el.querySelector<HTMLInputElement>('#legal_tosUrl')?.type).toBe('url');
        expect(el.querySelector<HTMLInputElement>('#embed_origins_allowed')?.type).toBe('text');
    });
});
