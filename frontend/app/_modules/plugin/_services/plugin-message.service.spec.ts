import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { faCircleQuestion, faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { PluginMessageService } from './plugin-message.service';
import { mockProvider, provideMockAuthService } from '../../../_testing/_mocks';
import { ConfigService } from '../../../_services/config.service';
import { DialogService } from '../../manage/_services/dialog.service';
import { NoticeService } from '../../../_services/notice.service';
import { ComentarioPortResponsePayload, PluginEventKind, PluginPortEventConfirmRequest, PluginPortEventKind, PluginPortEventPublishNotice, PluginSubscriptionKind } from '../_models/messaging';

describe('PluginMessageService', () => {

    let service: PluginMessageService;
    let dialogSvc: DialogService;
    let noticeSvc: NoticeService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideMockAuthService(),
                mockProvider(DialogService, {confirm: vi.fn(() => Promise.resolve(true))}),
                mockProvider(NoticeService),
                mockProvider(ConfigService, {pluginConfig: {plugins: [{id: 'plg', path: 'plg'}]}}),
            ],
        });
        service   = TestBed.inject(PluginMessageService);
        dialogSvc = TestBed.inject(DialogService);
        noticeSvc = TestBed.inject(NoticeService);
    });

    it('is created', () => {
        expect(service).toBeTruthy();
    });

    describe('port requests', () => {

        let channel: MessageChannel;
        let responses: ComentarioPortResponsePayload<unknown>[];

        /**
         * Connect the way a plugin does, which posts to its own window, and collect the responses coming back on the
         * plugin's end of the channel.
         */
        const connect = (pluginId?: string, init: MessageEventInit = {}) => {
            channel = new MessageChannel();
            responses = [];
            channel.port1.onmessage = e => e.data.kind === PluginEventKind.Response && responses.push(e.data);
            window.dispatchEvent(new MessageEvent('message', {
                data:   {kind: PluginEventKind.SubRequest, subscriptionKinds: [PluginSubscriptionKind.DomainEvents], pluginId},
                ports:  [channel.port2],
                source: window,
                origin: location.origin,
                ...init,
            }));
        };

        /** Reconnect with the given arguments and verify the host doesn't listen on the port. */
        const expectIgnored = async (...args: Parameters<typeof connect>) => {
            channel.port1.close();
            connect(...args);
            channel.port1.postMessage({kind: 'fooRequest', requestId: 'r1'});
            // Nobody listens on the port, so nothing ever comes back
            await new Promise(resolve => setTimeout(resolve, 50));
            expect(responses).toEqual([]);
        };

        beforeEach(() => connect('plg'));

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

        it('ignores a subscription request without a plugin ID', () => expectIgnored());

        it('ignores a subscription request from a plugin the instance has no config for', () => expectIgnored('other'));

        it('ignores a subscription request posted by another window', () => {
            // Whatever holds a reference to the app's window (an opener, a parent frame) can post to it
            const other = new MessageChannel().port1;
            return expectIgnored('plg', {source: other});
        });

        it('ignores a subscription request from another origin', () =>
            expectIgnored('plg', {origin: 'https://evil.example.com'}));

        it('ignores an unknown message that expects no response', async () => {
            channel.port1.postMessage({kind: 'fooNotification'});
            // Follow it with a request, whose response is then the only one
            channel.port1.postMessage({kind: 'fooRequest', requestId: 'r4'});
            await responded(1);
            expect(responses[0].requestId).toBe('r4');
        });

        describe('notices', () => {

            /** Publish a notice with the given overrides. */
            const publish = (overrides: Partial<PluginPortEventPublishNotice> = {}) =>
                channel.port1.postMessage({
                    kind:      PluginPortEventKind.PublishNotice,
                    requestId: 'n1',
                    key:       'payment-failed',
                    severity:  'warning',
                    placement: 'global',
                    lifetime:  'sticky',
                    dismiss:   'none',
                    message:   'Your <strong>payment</strong> failed',
                    ...overrides,
                } satisfies PluginPortEventPublishNotice);

            it('raises a published notice under a key scoped with the plugin ID', async () => {
                publish({revision: '7', title: 'Payment', actions: [{label: 'Fix', route: '/fix', primary: true}]});
                await responded(1);
                expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'n1'});
                expect(noticeSvc.raise).toHaveBeenCalledExactlyOnceWith({
                    key:         'plg:payment-failed',
                    revision:    '7',
                    severity:    'warning',
                    placement:   'global',
                    lifetime:    'sticky',
                    dismiss:     'none',
                    title:       'Payment',
                    messageHtml: 'Your <strong>payment</strong> failed',
                    actions:     [{label: 'Fix', route: '/fix', primary: true}],
                });
            });

            it('sanitises the message', async () => {
                // noinspection HtmlRequiredAltAttribute,HtmlDeprecatedAttribute
                publish({message: '<b onclick="alert(1)">Hi</b><script>alert(2)</script><img src="x" onerror="alert(3)">'});
                await responded(1);
                const html = vi.mocked(noticeSvc.raise).mock.calls[0][0].messageHtml!;
                expect(html).toContain('Hi');
                expect(html).not.toMatch(/onclick|onerror|<script|alert\(2\)/);
            });

            it('takes a notice without a request ID silently', async () => {
                publish({requestId: undefined});
                channel.port1.postMessage({kind: 'fooRequest', requestId: 'r5'});
                await responded(1);
                expect(responses[0].requestId).toBe('r5');
                expect(noticeSvc.raise).toHaveBeenCalledOnce();
            });

            it('refuses a modal notice', async () => {
                publish({placement: 'modal'});
                await responded(1);
                expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'n1', error: 'unsupported'});
                expect(noticeSvc.raise).not.toHaveBeenCalled();
            });

            it('refuses a notice without a key', async () => {
                publish({key: ''});
                channel.port1.postMessage({kind: PluginPortEventKind.RetractNotice, requestId: 'n2', key: ''});
                await responded(2);
                expect(responses.map(r => r.error)).toEqual(['unsupported', 'unsupported']);
                expect(noticeSvc.raise).not.toHaveBeenCalled();
                expect(noticeSvc.retract).not.toHaveBeenCalled();
            });

            it('retracts a notice by its scoped key', async () => {
                channel.port1.postMessage({kind: PluginPortEventKind.RetractNotice, requestId: 'n2', key: 'payment-failed'});
                await responded(1);
                expect(responses[0]).toEqual({kind: PluginEventKind.Response, requestId: 'n2'});
                expect(noticeSvc.retract).toHaveBeenCalledExactlyOnceWith('plg:payment-failed');
            });

            it('retracts the notices still published when the port closes', async () => {
                publish({key: 'a'});
                publish({key: 'b', requestId: 'n2'});
                channel.port1.postMessage({kind: PluginPortEventKind.RetractNotice, requestId: 'n3', key: 'a'});
                await responded(3);
                vi.mocked(noticeSvc.retract).mockClear();
                channel.port1.close();
                await vi.waitFor(() => expect(noticeSvc.retract).toHaveBeenCalledExactlyOnceWith('plg:b'));
            });

            it('raises a notice by a message ID known to the host, with error details', async () => {
                publish({message: undefined, messageId: 'unknown-error', errorCode: 500, details: 'boom', error: {x: 1}, placement: 'page', lifetime: 'route', dismiss: 'once'});
                await responded(1);
                expect(noticeSvc.raise).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                    key:         'plg:payment-failed',
                    placement:   'page',
                    messageHtml: undefined,
                    messageId:   'unknown-error',
                    errorCode:   500,
                    details:     'boom',
                    error:       {x: 1},
                }));
            });
        });
    });
});
