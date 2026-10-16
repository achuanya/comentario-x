import { DOMAIN_PAGES, DOMAINS, USERS } from '../../support/cy-utils';

context('Audit log API', () => {

    const domainUrl = `/api/domains/${DOMAINS.localhost.id}/audit`;

    /** Get the given URL, without failing on an error status. */
    const get = (url: string, qs?: Record<string, string>) => cy.request({url, qs, failOnStatusCode: false});

    /**
     * Get the entries at the given URL, expecting success. They mustn't be typed as any[], which Cypress takes for a list
     * of elements, wrapping it in JQuery.
     */
    const entries = (url: string, qs?: Record<string, string>) =>
        cy.request({url, qs}).then(r => {
            expect(r.status).eq(200);
            return r.body.entries as Record<string, any>[];
        });

    /** Return the actions of the given entries. */
    const actions = (es: any[]) => es.map(e => e.action);

    /** Return the distinct actions of the given entries. Every test signs in, so the number of sign-ins varies. */
    const kinds = (es: any[]) => [...new Set(actions(es))];

    before(() => {
        cy.backendReset();

        // King fails to sign in, then signs in, which records two entries about King for King to see
        cy.request({method: 'POST', url: '/api/auth/login', body: {email: USERS.king.email, password: 'wrong'}, failOnStatusCode: false})
            .its('status').should('eq', 401);
        cy.loginViaApi(USERS.king);

        // Ace, the owner of localhost, makes it read-only: an entry the domain's owners see
        cy.loginViaApi(USERS.ace);
        cy.request('PUT', `/api/domains/${DOMAINS.localhost.id}/readonly`, {readonly: true}).its('status').should('eq', 204);

        // Root edits the domain's attributes: an entry of the domain only superusers see
        cy.loginViaApi(USERS.root);
        cy.request('PUT', `/api/domains/${DOMAINS.localhost.id}/attrs`, {changes: [{key: 'a', oldValue: '', newValue: '1'}]})
            .its('status').should('eq', 200);
    });

    // Sign out, without recording it
    beforeEach(() => cy.clearCookies());

    context('unauthenticated', () => {

        ['/api/audit', domainUrl, '/api/user/audit'].forEach(url =>
            it(`is refused at ${url}`, () => get(url).its('status').should('eq', 401)));
    });

    context('all entries', () => {

        it('are refused to a non-superuser', () => {
            cy.loginViaApi(USERS.ace);
            get('/api/audit').then(r => {
                expect(r.status) .eq(403);
                expect(r.body.id).eq('no-superuser');
            });
        });

        it('are listed to a superuser, newest first, with everything about them', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit').then(es => {
                expect(actions(es)).to.include.members(['auth.loginFailed', 'auth.login', 'domain.readonly', 'domain.attrs']);
                expect(es.map(e => e.createdTime)).to.deep.eq(es.map(e => e.createdTime).sort().reverse());

                // The read-only switch, as Ace made it
                const e = es.find(e => e.action === 'domain.readonly');
                expect(e.pluginId)     .eq('');
                expect(e.outcome)      .eq('success');
                expect(e.actorKind)    .eq('user');
                expect(e.actorUserId)  .eq(USERS.ace.id);
                expect(e.actorName)    .eq(`${USERS.ace.name} <${USERS.ace.email}>`);
                expect(e.actorExists)  .eq(true);
                expect(e.objectType)   .eq('domain');
                expect(e.objectId)     .eq(DOMAINS.localhost.id);
                expect(e.objectName)   .eq(DOMAINS.localhost.host);
                expect(e.objectExists) .eq(true);
                expect(e.domainId)     .eq(DOMAINS.localhost.id);
                expect(e.audience)     .eq('domain');
                expect(e.message)      .eq('Changed domain read-only status');
                expect(e.details)      .deep.eq({changes: [{key: 'readonly', old: false, new: true}]});
                expect(e.ip)           .not.empty;
                expect(e.correlationId).not.empty;

                // The failed attempt
                const f = es.find(e => e.action === 'auth.loginFailed');
                expect(f.outcome)       .eq('failed');
                expect(f.actorKind)     .eq('anonymous');
                expect(f.objectId)      .eq(USERS.king.id);
                expect(f.details.reason).eq('wrongPassword');
            });
        });

        it('are filtered', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'domain.'})          .then(es => expect(actions(es)).to.have.members(['domain.readonly', 'domain.attrs']));
            entries('/api/audit', {action: 'auth.login'})       .then(es => expect(kinds(es)).to.deep.eq(['auth.login']));
            entries('/api/audit', {outcome: 'failed'})          .then(es => expect(actions(es)).to.deep.eq(['auth.loginFailed']));
            entries('/api/audit', {actorUserId: USERS.ace.id})  .then(es => expect(kinds(es)).to.have.members(['domain.readonly', 'auth.login']));
            entries('/api/audit', {objectType: 'user', objectId: USERS.king.id})
                .then(es => expect(kinds(es)).to.have.members(['auth.login', 'auth.loginFailed']));
            entries('/api/audit', {method: 'local'})            .then(es => expect(kinds(es)).to.deep.eq(['auth.login']));
            entries('/api/audit', {method: 'sso'})              .then(es => expect(es).to.be.empty);
            entries('/api/audit', {pluginId: 'none', action: 'domain.attrs'}).then(es => expect(actions(es)).to.deep.eq(['domain.attrs']));
            entries('/api/audit', {pluginId: 'acme'})           .then(es => expect(es).to.be.empty);
            entries('/api/audit', {to: '2000-01-01T00:00:00Z'}) .then(es => expect(es).to.be.empty);
        });

        it('are paged by the last entry received', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit').then(all =>
                entries('/api/audit', {before: all[1].id}).then(rest =>
                    expect(rest.map(e => e.id)).to.deep.eq(all.slice(2).map(e => e.id))));
        });

        it('refuse an invalid filter', () => {
            cy.loginViaApi(USERS.root);
            get('/api/audit', {action: 'user_ban'}).its('status').should('eq', 400);
            get('/api/audit', {pluginId: 'x'.repeat(256)}).its('status').should('eq', 422);
        });
    });

    context('domain entries', () => {

        it('are refused to a domain user other than an owner', () => {
            cy.loginViaApi(USERS.king);
            get(domainUrl).its('status').should('eq', 403);
        });

        it('are listed to an owner, only those meant for owners, and without the IP', () => {
            cy.loginViaApi(USERS.ace);
            entries(domainUrl).then(es => {
                expect(actions(es)).to.deep.eq(['domain.readonly']);
                expect(es[0].ip)           .to.be.undefined;
                expect(es[0].audience)     .to.be.undefined;
                expect(es[0].correlationId).to.be.undefined;
            });
        });

        it('are all listed to a superuser', () => {
            cy.loginViaApi(USERS.root);
            entries(domainUrl).then(es => expect(actions(es)).to.deep.eq(['domain.attrs', 'domain.readonly']));
        });
    });

    context('own entries', () => {

        it('are the user\'s sign-ins and failed attempts', () => {
            cy.loginViaApi(USERS.king);
            entries('/api/user/audit').then(es => {
                // The sign-in just made comes first, the failed attempt made before them all last
                expect(kinds(es)).to.deep.eq(['auth.login', 'auth.loginFailed']);
                expect(es.every(e => e.objectId === USERS.king.id)).to.be.true;
                expect(es[0].ip).not.empty;
                expect(es[0].message).eq('Signed in');
            });
        });

        it('leave out entries about others', () => {
            cy.loginViaApi(USERS.ace);
            entries('/api/user/audit').then(es => {
                expect(es.every(e => e.objectId === USERS.ace.id)).to.be.true;
                expect(actions(es)).not.to.include('domain.readonly');
            });
        });
    });

    context('correlation', () => {

        /** Correlation ID of the request that locked King out. */
        let lockoutID: string;

        /** Sign in as King with a wrong password, returning the response. */
        const failLogin = () =>
            cy.request({method: 'POST', url: '/api/auth/login', body: {email: USERS.king.email, password: 'wrong'}, failOnStatusCode: false});

        before(() => {
            cy.backendReset();

            // With a single attempt allowed, the second failed one also locks King out: two entries of one request
            cy.backendUpdateDynConfig({'auth.login.local.maxAttempts': 1});
            failLogin().its('status').should('eq', 401);
            failLogin().then(r => {
                expect(r.status).eq(401);
                lockoutID = r.headers['x-comentario-correlation-id'] as string;
                expect(lockoutID).to.match(/^[0-9a-f-]{36}$/);
            });
        });

        it('filters the entries of one request', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {correlationId: lockoutID}).then(es => {
                expect(actions(es)).to.deep.eq(['user.lock', 'auth.loginFailed']);
                expect(es.every(e => e.correlationId === lockoutID)).to.be.true;
            });

            // The first attempt was a request of its own
            entries('/api/audit', {action: 'auth.loginFailed'}).then(es => {
                expect(es).to.have.length(2);
                expect(es[0].correlationId).eq(lockoutID);
                expect(es[1].correlationId).not.eq(lockoutID);
            });

            // Combined with other criteria, and for a request that recorded nothing
            entries('/api/audit', {correlationId: lockoutID, action: 'user.'}).then(es => expect(actions(es)).to.deep.eq(['user.lock']));
            entries('/api/audit', {correlationId: '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b'}).then(es => expect(es).to.be.empty);
        });

        it('refuses a malformed correlation ID', () => {
            cy.loginViaApi(USERS.root);
            get('/api/audit', {correlationId: 'not-a-uuid'}).its('status').should('eq', 422);
        });
    });

    context('page entries', () => {

        /** Page properties as they were before any changes. */
        const pages: Record<string, Record<string, any>> = {};

        /** Fetch the page with the given ID, storing it under the given key. */
        const fetchPage = (key: string, id: string) =>
            cy.request(`/api/domain-pages/${id}`).then(r => pages[key] = r.body.page);

        /** Update the page with the given ID on behalf of the currently signed-in user. */
        const updatePage = (id: string, path: string, title: string, isReadonly: boolean) =>
            cy.request('PUT', `/api/domain-pages/${id}`, {path, title, isReadonly}).its('status').should('eq', 204);

        /** The page entries visible at the given URL, newest first. */
        const pageEntries = (url: string) => entries(url, {action: 'page.'});

        before(() => {
            cy.backendReset();

            // Remember the pages as they are
            cy.loginViaApi(USERS.ace);
            fetchPage('readonly', DOMAIN_PAGES.readonly.id);
            fetchPage('double',   DOMAIN_PAGES.double.id);
            fetchPage('comments', DOMAIN_PAGES.comments.id);

            // Ace, the owner, edits the read-only page, then saves it again unchanged, which records nothing
            updatePage(DOMAIN_PAGES.readonly.id, '/readonly-renamed/', 'Renamed', false);
            updatePage(DOMAIN_PAGES.readonly.id, '/readonly-renamed/', 'Renamed', false);

            // King, a moderator, locks the home page from the embed
            cy.request('POST', '/api/embed/auth/login', {email: USERS.king.email, password: USERS.king.password, domainId: DOMAINS.localhost.id})
                .then(r => cy.request({
                    method:  'PUT',
                    url:     `/api/embed/page/${DOMAIN_PAGES.home.id}`,
                    body:    {isReadonly: true},
                    headers: {'X-User-Session': r.body.sessionToken},
                }))
                .its('status').should('eq', 204);

            // Ace moves the double page's data to the home page, then deletes the comments page
            cy.request('POST', `/api/domain-pages/${DOMAIN_PAGES.double.id}/move`, {targetPageId: DOMAIN_PAGES.home.id})
                .its('status').should('eq', 204);
            cy.request('DELETE', `/api/domain-pages/${DOMAIN_PAGES.comments.id}`).its('status').should('eq', 204);
        });

        it('are recorded for every change made, newest first', () => {
            cy.loginViaApi(USERS.root);
            pageEntries('/api/audit').then(es => {
                expect(actions(es)).to.deep.eq(['page.delete', 'page.move', 'page.update', 'page.update']);
                expect(es.every(e => e.objectType === 'page' && e.domainId === DOMAINS.localhost.id && e.audience === 'domain')).to.be.true;
                expect(es.every(e => e.outcome === 'success')).to.be.true;
                const [del, move, lock, edit] = es;

                // The deletion, of a page that's gone along with its comments
                expect(del.actorUserId) .eq(USERS.ace.id);
                expect(del.objectId)    .eq(DOMAIN_PAGES.comments.id);
                expect(del.objectName)  .eq(DOMAINS.localhost.host + DOMAIN_PAGES.comments.path);
                expect(del.objectExists).not.to.be.true;
                expect(del.details)     .deep.eq({countComments: pages.comments.countComments, countViews: pages.comments.countViews});
                expect(del.message)     .eq(`Deleted page with ${pages.comments.countComments} comments`);

                // The move, of a page that's gone as well
                expect(move.actorUserId) .eq(USERS.ace.id);
                expect(move.objectId)    .eq(DOMAIN_PAGES.double.id);
                expect(move.objectName)  .eq(DOMAINS.localhost.host + DOMAIN_PAGES.double.path);
                expect(move.objectExists).not.to.be.true;
                expect(move.details).deep.eq({
                    countComments: pages.double.countComments,
                    countViews:    pages.double.countViews,
                    targetPageId:  DOMAIN_PAGES.home.id,
                    targetPath:    DOMAIN_PAGES.home.path,
                });
                expect(move.message).eq(`Moved ${pages.double.countComments} comments to ${DOMAIN_PAGES.home.path}`);

                // The moderator's lock from the embed, only naming what changed
                expect(lock.actorUserId) .eq(USERS.king.id);
                expect(lock.objectId)    .eq(DOMAIN_PAGES.home.id);
                expect(lock.objectExists).eq(true);
                expect(lock.details)     .deep.eq({changes: [{key: 'isReadonly', old: false, new: true}]});
                expect(lock.message)     .eq('Updated page');

                // The owner's edit, named after the new path, the repeated save recording nothing
                expect(edit.actorUserId) .eq(USERS.ace.id);
                expect(edit.objectId)    .eq(DOMAIN_PAGES.readonly.id);
                expect(edit.objectName)  .eq(`${DOMAINS.localhost.host}/readonly-renamed/`);
                expect(edit.objectExists).eq(true);
                expect(edit.details).deep.eq({changes: [
                    {key: 'path',       old: DOMAIN_PAGES.readonly.path, new: '/readonly-renamed/'},
                    {key: 'title',      old: pages.readonly.title,       new: 'Renamed'},
                    {key: 'isReadonly', old: true,                       new: false},
                ]});
            });
        });

        it('are filtered by object type', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {objectType: 'page'})
                .then(es => expect(actions(es)).to.deep.eq(['page.delete', 'page.move', 'page.update', 'page.update']));
            entries('/api/audit', {objectType: 'page', objectId: DOMAIN_PAGES.home.id})
                .then(es => expect(actions(es)).to.deep.eq(['page.update']));
        });

        it('are listed to the domain\'s owner', () => {
            cy.loginViaApi(USERS.ace);
            pageEntries(domainUrl).then(es => expect(actions(es)).to.deep.eq(['page.delete', 'page.move', 'page.update', 'page.update']));
        });
    });

    context('unauthenticated auth entries', () => {

        const newUser = {email: 'imp@example.com', name: 'Imp', password: 'Passw0rd'};
        let newUserId: string;

        /** Request a password reset for the given email, which always succeeds. */
        const requestReset = (email: string) =>
            cy.request('POST', '/api/auth/password-reset', {email}).its('status').should('eq', 204);

        /** Call back the given OAuth provider without an auth session, which fails. */
        const callBack = (provider: string) =>
            get(`/api/oauth/${provider}/callback`).its('status').should('eq', 401);

        before(() => {
            cy.backendReset();

            // A new user signs up and confirms their email by following the link they got
            cy.request('POST', '/api/auth/profile', newUser).its('status').should('eq', 200);
            cy.backendGetSentEmails().then((ms: Cypress.SentMail[]) => {
                const link = ms[0].body.match(/http:\/\/localhost:8080\/api\/auth\/confirm\?access_token=[^"]+/)[0];
                cy.request({url: link.replace(/&amp;/g, '&'), followRedirect: false}).its('status').should('eq', 307);
            });

            // Password resets are requested for a local user, an unknown email, and a federated user
            requestReset(USERS.ace.email);
            requestReset('nobody@example.com');
            requestReset(USERS.githubUser.email);

            // Federated sign-ins fail for want of an auth session
            callBack('github');
            callBack('sso');
        });

        it('record the email confirmation', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'user.create'}).then(es => newUserId = es[0].objectId);
            entries('/api/audit', {action: 'user.confirm'}).then(es => {
                expect(es).to.have.length(1);
                expect(es[0].outcome)    .eq('success');
                expect(es[0].actorKind)  .eq('user');
                expect(es[0].actorUserId).eq(newUserId);
                expect(es[0].objectId)   .eq(newUserId);
                expect(es[0].objectName) .eq(`${newUser.name} <${newUser.email}>`);
                expect(es[0].audience)   .eq('self');
                expect(es[0].message)    .eq('Confirmed email');
            });
        });

        it('record password reset requests, whatever their outcome', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'auth.forgotPwd'}).then(es => {
                expect(es.map(e => [e.objectName, e.outcome, e.audience, e.details?.reason])).to.deep.eq([
                    [`${USERS.githubUser.name} <${USERS.githubUser.email}>`, 'failed',  'self',      'notLocal'],
                    ['nobody@example.com',                                   'failed',  'superuser', 'unknownUser'],
                    [`${USERS.ace.name} <${USERS.ace.email}>`,               'success', 'self',      undefined],
                ]);
                expect(es.every(e => e.actorKind === 'anonymous')).to.be.true;
                expect(es[2].objectId).eq(USERS.ace.id);
                expect(es[2].message) .eq('Requested password reset');
            });
        });

        it('show a password reset request to the user it is about', () => {
            cy.loginViaApi(USERS.ace);
            entries('/api/user/audit').then(es => expect(actions(es)).to.include('auth.forgotPwd'));
        });

        it('record failed federated sign-ins, filtered by method', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'auth.loginFailed', method: 'sso'}).then(es => {
                expect(es).to.have.length(1);
                expect(es[0].outcome).eq('failed');
                expect(es[0].actorKind).eq('anonymous');
                expect(es[0].audience).eq('superuser');
                expect(es[0].details).deep.eq({method: 'sso', reason: 'auth session cookie missing'});
            });
            entries('/api/audit', {action: 'auth.loginFailed', method: 'federated'}).then(es => {
                expect(es).to.have.length(1);
                expect(es[0].details).deep.eq({method: 'federated', idp: 'github', reason: 'auth session cookie missing'});
            });
        });
    });

    context('entries of deleted users', () => {

        const eve = {email: 'eve@example.com', name: 'Eve', password: 'Passw0rd'};
        let eveId: string;

        /** Sign in with the given credentials, expecting the given status. */
        const login = (email: string, password: string, status: number) =>
            cy.request({method: 'POST', url: '/api/auth/login', body: {email, password}, failOnStatusCode: false})
                .its('status').should('eq', status);

        before(() => {
            cy.backendReset();

            // Someone fails to sign in with Eve's email before she has an account
            login(eve.email.toUpperCase(), 'whatever', 401);

            // Eve signs up, confirms her email, fails to sign in once, then signs in
            cy.request('POST', '/api/auth/profile', eve).then(r => {
                expect(r.status).eq(200);
                eveId = r.body.id;
            });
            cy.backendGetSentEmails().then((ms: Cypress.SentMail[]) => {
                const link = ms[0].body.match(/http:\/\/localhost:8080\/api\/auth\/confirm\?access_token=[^"]+/)[0];
                cy.request({url: link.replace(/&amp;/g, '&'), followRedirect: false}).its('status').should('eq', 307);
            });
            login(eve.email, 'wrong', 401);
            cy.loginViaApi(eve);

            // Eve deletes her own account
            cy.request({method: 'DELETE', url: '/api/auth/profile', body: {deleteComments: false}}).its('status').should('eq', 200);

            // King signs in, then Root deletes him
            cy.clearCookies();
            cy.loginViaApi(USERS.king);
            cy.clearCookies();
            cy.loginViaApi(USERS.root);
            cy.request({method: 'DELETE', url: `/api/users/${USERS.king.id}`, body: {deleteComments: false}}).its('status').should('eq', 200);
        });

        it('keep the user\'s ID, but neither their name nor their IP', () => {
            cy.loginViaApi(USERS.root);

            // Entries about Eve, her own deletion included
            entries('/api/audit', {objectType: 'user', objectId: eveId}).then(es => {
                expect(kinds(es)).to.include.members(['user.delete', 'auth.login', 'auth.loginFailed', 'user.confirm', 'user.create']);
                expect(es.every(e => !e.objectName && !e.ip && !e.objectExists)).to.be.true;
                const del = es.find(e => e.action === 'user.delete');
                expect(del.actorUserId).eq(eveId);
                expect(del.actorName)  .not.to.be.ok;
                expect(del.actorExists).not.to.be.true;
                expect(del.details)    .deep.eq({self: true, deleteComments: false, purgeComments: false, countDeletedComments: 0});
            });

            // Entries made by Eve
            entries('/api/audit', {actorUserId: eveId}).then(es => {
                expect(es).not.to.be.empty;
                expect(es.every(e => !e.actorName && !e.ip)).to.be.true;
            });

            // The attempt made with her email before she had an account
            entries('/api/audit', {action: 'auth.loginFailed'}).then(es => {
                expect(es.some(e => e.objectName?.toLowerCase().includes(eve.email))).to.be.false;
                expect(es.some(e => !e.objectId && !e.objectName && e.details?.reason === 'unknownUser')).to.be.true;
            });
        });

        it('keep the IP of the superuser deleting a user', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'user.delete', objectId: USERS.king.id}).then(es => {
                expect(es).to.have.length(1);
                expect(es[0].objectName) .not.to.be.ok;
                expect(es[0].actorUserId).eq(USERS.root.id);
                expect(es[0].actorName)  .eq(`${USERS.root.name} <${USERS.root.email}>`);
                expect(es[0].ip)         .to.be.a('string').and.not.be.empty;
            });
            entries('/api/audit', {actorUserId: USERS.king.id}).then(es => {
                expect(es).not.to.be.empty;
                expect(es.every(e => !e.actorName && !e.ip)).to.be.true;
            });
        });

        it('leave other users\' entries alone', () => {
            cy.loginViaApi(USERS.root);
            entries('/api/audit', {action: 'auth.login', actorUserId: USERS.root.id}).then(es => {
                expect(es).not.to.be.empty;
                expect(es.every(e => e.actorName === `${USERS.root.name} <${USERS.root.email}>` && e.ip)).to.be.true;
            });
        });
    });
});
