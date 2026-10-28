import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { UserAttrsEditComponent } from './user-attrs-edit.component';
import { ApiGeneralService } from '../../../../../generated-api';
import { mockProvider, provideMockAuthService, provideMockDialogService, provideMockPrincipalService } from '../../../../_testing/_mocks';

describe('UserAttrsEditComponent', () => {

    let component: UserAttrsEditComponent;
    let fixture: ComponentFixture<UserAttrsEditComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [UserAttrsEditComponent],
            providers: [
                mockProvider(ApiGeneralService, {userGet: () => of({user: {id: '1234', name: 'Ace'}, attributes: {a: '1'}})}),
                provideMockAuthService(),
                provideMockDialogService(),
                provideMockPrincipalService(),
                provideRouter([]),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(UserAttrsEditComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('id', '1234');
        fixture.detectChanges();
    });

    it('is created and loads the user', () => {
        expect(component).toBeTruthy();
        expect(component.user()?.name).toBe('Ace');
        expect(component.attributes()).toEqual({a: '1'});
    });
});
