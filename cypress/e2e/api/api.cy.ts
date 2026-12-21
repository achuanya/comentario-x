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

        // The tests share the outer reset, so each of them must remove the attributes it adds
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
                edit(url, {changes: [{key: 'b', oldValue: '22', newValue: ''}]}).its('status').should('eq', 200);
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
                edit(url, {changes: [{key: 'a', oldValue: '1', newValue: ''}]}).its('status').should('eq', 200);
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

    context('version disclosure', () => {

        const get = (url: string) => cy.request({url, failOnStatusCode: false});

        it('discloses no versions in the instance config', () =>
            get('/api/config').then(r => {
                expect(r.status).eq(200);
                expect(r.body.staticConfig).not.to.have.any.keys('version', 'buildDate', 'dbVersion');
            }));

        it('refuses versions to an anonymous caller', () =>
            get('/api/config/versions').its('status').should('eq', 401));

        it('refuses versions to a user owning no domains', () => {
            cy.loginViaApi(USERS.commenterOne);
            get('/api/config/versions').its('status').should('eq', 403);
        });

        it('returns the server version only to a domain owner', () => {
            cy.loginViaApi(USERS.ace);
            get('/api/config/versions').then(r => {
                expect(r.status)        .eq(200);
                expect(r.body.current)  .eq('1.2.3');
                expect(r.body.buildDate).to.be.a('string').and.not.empty;
                expect(r.body).not.to.have.any.keys('dbVersion', 'latestRelease', 'isUpgradable', 'plugins');
            });
        });

        it('returns versions to a superuser', () => {
            cy.loginViaApi(USERS.root);
            get('/api/config/versions').then(r => {
                expect(r.status)           .eq(200);
                expect(r.body.current)     .eq('1.2.3');
                expect(r.body.dbVersion)   .eq('Multigalactic DB v417');
                expect(r.body.buildDate)   .to.be.a('string').and.not.empty;
                expect(r.body.isUpgradable).eq(false);
                expect(r.body.plugins ?? []).to.be.an('array'); // Omitted when no plugins are loaded
            });
        });
    });

    context('domain name', () => {

        /** Create or update a domain with the given name (omitted if undefined), as the currently logged-in user. */
        const save = (method: 'POST' | 'PUT', name: string | undefined) =>
            cy.request({
                method,
                url:              method === 'POST' ? '/api/domains' : `/api/domains/${DOMAINS.localhost.id}`,
                body:             {domain: {host: method === 'POST' ? 'named.example.com' : DOMAINS.localhost.host, isHttps: false, name}},
                failOnStatusCode: false,
            });

        beforeEach(() => cy.loginViaApi(USERS.ace));

        (['POST', 'PUT'] as const).forEach(method => {

            it(`is required on ${method}`, () => {
                save(method, undefined).its('status').should('eq', 422);
                save(method, '')       .its('status').should('eq', 422);
            });

            it(`can't be blank on ${method}`, () => {
                save(method, '   ').then(r => {
                    expect(r.status)      .eq(400);
                    expect(r.body.id)     .eq('invalid-prop-value');
                    expect(r.body.details).eq('name must not be blank');
                });
            });
        });

        it('is visible to a non-owner', () => {
            cy.loginViaApi(USERS.king);
            cy.request(`/api/domains/${DOMAINS.localhost.id}`).its('body.domain.name').should('eq', DOMAINS.localhost.name);
        });
    });

    context('domain extension config', () => {

        const url = `/api/domains/${DOMAINS.localhost.id}`;
        const mask = '********';

        /** Save the localhost domain as is, with the given extensions, as the currently logged-in user. */
        const saveExtensions = (extensions: {id: string; config: string}[]) =>
            cy.request(url).then(r => {
                // Send the domain back, minus its read-only properties
                const domain = {...r.body.domain};
                ['id', 'createdTime', 'isReadonly', 'ssoSecretConfigured', 'countComments', 'countViews', 'rootUrl']
                    .forEach(k => delete domain[k]);
                return cy.request({
                    method: 'PUT',
                    url,
                    body: {
                        domain,
                        configuration:   r.body.configuration.map(({key, value}: {key: string; value: string}) => ({key, value})),
                        federatedIdpIds: r.body.federatedIdpIds,
                        extensions,
                    },
                    failOnStatusCode: false,
                });
            });

        /** Fetch the domain as the given user and return its extensions. */
        const getExtensions = (user: typeof USERS.ace) => {
            cy.loginViaApi(user);
            return cy.request(url).then(r => {
                expect(r.status).eq(200);
                return r.body.extensions;
            });
        };

        before(() => {
            // Configure an extension, holding an API key, as the domain owner
            cy.loginViaApi(USERS.ace);
            saveExtensions([{id: 'akismet', config: '# Key\napiKey=s3cret'}]).its('status').should('eq', 200);
        });

        [
            {name: 'moderator',           user: USERS.king},
            {name: 'commenter',           user: USERS.commenterTwo},
            {name: 'read-only commenter', user: USERS.commenterThree},
        ]
            .forEach(({name, user}) =>
                it(`hides it from a ${name}`, () =>
                    getExtensions(user).then(exts => {
                        expect(exts.map((e: any) => e.id)).deep.eq(['akismet']);
                        expect(exts[0]).not.to.have.property('config');
                    })));

        it('returns it masked to the owner', () =>
            getExtensions(USERS.ace).its('0.config').should('eq', `# Key\napiKey=${mask}`));

        it('returns it masked to a superuser', () =>
            getExtensions(USERS.root).its('0.config').should('eq', `# Key\napiKey=${mask}`));

        it('returns kind and params of an extension', () =>
            getExtensions(USERS.ace).its('0').then(ex => {
                expect(ex.kind)     .eq('commentScanner');
                expect(ex.exclusive).eq(false);
                expect(ex.params)   .deep.eq([{name: 'apiKey', type: 'string', secret: true, public: false}]);
            }));

        it('lists kind and params of available extensions', () => {
            cy.loginViaApi(USERS.ace);
            cy.request('/api/config/extensions').its('body.extensions').then(exts => {
                expect(exts.map((e: any) => e.id)).deep.eq([
                    'akismet', 'apiLayer.spamChecker', 'cloudflare.turnstile', 'comentario.pow', 'google.recaptcha2',
                    'google.recaptcha3', 'hcaptcha', 'perspective']);
                expect(exts.map((e: any) => e.kind)).deep.eq([
                    'commentScanner', 'commentScanner', 'captcha', 'captcha', 'captcha', 'captcha', 'captcha', 'commentScanner']);
                expect(exts.map((e: any) => e.exclusive)).deep.eq([false, false, true, true, true, true, true, false]);
                expect(exts[1].config).eq('#apiKey=...\nthreshold=5');
                expect(exts[1].params[1]).deep.eq({name: 'threshold', type: 'number', default: '5', min: 1, max: 10, secret: false, public: false});
                // Proof of work needs no key, only its difficulty can be configured
                expect(exts[3].config).eq('maxNumber=100000');
                expect(exts[3].requiresKey).eq(false);
                expect(exts[3].params).deep.eq([
                    {name: 'maxNumber', type: 'integer', default: '100000', min: 1000, max: 10000000, secret: false, public: false},
                ]);
                // The third-party CAPTCHAs need a key, none of which is configured globally in e2e
                expect(exts[2].config).eq('#siteKey=...\n#secret=...');
                expect(exts[2].requiresKey).eq(true);
                expect(exts[2].params).deep.eq([
                    {name: 'siteKey', type: 'string', secret: false, public: true},
                    {name: 'secret',  type: 'string', secret: true,  public: false},
                ]);
                expect(exts[4].config).eq('#siteKey=...\n#secret=...');
                expect(exts[4].requiresKey).eq(true);
                expect(exts[5].config).eq('#siteKey=...\n#secret=...\nminScore=0.5');
            });
        });

        context('when saving', () => {

            beforeEach(() => cy.loginViaApi(USERS.ace));

            /** Expect a save of the given extensions to be rejected with details containing the given text. */
            const expectRejected = (extensions: {id: string; config: string}[], details: string) =>
                saveExtensions(extensions).then(r => {
                    expect(r.status)      .eq(400);
                    expect(r.body.id)     .eq('invalid-prop-value');
                    expect(r.body.details).contains(details);
                });

            it('rejects an unknown parameter', () =>
                expectRejected([{id: 'akismet', config: 'name=akismet'}], 'name: unknown parameter'));

            it('rejects a malformed line', () =>
                expectRejected([{id: 'perspective', config: 'toxicity'}], 'line 1: expected key=value'));

            it('rejects a value out of range', () =>
                expectRejected([{id: 'perspective', config: 'toxicity=1.5'}], 'toxicity: 1.5 is greater than 1'));

            it('rejects a non-number value', () =>
                expectRejected([{id: 'apiLayer.spamChecker', config: 'threshold=high'}], 'threshold: "high" is not a number'));

            it('rejects the same extension twice', () =>
                expectRejected([{id: 'akismet', config: ''}, {id: 'akismet', config: ''}], 'extension "akismet" is listed more than once'));

            it('rejects a masked secret with nothing stored', () =>
                expectRejected([{id: 'perspective', config: `apiKey=${mask}`}], 'apiKey: the value is hidden'));

            it('keeps the stored secret sent back masked', () => {
                // Save with the masked value, adding another param
                saveExtensions([{id: 'akismet', config: `# Key\napiKey=${mask}`}, {id: 'perspective', config: 'toxicity=0.2'}])
                    .its('status').should('eq', 200);
                getExtensions(USERS.ace).then(exts => {
                    expect(exts.map((e: any) => e.config)).deep.eq([`# Key\napiKey=${mask}`, 'toxicity=0.2']);
                });

                // The stored value is still there: a masked value now saves for Akismet but not for Perspective, which
                // got no key
                saveExtensions([{id: 'akismet', config: `apiKey=${mask}`}]).its('status').should('eq', 200);
                expectRejected([{id: 'perspective', config: `apiKey=${mask}`}], 'apiKey: the value is hidden');
            });

            it('rejects a parameter of the proof-of-work CAPTCHA', () =>
                expectRejected([{id: 'comentario.pow', config: 'difficulty=5'}], 'difficulty: unknown parameter'));

            it('rejects two CAPTCHA extensions', () =>
                expectRejected([{id: 'comentario.pow', config: ''}, {id: 'comentario.pow', config: ''}], 'listed more than once'));

            it('rejects a proof-of-work difficulty that is out of range or not an integer', () => {
                expectRejected([{id: 'comentario.pow', config: 'maxNumber=999'}],      'maxNumber: 999 is less than 1000');
                expectRejected([{id: 'comentario.pow', config: 'maxNumber=10000001'}], 'maxNumber: 10000001 is greater than 10000000');
                expectRejected([{id: 'comentario.pow', config: 'maxNumber=5e4'}],      'maxNumber: "5e4" is not an integer');
            });

            it('accepts the proof-of-work CAPTCHA, with or without a difficulty', () => {
                saveExtensions([{id: 'comentario.pow', config: ''}]).its('status').should('eq', 200);
                saveExtensions([{id: 'comentario.pow', config: 'maxNumber=250000'}]).its('status').should('eq', 200);
            });
        });
    });
});
