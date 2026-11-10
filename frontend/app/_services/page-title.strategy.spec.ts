import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, TitleStrategy } from '@angular/router';
import { PageTitleStrategy } from './page-title.strategy';
import { ConfigService } from './config.service';
import { provideMockConfigService } from '../_testing/_mocks';

@Component({template: ''})
class DummyComponent {}

describe('PageTitleStrategy', () => {

    let router: Router;
    let title: Title;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {path: 'login', component: DummyComponent, title: 'Log in'},
                    {path: 'none',  component: DummyComponent},
                    {
                        path:      'parent',
                        component: DummyComponent,
                        title:     'Parent',
                        children: [
                            {path: '',      component: DummyComponent},
                            {path: 'child', component: DummyComponent, title: 'Child'},
                        ],
                    },
                ]),
                {provide: TitleStrategy, useClass: PageTitleStrategy},
                provideMockConfigService(),
            ],
        });
        router = TestBed.inject(Router);
        title  = TestBed.inject(Title);
    });

    [
        {url: '/login',        want: 'Log in - Comentario'},
        {url: '/none',         want: 'Comentario'},
        {url: '/parent',       want: 'Parent - Comentario'},
        {url: '/parent/child', want: 'Child - Comentario'},
    ]
        .forEach(test =>
            it(`sets title for ${test.url}`, async () => {
                await router.navigateByUrl(test.url);
                expect(title.getTitle()).toBe(test.want);
            }));

    [
        {url: '/login', want: '[edge] Log in - Comentario'},
        {url: '/none',  want: '[edge] Comentario'},
    ]
        .forEach(test =>
            it(`prefixes title for ${test.url} with the instance label`, async () => {
                TestBed.inject(ConfigService).staticConfig.instanceLabel = 'edge';
                await router.navigateByUrl(test.url);
                expect(title.getTitle()).toBe(test.want);
            }));
});
