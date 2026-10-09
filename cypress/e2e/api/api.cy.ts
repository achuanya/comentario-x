import { DOMAINS, USERS } from '../../support/cy-utils';

context('API', () => {

    before(cy.backendReset);

    context('XSRF protection', () => {

        /** Post to the given endpoint with an empty body, adding the provided cross-origin related headers. */
        const post = (url: string, headers: Record<string, string>) =>
            cy.request({method: 'POST', url, body: {}, headers, failOnStatusCode: false});

        it('rejects a cross-site call to the AuthSignup endpoint', () =>
            post('/api/auth/profile', {'Sec-Fetch-Site': 'cross-site', Origin: 'http://evil.example.org'})
                .then(r => {
                    expect(r.status).eq(403);
                    expect(r.body.id)     .eq('xsrf-check-failed');
                    expect(r.body.message).eq('Cross-origin request rejected');
                    expect(r.body.details).not.empty;
                }));

        it('rejects a same-site call to the AuthSignup endpoint', () =>
            post('/api/auth/profile', {'Sec-Fetch-Site': 'same-site', Origin: 'http://sub.localhost:8080'})
                .then(r => {
                    expect(r.status)  .eq(403);
                    expect(r.body.id) .eq('xsrf-check-failed');
                }));

        it('rejects a call with a foreign Origin and no Sec-Fetch-Site', () =>
            post('/api/auth/profile', {Origin: 'http://evil.example.org'})
                .then(r => {
                    expect(r.status)  .eq(403);
                    expect(r.body.id) .eq('xsrf-check-failed');
                }));

        it('allows a same-origin call to the AuthSignup endpoint', () =>
            // The call passes the XSRF check and gets rejected by the request validation instead
            post('/api/auth/profile', {'Sec-Fetch-Site': 'same-origin'})
                .then(r => {
                    expect(r.status).eq(422);
                    expect(r.body.id).not.eq('xsrf-check-failed');
                }));

        it('allows a call without Sec-Fetch-Site and Origin', () =>
            post('/api/auth/profile', {})
                .then(r => {
                    expect(r.status).eq(422);
                    expect(r.body.id).not.eq('xsrf-check-failed');
                }));

        it('exempts the embed endpoints, which are cross-site by design', () =>
            // The call passes the XSRF check and gets rejected by the request validation instead
            post('/api/embed/comments/counts', {'Sec-Fetch-Site': 'cross-site', Origin: 'http://evil.example.org'})
                .then(r => {
                    expect(r.status).eq(422);
                    expect(r.body.id).not.eq('xsrf-check-failed');
                }));
    });

    context('direct attribute edit', () => {

        /** Edit the attributes at the given URL, without failing on an error status. */
        const edit = (url: string, body: any) =>
            cy.request({method: 'PUT', url, body, failOnStatusCode: false});

        const userUrl   = `/api/users/${USERS.king.id}/attrs`;
        const domainUrl = `/api/domains/${DOMAINS.localhost.id}/attrs`;

        beforeEach(cy.backendReset);

        [userUrl, domainUrl].forEach(url => {

            it(`is refused to a non-superuser at ${url}`, () => {
                cy.loginViaApi(USERS.king);
                edit(url, {changes: [{key: 'a', oldValue: '', newValue: '1'}]})
                    .then(r => {
                        expect(r.status) .eq(403);
                        expect(r.body.id).eq('no-superuser');
                    });
            });

            it(`applies changes at ${url}`, () => {
                cy.loginViaApi(USERS.root);
                edit(url, {changes: [{key: 'a', oldValue: '', newValue: '1'}, {key: 'b', oldValue: '', newValue: '2'}]})
                    .then(r => {
                        expect(r.status).eq(200);
                        expect(r.body)  .deep.eq({applied: true, attributes: {a: '1', b: '2'}});
                    });
                edit(url, {changes: [{key: 'a', oldValue: '1', newValue: ''}, {key: 'b', oldValue: '2', newValue: '22'}]})
                    .then(r => {
                        expect(r.status).eq(200);
                        expect(r.body)  .deep.eq({applied: true, attributes: {b: '22'}});
                    });
            });

            it(`refuses changes based on outdated values at ${url}`, () => {
                cy.loginViaApi(USERS.root);
                edit(url, {changes: [{key: 'a', oldValue: '', newValue: '1'}]}).its('status').should('eq', 200);
                edit(url, {changes: [{key: 'a', oldValue: '', newValue: '2'}]})
                    .then(r => {
                        expect(r.status)      .eq(409);
                        expect(r.body.id)     .eq('attrs-changed');
                        expect(r.body.details).eq('a');
                    });
            });

            it(`refuses invalid changes at ${url}`, () => {
                cy.loginViaApi(USERS.root);
                edit(url, {changes: [{key: 'a', newValue: '1'}, {key: 'a', newValue: '2'}]})
                    .then(r => {
                        expect(r.status) .eq(400);
                        expect(r.body.id).eq('invalid-input-data');
                    });
                edit(url, {changes: []}).its('status').should('eq', 422);
            });
        });

        it('is refused for Anonymous user', () => {
            cy.loginViaApi(USERS.root);
            edit(`/api/users/${USERS.anonymous.id}/attrs`, {changes: [{key: 'a', newValue: '1'}]})
                .its('status').should('eq', 404);
        });
    });
});
