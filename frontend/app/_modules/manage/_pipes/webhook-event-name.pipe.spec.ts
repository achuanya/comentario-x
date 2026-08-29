import { WebhookEventNamePipe } from './webhook-event-name.pipe';

describe('WebhookEventNamePipe', () => {

    let pipe: WebhookEventNamePipe;

    beforeEach(() => pipe = new WebhookEventNamePipe());

    it('is created', () => {
        expect(pipe).toBeTruthy();
    });

    [
        {in: undefined,                      want: ''},
        {in: null,                           want: ''},
        {in: '',                             want: ''},
        {in: 'foo',                          want: '[foo]'},
        {in: 'webhookEvent.ping',            want: 'Test delivery'},
        {in: 'webhookEvent.commentCreated',  want: 'Comment is created'},
        {in: 'webhookEvent.commentUpdated',  want: 'Comment is updated'},
        {in: 'webhookEvent.commentDeleted',  want: 'Comment is deleted'},
        {in: 'webhookEvent.commentApproved', want: 'Comment is approved'},
        {in: 'webhookEvent.commentRejected', want: 'Comment is rejected'},
    ]
        .forEach(test =>
            it(`transforms '${test.in}' into '${test.want}'`, () =>
                expect(pipe.transform(test.in)).toEqual(test.want)));
});
