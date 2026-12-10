import { DOMAIN_PAGES, DOMAINS, USERS } from '../../support/cy-utils';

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
});
