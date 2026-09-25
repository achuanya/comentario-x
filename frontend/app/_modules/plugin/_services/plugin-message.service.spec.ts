import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { faCircleQuestion, faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { PluginMessageService } from './plugin-message.service';
import { mockProvider, provideMockAuthService } from '../../../_testing/_mocks';
import { DialogService } from '../../manage/_services/dialog.service';
import { ComentarioPortResponsePayload, PluginEventKind, PluginPortEventConfirmRequest, PluginPortEventKind, PluginSubscriptionKind } from '../_models/messaging';

describe('PluginMessageService', () => {

    let service: PluginMessageService;
    let dialogSvc: DialogService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideMockAuthService(),
                mockProvider(DialogService, {confirm: vi.fn(() => Promise.resolve(true))}),
            ],
        });
        service   = TestBed.inject(PluginMessageService);
        dialogSvc = TestBed.inject(DialogService);
    });

    it('is created', () => {
        expect(service).toBeTruthy();
    });

    describe('port requests', () => {

        let channel: MessageChannel;
        let responses: ComentarioPortResponsePayload<unknown>[];

        beforeEach(() => {
            // Connect the way a plugin does, and collect the responses coming back on the plugin's end of the channel
            channel = new MessageChannel();
            responses = [];
            channel.port1.onmessage = e => e.data.kind === PluginEventKind.Response && responses.push(e.data);
            window.dispatchEvent(new MessageEvent('message', {
                data:  {kind: PluginEventKind.SubRequest, subscriptionKinds: [PluginSubscriptionKind.DomainEvents]},
                ports: [channel.port2],
            }));
        });

        afterEach(() => channel.port1.close());

        /** Wait until the given number of responses has arrived. */
        const responded = (count: number) => vi.waitFor(() => expect(responses.length).toBe(count));

        /** Send a confirmation request with the given overrides. */
        const sendConfirm = (overrides: Partial<PluginPortEventConfirmRequest> = {}) =>
            channel.port1.postMessage({
                kind:        PluginPortEventKind.ConfirmRequest,
                requestId:   'r1',
                message:     'Are you <strong>sure</strong>?',
                actionLabel: 'Do it',
                ...overrides,
            } satisfies PluginPortEventConfirmRequest);

        it('shows a confirmation dialog and responds with the answer', async () => {
            sendConfirm({title: 'Careful', actionType: 'warning', icon: 'question'});
            await responded(1);
            expect(dialogSvc.confirm).toHaveBeenCalledExactlyOnceWith(
                'Are you <strong>sure</strong>?', 'Do it', {title: 'Careful', actionType: 'warning', icon: faCircleQuestion});
            expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'r1', data: {confirmed: true}});
        });

        it('responds to a cancelled dialog with a refusal', async () => {
            vi.mocked(dialogSvc.confirm).mockResolvedValueOnce(false);
            sendConfirm({requestId: 'r2'});
            await responded(1);
            expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'r2', data: {confirmed: false}});
        });

        it('defaults to the warning icon', async () => {
            sendConfirm();
            await responded(1);
            expect(vi.mocked(dialogSvc.confirm).mock.calls[0][2]?.icon).toBe(faExclamationTriangle);
        });

        it('sanitises the dialog content', async () => {
            // The dialog trusts the HTML it's given, which a plugin's message isn't
            // noinspection HtmlRequiredAltAttribute,HtmlDeprecatedAttribute
            sendConfirm({message: '<p onclick="alert(1)">Sure?</p><script>alert(2)</script><img src="x" onerror="alert(3)">'});
            await responded(1);
            const content = vi.mocked(dialogSvc.confirm).mock.calls[0][0] as string;
            expect(content).toContain('Sure?');
            expect(content).not.toMatch(/onclick|onerror|<script|alert\(2\)/);
        });

        it('fails an unknown request right away', async () => {
            channel.port1.postMessage({kind: 'fooRequest', requestId: 'r3'});
            await responded(1);
            expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'r3', error: 'unsupported'});
            expect(dialogSvc.confirm).not.toHaveBeenCalled();
        });

        it('ignores an unknown message that expects no response', async () => {
            channel.port1.postMessage({kind: 'fooNotification'});
            // Follow it with a request, whose response is then the only one
            channel.port1.postMessage({kind: 'fooRequest', requestId: 'r4'});
            await responded(1);
            expect(responses[0].requestId).toBe('r4');
        });
    });
});
