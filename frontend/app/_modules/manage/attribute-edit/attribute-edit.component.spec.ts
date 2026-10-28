import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, of } from 'rxjs';
import { Mock, vi } from 'vitest';
import { AttributeEditComponent } from './attribute-edit.component';
import { DialogService } from '../_services/dialog.service';
import { AttrEditRequest, AttrEditResult } from '../../../../generated-api';
import { mockProvider } from '../../../_testing/_mocks';
import { DONE_DURATION_MS } from '../../../_utils/processing-status';

describe('AttributeEditComponent', () => {

    let component: AttributeEditComponent;
    let fixture: ComponentFixture<AttributeEditComponent>;
    let confirm: Mock;
    let update: Mock<(req: AttrEditRequest) => Observable<AttrEditResult>>;
    let updated: Mock;

    const applied:  AttrEditResult = {applied: true, attributes: {}};
    const objected: AttrEditResult = {applied: false, attributes: {}, notifications: [{severity: 'warning', message: 'Nope'}]};

    /** Set the value of the row with the given index. */
    const setRow = (index: number, props: {key?: string; value?: string}) =>
        component.editModel.update(m => ({rows: m.rows.map((r, i) => i === index ? {...r, ...props} : r)}));

    beforeEach(async () => {
        confirm = vi.fn();
        await TestBed.configureTestingModule({
            imports: [AttributeEditComponent],
            providers: [
                mockProvider(DialogService, {confirm}),
                provideRouter([]),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(AttributeEditComponent);
        component = fixture.componentInstance;
        update = vi.fn();
        updated = vi.fn();
        component.updated.subscribe(updated);
        // Keys deliberately out of order: the rows come sorted by key
        fixture.componentRef.setInput('attributes', {b: '2', a: '1'});
        fixture.componentRef.setInput('update', update);
        fixture.detectChanges();
    });

    afterEach(() => vi.useRealTimers());

    /**
     * Save the changes on a fake clock, letting the "done" tick that follows a successful save run its course: it's a
     * timer, and the real one would make the test wait for it, or never end if the clock is stuck.
     */
    const save = async () => {
        vi.useFakeTimers();
        const saving = component.save();
        await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
        await saving;
    };

    it('is created with a row per attribute, sorted by key', () => {
        expect(component).toBeTruthy();
        expect(component.editModel().rows.map(r => r.key)).toEqual(['a', 'b']);
        expect(component.changes()).toEqual([]);
    });

    it('collects changes', () => {
        // Change a value, remove another, add a new attribute, and add one more that is left without a key
        setRow(0, {value: '11'});
        component.toggleRemove(1);
        component.add();
        component.add();
        setRow(2, {key: 'c', value: '3'});
        expect(component.changes()).toEqual([
            {key: 'a', oldValue: '1', newValue: '11'},
            {key: 'b', oldValue: '2', newValue: ''},
            {key: 'c', oldValue: '',  newValue: '3'},
        ]);

        // Restoring the removed attribute and dropping the added one leaves only the change
        component.toggleRemove(1);
        component.toggleRemove(2);
        expect(component.editModel().rows.map(r => r.key)).toEqual(['a', 'b', '']);
        expect(component.changes()).toEqual([{key: 'a', oldValue: '1', newValue: '11'}]);
    });

    it('validates keys', () => {
        component.add();
        expect(component.editForm().invalid()).toBe(true);
        setRow(2, {key: 'a', value: 'x'});
        expect(component.editForm().invalid()).toBe(true);
        setRow(2, {key: ' c'});
        expect(component.editForm().invalid()).toBe(true);
        setRow(2, {key: 'c'});
        expect(component.editForm().invalid()).toBe(false);
    });

    it('saves changes nobody objects to', async () => {
        update.mockReturnValue(of(applied));
        setRow(0, {value: '11'});
        vi.useFakeTimers();
        const saving = component.save();

        // The edit is applied right away, but the owner only hears of it once the tick is over
        await vi.advanceTimersByTimeAsync(DONE_DURATION_MS - 1);
        expect(update).toHaveBeenCalledExactlyOnceWith({changes: [{key: 'a', oldValue: '1', newValue: '11'}]});
        expect(confirm).not.toHaveBeenCalled();
        expect(updated).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await saving;
        expect(updated).toHaveBeenCalledOnce();
    });

    it('forces changes once the objections are confirmed', async () => {
        update.mockReturnValueOnce(of(objected)).mockReturnValueOnce(of(applied));
        confirm.mockResolvedValue(true);
        component.toggleRemove(0);
        await save();
        expect(component.objections()).toEqual(objected.notifications);
        expect(confirm).toHaveBeenCalledOnce();
        expect(update).toHaveBeenNthCalledWith(1, {changes: [{key: 'a', oldValue: '1', newValue: ''}]});
        expect(update).toHaveBeenNthCalledWith(2, {changes: [{key: 'a', oldValue: '1', newValue: ''}], force: true});
        expect(updated).toHaveBeenCalledOnce();
    });

    it('applies nothing when the objections are not overridden', async () => {
        update.mockReturnValue(of(objected));
        confirm.mockResolvedValue(false);
        component.toggleRemove(0);
        await save();
        expect(update).toHaveBeenCalledOnce();
        expect(updated).not.toHaveBeenCalled();
    });
});
