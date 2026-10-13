import { DOMAINS, USERS } from '../../support/cy-utils';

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
            entries('/api/audit', {source: 'host', action: 'domain.attrs'}).then(es => expect(actions(es)).to.deep.eq(['domain.attrs']));
            entries('/api/audit', {source: 'plugin:acme'})      .then(es => expect(es).to.be.empty);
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
            get('/api/audit', {source: 'elsewhere'}).its('status').should('eq', 422);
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
});
