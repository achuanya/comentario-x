import { COOKIES, DOMAIN_PAGES, DOMAINS, PATHS, TEST_PATHS, USERS } from '../../support/cy-utils';

context('Email notifications', () => {

    const domainId = DOMAINS.localhost.id;
    const pageId = DOMAIN_PAGES.comments.id;
    const pagePath = TEST_PATHS.comments;

    /** Sender of every notification: the domain's host, with the instance's address. */
    const from = `"${DOMAINS.localhost.host}" <noreply@localhost>`;

    /** Header of every notification: the website's name linking to it. */
    const header = '<a href="http://localhost:8000" style="font-size: 20px; font-weight: bold; color: #1e2127; text-decoration: none;">Test Site</a>';

    const subjNewComment     = 'Test Site: New comment on "Comments"';
    const subjNewReply       = 'Test Site: New reply on "Comments"';
    const subjCommentPending = 'Test Site: Comment awaiting moderation on "Comments"';

    const reasonModeratorsAll     = 'You&#39;ve received this email because the owner of Test Site (localhost:8000) chose to notify moderators for all new comments by email.';
    const reasonModeratorsPending = 'You&#39;ve received this email because the owner of Test Site (localhost:8000) chose to notify moderators of comments pending moderation by email.';
    const reasonReply             = 'You&#39;ve received this email because you opted in to receive email notifications for comment replies on Test Site (localhost:8000).';
    const reasonCommentStatus     = 'You&#39;ve received this email because you opted in to receive email notifications for comment status updates on Test Site (localhost:8000).';
    const reasonNewCommentOnPage  = 'You&#39;ve received this email because you opted in to receive notifications about new comments on this page of Test Site (localhost:8000).';

    const textCommentPending = 'This comment is awaiting moderator approval.';

    beforeEach(cy.backendReset);

    context('moderator', () => {

        it('doesn\'t notify when disabled for domain', () => {
            // Disable moderator emails
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'});

            // Add an anonymous root comment
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Blah 456');

            // Expect no email
            cy.backendHasNoEmail();
        });

        it('doesn\'t notify when disabled for moderator', () => {
            // Disable notifications for Ace
            cy.testSiteLoginViaApi(USERS.ace);
            cy.commenterUpdateSettingsViaApi({
                pageId,
                notifyReplies:           true,
                notifyModerator:         false,
                notifyCommentStatus:     true,
                notifyNewCommentsOnPage: false,
            });

            // Add an anonymous root comment
            cy.clearCookie(COOKIES.embedCommenterSession);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Anonymous Blah');

            // Expect 3 emails for other moderators
            cy.backendHasEmails(
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anonymous Blah']},
                {to: USERS.king.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anonymous Blah']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anonymous Blah']},
            );
        });

        it('notifies of pending comments', () => {
            // Add a comment by registered user
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'My comment');

            // Expect no email
            cy.backendHasNoEmail();

            // Add an anonymous root comment
            cy.clearCookie(COOKIES.embedCommenterSession);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Pending blah');

            // Expect 4 emails: 1 for owner + 3 moderators
            cy.backendHasEmails(
                {to: USERS.ace.email,   from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Pending blah']},
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Pending blah']},
                {to: USERS.king.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Pending blah']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Pending blah']},
            );
        });

        it('notifies of every comment', () => {
            // Set moderator emails to 'all'
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'all'});

            // Add a comment by registered user
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Just a comment');

            // Expect 4 emails: 1 for owner + 3 moderators
            cy.backendHasEmails(
                {to: USERS.ace.email,   from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.jack.email,  from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.king.email,  from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.queen.email, from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
            );

            // Add an anonymous root comment
            cy.clearCookie(COOKIES.embedCommenterSession);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Anon-blah');

            // Expect 8 emails now
            cy.backendHasEmails(
                {to: USERS.ace.email,   from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.jack.email,  from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.king.email,  from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.queen.email, from, subject: subjNewComment, inBody: [header, reasonModeratorsAll, 'Just a comment']},
                {to: USERS.ace.email,   from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anon-blah']},
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anon-blah']},
                {to: USERS.king.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anon-blah']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, textCommentPending, 'Anon-blah']},
            );
        });
    });

    context('reply', () => {

        // Get moderator emails out of the way
        beforeEach(() => cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'}));

        it('doesn\'t notify Anonymous', () => {
            // Reply on an anonymous comment
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '0b5e258b-ecc6-4a9c-9f31-f775d88a258b', 'It is a reply');

            // Expect no email
            cy.backendHasNoEmail();
        });

        it('doesn\'t notify when disabled', () => {
            // Disable reply notifications for Commenter Two
            cy.testSiteLoginViaApi(USERS.commenterTwo);
            cy.commenterUpdateSettingsViaApi({
                pageId,
                notifyReplies:           false,
                notifyModerator:         true,
                notifyCommentStatus:     true,
                notifyNewCommentsOnPage: false,
            });

            // Reply on Commenter Two's comment as Commenter One
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Chihuahua');

            // Expect no email
            cy.backendHasNoEmail();
        });

        it('notifies the author', () => {
            // Reply on Commenter Two's comment
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Chihuahua Dva');

            // Expect one email
            cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject: subjNewReply, inBody: [header, reasonReply, 'Chihuahua Dva']});
        });
    });

    context('comment status', () => {

        // Get moderator emails out of the way
        beforeEach(() => cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'}));

        it('doesn\'t notify Anonymous', () => {
            // Write an anonymous comment
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Pending comment')
                .then(r => {
                    expect(r.body.comment.isPending).true;
                    return r.body.comment;
                })
                .as('comment');

            // Expect no email yet
            cy.backendHasNoEmail();

            // Approve the comment
            cy.testSiteLoginViaApi(USERS.ace);
            cy.get('@comment').then((c: any) => cy.commentModerateViaApi(c.id, true));

            // Still no email
            cy.backendHasNoEmail();
        });

        [
            {status: 'rejected', approve: false, text: 'This comment was rejected by a moderator because it&#39;s spam or inappropriate.'},
            {status: 'approved', approve: true,  text: 'This comment has been approved by a moderator.'},
        ]
            .forEach(test => {

                // Make all new comments be marked pending
                beforeEach(() => cy.backendPatchDomain(domainId, {modAuthenticated: true}));

                it(`doesn't notify of ${test.status} comment when disabled`, () => {
                    // Disable comment status notifications for Commenter One and write a comment
                    cy.testSiteLoginViaApi(USERS.commenterOne);
                    cy.commenterUpdateSettingsViaApi({
                        pageId,
                        notifyReplies:           true,
                        notifyModerator:         true,
                        notifyCommentStatus:     false,
                        notifyNewCommentsOnPage: false,
                    });
                    cy.commentAddViaApi(domainId, pagePath, undefined, 'This is new')
                        .its('body.comment').as('comment')
                        .should('have.a.property', 'isPending', true);

                    // Expect no email yet
                    cy.backendHasNoEmail();

                    // Approve/Reject the comment
                    cy.testSiteLoginViaApi(USERS.ace);
                    cy.get('@comment').then((c: any) => cy.commentModerateViaApi(c.id, test.approve));

                    // Still no email
                    cy.backendHasNoEmail();
                });

                it(`notifies of ${test.status} comment when enabled`, () => {
                    // Write a comment as Commenter One
                    cy.testSiteLoginViaApi(USERS.commenterOne);
                    cy.commentAddViaApi(domainId, pagePath, undefined, 'This is new')
                        .its('body.comment').as('comment');

                    // Expect no email yet
                    cy.backendHasNoEmail();

                    // Approve/Reject the comment
                    cy.testSiteLoginViaApi(USERS.ace);
                    cy.get('@comment').then((c: any) => cy.commentModerateViaApi(c.id, test.approve));

                    // Expect one email
                    cy.backendHasEmails({to: USERS.commenterOne.email, from, subject: `Test Site: Your comment on "Comments" was ${test.status}`, inBody: [header, reasonCommentStatus, 'This is new', test.text]});
                });
            });
    });

    context('new comment on page', () => {

        it('notifies subscribers, but not the author', () => {
            // Enable new comment on page notifications for 3 users
            [USERS.jack, USERS.commenterOne, USERS.commenterTwo]
                .forEach(u => {
                    cy.testSiteLoginViaApi(u);
                    cy.commenterUpdateSettingsViaApi({
                        pageId,
                        notifyReplies:           false,
                        notifyModerator:         false,
                        notifyCommentStatus:     false,
                        notifyNewCommentsOnPage: true,
                    });
                });

            // Write a new comment
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'New on page');

            // Expect two emails
            cy.backendHasEmails(
                {to: USERS.jack.email,         from, subject: subjNewComment, inBody: [header, reasonNewCommentOnPage, 'New on page']},
                {to: USERS.commenterTwo.email, from, subject: subjNewComment, inBody: [header, reasonNewCommentOnPage, 'New on page']},
            );
        });

        it('prioritises emails: moderator > reply > new comment', () => {
            // Set moderator emails to 'all'
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'all'});

            // Enable new comment on page notifications for a moderator and a user
            [USERS.ace, USERS.commenterTwo, USERS.commenterThree]
                .forEach(u => {
                    cy.testSiteLoginViaApi(u);
                    cy.commenterUpdateSettingsViaApi({
                        pageId,
                        notifyReplies:           true,
                        notifyModerator:         true,
                        notifyCommentStatus:     true,
                        notifyNewCommentsOnPage: true,
                    });
                });

            // Write a new reply comment
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Very new!');

            // Expect 5 emails
            cy.backendHasEmails(
                {to: USERS.ace.email,            from, subject: subjNewComment, inBody: [header, reasonModeratorsAll,    'Very new!']},
                {to: USERS.jack.email,           from, subject: subjNewComment, inBody: [header, reasonModeratorsAll,    'Very new!']},
                {to: USERS.king.email,           from, subject: subjNewComment, inBody: [header, reasonModeratorsAll,    'Very new!']},
                {to: USERS.queen.email,          from, subject: subjNewComment, inBody: [header, reasonModeratorsAll,    'Very new!']},
                {to: USERS.commenterTwo.email,   from, subject: subjNewReply,   inBody: [header, reasonReply,            'Very new!']},
                {to: USERS.commenterThree.email, from, subject: subjNewComment, inBody: [header, reasonNewCommentOnPage, 'Very new!']},
            );
        });
    });

    context('website identity', () => {

        beforeEach(() => cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'}));

        /** Reply to Commenter Two's comment and return the resulting email. */
        const replyMail = (subject: string) => {
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Who is it?');
            return cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject}).its(0);
        };

        it('shows the website name and host instead of the logo', () =>
            replyMail(subjNewReply).then(m => {
                expect(m.body)      .contains('>Test Site</a>').and.contains('>localhost:8000</div>');
                expect(m.body)      .contains('<title>Test Site: New reply on &#34;Comments&#34;</title>');
                expect(m.body)      .contains('Powered by Comentario');
                expect(m.body)      .not.contains('logo.png');
                expect(m.embedFiles).to.be.oneOf([null, undefined]);
            }));

        it('only shows the host for a domain without a name', () => {
            cy.backendPatchDomain(domainId, {name: ''});
            replyMail('localhost:8000: New reply on "Comments"').then(m => {
                expect(m.body).contains('>localhost:8000</a>').and.not.contains('>localhost:8000</div>');
                expect(m.body).contains('comment replies on localhost:8000.');
            });
        });
    });

    context('unsubscribe link', () => {

        /** Extract the sole unsubscribe link of the given kind from the email, decoding HTML entities. */
        const unsubscribeLink = (m: Cypress.SentMail, kind: string): string => {
            const matches = m.body.match(/http:\/\/localhost:8080\/api\/mail\/unsubscribe\?[^"]+/g);
            expect(matches, 'unsubscribe links in the email').length(1);
            const link = matches[0].replaceAll('&amp;', '&');
            expect(link).contains(`kind=${kind}`);
            return link;
        };

        /** Follow the given unsubscribe link, verifying the redirect to the homepage and the success notice. */
        const followUnsubscribeLink = (link: string) => {
            cy.visit(link);
            cy.isAt(PATHS.home, {ignoreQuery: true});
            cy.dismissNotice('unsubscribed-ok');
        };

        it('unsubscribes from moderator notifications', () => {
            // Add an anonymous root comment, notifying every moderator
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Phase one');
            cy.backendHasEmails(
                {to: USERS.ace.email,   from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.king.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']})
                // Unsubscribe King via the link in their email
                .then(mails => followUnsubscribeLink(
                    unsubscribeLink(mails.find(m => m.headers['To'] === USERS.king.email), 'moderator')));

            // Add another anonymous comment: every moderator but King gets notified
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Phase two');
            cy.backendHasEmails(
                {to: USERS.ace.email,   from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.king.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase one']},
                {to: USERS.ace.email,   from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase two']},
                {to: USERS.jack.email,  from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase two']},
                {to: USERS.queen.email, from, subject: subjCommentPending, inBody: [header, reasonModeratorsPending, 'Phase two']});
        });

        it('unsubscribes from reply notifications', () => {
            // Get moderator emails out of the way
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'});

            // Reply to Commenter Two's comment as Commenter One
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Reply uno');

            // Expect one email and unsubscribe via its link
            cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject: subjNewReply, inBody: [header, reasonReply, 'Reply uno']})
                .then(mails => followUnsubscribeLink(unsubscribeLink(mails[0], 'reply')));

            // Reply again: no new email arrives
            cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Reply dos');
            cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject: subjNewReply, inBody: [header, reasonReply, 'Reply uno']});
        });

        it('unsubscribes from comment status notifications', () => {
            // Get moderator emails out of the way and make all new comments pending
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none', modAuthenticated: true});

            // Write a comment as Commenter One and approve it as Ace
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Status uno').its('body.comment').as('comment1');
            cy.testSiteLoginViaApi(USERS.ace);
            cy.get('@comment1').then((c: any) => cy.commentModerateViaApi(c.id, true));

            // Expect one email and unsubscribe via its link
            cy.backendHasEmails({to: USERS.commenterOne.email, from, subject: 'Test Site: Your comment on "Comments" was approved', inBody: [header, reasonCommentStatus, 'Status uno']})
                .then(mails => followUnsubscribeLink(unsubscribeLink(mails[0], 'commentStatus')));

            // Repeat the exercise: no new email arrives
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'Status dos').its('body.comment').as('comment2');
            cy.testSiteLoginViaApi(USERS.ace);
            cy.get('@comment2').then((c: any) => cy.commentModerateViaApi(c.id, true));
            cy.backendHasEmails({to: USERS.commenterOne.email, from, subject: 'Test Site: Your comment on "Comments" was approved', inBody: [header, reasonCommentStatus, 'Status uno']});
        });

        it('unsubscribes from new comments on page', () => {
            // Get moderator emails out of the way
            cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'});

            // Subscribe Commenter Two to new comments on the page
            cy.testSiteLoginViaApi(USERS.commenterTwo);
            cy.commenterUpdateSettingsViaApi({
                pageId,
                notifyReplies:           false,
                notifyModerator:         false,
                notifyCommentStatus:     false,
                notifyNewCommentsOnPage: true,
            });

            // Add a root comment as Commenter One
            cy.testSiteLoginViaApi(USERS.commenterOne);
            cy.commentAddViaApi(domainId, pagePath, undefined, 'On-page uno');

            // Expect one email, whose unsubscribe link must reference the page. Unsubscribe via the link
            cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject: subjNewComment, inBody: [header, reasonNewCommentOnPage, 'On-page uno']})
                .then(mails => {
                    const link = unsubscribeLink(mails[0], 'newPageComment');
                    expect(link).contains(`page=${pageId}`);
                    followUnsubscribeLink(link);
                });

            // Add another comment: no new email arrives
            cy.commentAddViaApi(domainId, pagePath, undefined, 'On-page dos');
            cy.backendHasEmails({to: USERS.commenterTwo.email, from, subject: subjNewComment, inBody: [header, reasonNewCommentOnPage, 'On-page uno']});
        });

        context('is refused', () => {

            beforeEach(() => {
                // Get moderator emails out of the way
                cy.backendPatchDomain(domainId, {modNotifyPolicy: 'none'});

                // Trigger a reply notification for Commenter Two and extract the unsubscribe link
                cy.testSiteLoginViaApi(USERS.commenterOne);
                cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'A reply');
                cy.backendGetSentEmails().should('have.length', 1).its(0)
                    .then((m: Cypress.SentMail) => unsubscribeLink(m, 'reply')).as('link');
            });

            it('with a wrong secret', () => {
                cy.get<string>('@link')
                    .then(link => cy.request({
                        url:              link.replace(/secret=[^&]+/, 'secret=00000000-0000-0000-0000-000000000000'),
                        failOnStatusCode: false,
                    }))
                    .then(r => {
                        expect(r.status).eq(401);
                        expect(r.body.id).eq('bad-token');
                    });

                // The user stays subscribed: another reply triggers another email
                cy.commentAddViaApi(domainId, pagePath, '64fb0078-92c8-419d-98ec-7f22c270ef3a', 'Another reply');
                cy.backendHasEmails(
                    {to: USERS.commenterTwo.email, from, subject: subjNewReply, inBody: [header, reasonReply, 'A reply']},
                    {to: USERS.commenterTwo.email, from, subject: subjNewReply, inBody: [header, reasonReply, 'Another reply']});
            });

            it('with an unknown kind', () => {
                cy.get<string>('@link')
                    .then(link => cy.request({url: link.replace(/kind=\w+/, 'kind=blah'), failOnStatusCode: false}))
                    .its('status').should('eq', 422);
            });
        });
    });
});
