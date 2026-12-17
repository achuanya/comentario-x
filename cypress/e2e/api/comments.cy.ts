import { DOMAIN_PAGES, DOMAINS, DomainConfigKey, USERS } from '../../support/cy-utils';

context('API / Comments', () => {

    context('CommentGet', () => {

        /** Seeded comments on the localhost domain. */
        const SEEDED = {
            othersApproved:    'ef81dbe5-22f6-4d90-958f-834e6f2cdc63', // Approved root comment by Captain Ace
            anonymousPending:  '5c3ed3a3-d1a9-484c-b2c5-b81904700b86', // Pending anonymous reply on the Dynamic page
            anonymousRejected: 'c5010e77-b6f2-454c-87ee-c6ee21a20431', // Rejected anonymous reply on the Dynamic page
        };

        /** Comments by Commenter Two created in before(), by their state. */
        const own = {
            pending:         '',
            rejected:        '',
            rejectedDeleted: '',
            rejectedParent:  '',
            approvedReply:   '', // Approved reply to rejectedParent
        };

        /** Issue a CommentGet request for the comment with the given ID as the currently logged-in user. */
        const commentGet = (id: string) => cy.request({url: `/api/comments/${id}`, failOnStatusCode: false});

        /** Embed API request as the commenter with the given session token. */
        const embedRequest = (method: string, path: string, token: string, body?: any) =>
            cy.request({method, url: `/api/embed/${path}`, body, headers: {'X-User-Session': token}});

        /** Add a comment on the Home page as the commenter with the given session token, returning its ID. */
        const commentAdd = (token: string, markdown: string, parentId?: string) =>
            embedRequest(
                'PUT',
                'comments',
                token,
                {domainId: DOMAINS.localhost.id, path: DOMAIN_PAGES.home.path, markdown, parentId, unregistered: false})
                .then(r => {
                    expect(r.status).eq(200);
                    return r.body.comment.id as string;
                });

        /** Moderate the given comment as the currently logged-in user. */
        const commentModerate = (id: string, pending: boolean, approve: boolean) =>
            cy.request({method: 'POST', url: `/api/comments/${id}`, body: {pending, approve}})
                .its('status').should('eq', 204);

        before(() => {
            cy.backendReset();

            // Add comments as Commenter Two
            cy.request(
                'POST',
                '/api/embed/auth/login',
                {email: USERS.commenterTwo.email, password: USERS.commenterTwo.password, domainId: DOMAINS.localhost.id})
                .its('body.sessionToken')
                .then((token: string) => {
                    commentAdd(token, 'Pending')         .then(id => own.pending = id);
                    commentAdd(token, 'Rejected')        .then(id => own.rejected = id);
                    commentAdd(token, 'Rejected deleted').then(id => own.rejectedDeleted = id);
                    commentAdd(token, 'Rejected parent') .then(id => {
                        own.rejectedParent = id;
                        commentAdd(token, 'Approved reply', id).then(rid => own.approvedReply = rid);
                    });
                });

            // Moderate them as the domain owner: the reply is created first, while its parent is still visible
            cy.loginViaApi(USERS.ace);
            cy.then(() => {
                commentModerate(own.pending,         true,  false);
                commentModerate(own.rejected,        false, false);
                commentModerate(own.rejectedDeleted, false, false);
                commentModerate(own.rejectedParent,  false, false);
                commentModerate(own.approvedReply,   false, true);
            });

            // Delete one of them as its author
            cy.loginViaApi(USERS.commenterTwo);
            cy.then(() => cy.request('DELETE', `/api/comments/${own.rejectedDeleted}`).its('status').should('eq', 204));
        });

        it('refuses an unauthenticated user', () => {
            cy.clearCookies();
            commentGet(SEEDED.othersApproved).its('status').should('eq', 401);
        });

        /** Comment IDs to check, by name, each resolved lazily since own comment IDs only become known in before(). */
        const all: Record<string, () => string> = {
            'another user\'s approved': () => SEEDED.othersApproved,
            'anonymous pending':        () => SEEDED.anonymousPending,
            'anonymous rejected':       () => SEEDED.anonymousRejected,
            'own pending':              () => own.pending,
            'own rejected':             () => own.rejected,
            'own rejected, deleted':    () => own.rejectedDeleted,
            'reply under a rejected':   () => own.approvedReply,
        };

        [
            {name: 'superuser',           user: USERS.root,           visible: Object.keys(all)},
            {name: 'domain owner',        user: USERS.ace,            visible: Object.keys(all)},
            {name: 'domain moderator',    user: USERS.king,           visible: Object.keys(all)},
            // Commenter Two is the author of all the "own" comments
            {name: 'author',              user: USERS.commenterTwo,   visible: ['another user\'s approved', 'own pending', 'own rejected', 'own rejected, deleted', 'reply under a rejected']},
            {name: 'read-only commenter', user: USERS.commenterThree, visible: ['another user\'s approved', 'reply under a rejected']},
            {name: 'non-member',          user: USERS.commenterOne,   visible: []},
        ]
            .forEach(({name, user, visible}) =>
                context(`for a ${name}`, () => {

                    beforeEach(() => cy.loginViaApi(user));

                    Object.entries(all).forEach(([what, id]) =>
                        visible.includes(what) ?
                            it(`returns ${what} comment`, () =>
                                commentGet(id()).then(r => {
                                    expect(r.status)         .eq(200);
                                    expect(r.body.comment.id).eq(id());
                                })) :
                            it(`hides ${what} comment`, () =>
                                commentGet(id()).should('be.apiError', 404, 'not-found')));
                }));
    });

    context('EmbedCommentUpdate', () => {

        const TEXT  = 'Just text';
        const LINK  = 'See [this](https://example.com/)';
        const IMAGE = 'See ![this](https://example.com/a.png)';

        beforeEach(() => {
            cy.backendReset();

            // Hold comments with links or images for moderation
            cy.backendPatchDomain(DOMAINS.localhost.id, {modLinks: true, modImages: true});
            cy.backendUpdateDomainConfig(DOMAINS.localhost.id, {
                [DomainConfigKey.markdownLinksEnabled]:  true,
                [DomainConfigKey.markdownImagesEnabled]: true,
            });
        });

        // The moderation rules must be applied to the new text of the comment, not to the one it replaces
        [
            {name: 'keeps approval when text stays harmless', before: TEXT,  after: 'Other text', reason: ''},
            {name: 'revokes approval when a link is added',   before: TEXT,  after: LINK,         reason: 'Comment contains a link'},
            {name: 'revokes approval when an image is added', before: TEXT,  after: IMAGE,        reason: 'Comment contains an image'},
            {name: 'keeps approval when a link is removed',   before: LINK,  after: TEXT,         reason: ''},
            {name: 'keeps approval when an image is removed', before: IMAGE, after: TEXT,         reason: ''},
        ]
            .forEach(({name, before, after, reason}) =>
                it(name, () => {
                    // Sign in as a regular commenter and as the domain owner
                    cy.request(
                        'POST',
                        '/api/embed/auth/login',
                        {email: USERS.commenterTwo.email, password: USERS.commenterTwo.password, domainId: DOMAINS.localhost.id})
                        .its('body.sessionToken')
                        .as('token');
                    cy.loginViaApi(USERS.ace);

                    // Add a comment and have it approved
                    cy.get<string>('@token')
                        .then(token => cy.commentAddViaApi(DOMAINS.localhost.id, DOMAIN_PAGES.home.path, null, before, undefined, token))
                        .its('body.comment.id')
                        .as('id');
                    cy.get<string>('@id').then(id =>
                        cy.request('POST', `/api/comments/${id}`, {pending: false, approve: true}).its('status').should('eq', 204));

                    // Edit the comment as its author
                    cy.get<string>('@token').then(token =>
                        cy.get<string>('@id').then(id =>
                            cy.request({
                                method:  'PUT',
                                url:     `/api/embed/comments/${id}`,
                                body:    {markdown: after},
                                headers: {'X-User-Session': token},
                            })
                                .its('status').should('eq', 200)));

                    // Verify the resulting state as the domain owner, who can also see the reason
                    cy.get<string>('@id').then(id =>
                        cy.request(`/api/comments/${id}`).its('body.comment').then(c => {
                            expect(c.markdown)           .eq(after);
                            expect(!!c.isPending)        .eq(!!reason);
                            expect(!!c.isApproved)       .eq(!reason);
                            expect(c.pendingReason || '').eq(reason);
                        }));
                }));
    });
});
