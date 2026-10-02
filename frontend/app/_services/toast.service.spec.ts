import { TestBed } from '@angular/core/testing';
import { ToastService } from './toast.service';
import { NoticeService } from './notice.service';
import { provideMockAuthService, provideMockNoticeService } from '../_testing/_mocks';

describe('ToastService', () => {

    let service: ToastService;
    let noticeSvc: NoticeService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideMockAuthService(),
                provideMockNoticeService(),
            ],
        });
        service   = TestBed.inject(ToastService);
        noticeSvc = TestBed.inject(NoticeService);
    });

    it('turns a message ID into a notice', () => {
        service.success('data-saved');
        expect(noticeSvc.success).toHaveBeenCalledWith({messageId: 'data-saved'});
    });

    it('carries a toast kept on route change over', () => {
        service.error({messageId: 'bad-token', keepOnRouteChange: true});
        expect(noticeSvc.error).toHaveBeenCalledWith(expect.objectContaining({messageId: 'bad-token', carryOver: true}));
    });

    it('routes add() by severity', () => {
        service.add({severity: 'warning', message: 'w'});
        service.add({message: 'i'});
        expect(noticeSvc.warning).toHaveBeenCalledWith(expect.objectContaining({message: 'w'}));
        expect(noticeSvc.info).toHaveBeenCalledWith(expect.objectContaining({message: 'i'}));
    });

    it('offers to log in on a 401 meaning the user isn\'t logged in', () => {
        service.info({messageId: 'unauthenticated', errorCode: 401});
        service.error({messageId: 'email-already-exists', errorCode: 401});
        expect(noticeSvc.info).toHaveBeenCalledWith(expect.objectContaining({actions: [expect.objectContaining({primary: true})]}));
        expect(noticeSvc.error).toHaveBeenCalledWith(expect.objectContaining({actions: undefined}));
    });

    it('clears page notices', () => {
        service.clear();
        expect(noticeSvc.clear).toHaveBeenCalledWith('page');
    });
});
