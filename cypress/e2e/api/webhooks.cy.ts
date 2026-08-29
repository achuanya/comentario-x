// noinspection BadExpressionStatementJS

import { DOMAINS, InstanceConfigKey, TEST_PATHS, USERS, WEBHOOK_SINK_URL } from '../../support/cy-utils';

/** ID of the domain most tests run against. Owned by Ace, moderated by King, commented on by Commenter Two. */
const DOMAIN_ID = DOMAINS.localhost.id;

/** ID of a second domain, used for verifying events don't leak across domains. */
const OTHER_DOMAIN_ID = DOMAINS.market.id;

/**
 * The webhook sink, reached under a different host. The SSRF guard sits in the dialer, so it only has a say when a
 * connection is actually made: the tests that expect a target to be blocked have to use a host the delivery client
 * holds no keep-alive connection to, and no other test may use this one.
 */
const SINK_URL_UNPOOLED = WEBHOOK_SINK_URL.replace('//localhost:', '//127.0.0.1:');

/** ID of a UUID-shaped object that doesn't exist. */
const UNKNOWN_ID = '00000000-0000-0000-0000-0000deadbeef';

/** Value an unset date-time property carries: the API serialises it as the zero date rather than omitting it. */
const NO_TIME = '0001-01-01T00:00:00.000Z';

/** How long a test waits before concluding that nothing is going to be delivered. */
const NO_DELIVERY_WAIT = 1500;

/** Issue a request to the given General API endpoint, without failing the test on a non-2xx status. */
const api = (method: string, path: string, body?: any) =>
    cy.request({method, url: `/api${path}`, body, failOnStatusCode: false});

/** Parse the payload of a delivery received by the sink. */
const payloadOf = (d: Cypress.ReceivedWebhook) => JSON.parse(d.body);

/** Compute the hex HMAC-SHA256 of the given message, keyed with the given hex secret. */
const hmacSha256Hex = (hexSecret: string, message: string): Cypress.Chainable<string> =>
    cy.wrap(
        crypto.subtle
            .importKey(
                'raw',
                Uint8Array.from(hexSecret.match(/../g)!.map(b => parseInt(b, 16))),
                {name: 'HMAC', hash: 'SHA-256'},
                false,
                ['sign'])
            .then(key => crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
            .then(sig => Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')),
        {log: false});

/** Add a comment on the given page of the localhost domain via the Embed API, returning the created comment. */
const commentAdd = (path: string, markdown: string, token?: string) =>
    cy.commentAddViaApi(DOMAIN_ID, path, null, markdown, token ? undefined : 'Anonymous Ann', token)
        .its('body.comment');

context('API / Webhooks', () => {

    beforeEach(() => {
        cy.backendReset();
        cy.loginViaApi(USERS.ace);
    });

    context('event type registry', () => {

        it('serves the subscribable event types', () =>
            api('GET', '/config/webhook-events').then(r => {
                expect(r.status).eq(200);
                const types = r.body.eventTypes as any[];

                // comment.created is there, described by an i18n key the client resolves
                const cc = types.find(t => t.id === 'comment.created');
                expect(cc)               .not.undefined;
                expect(cc.section)       .eq('comments');
                expect(cc.descriptionKey).eq('webhookEvent.commentCreated');

                // 'ping' is a real event type, but it can't be subscribed to, so it isn't offered
                expect(types.map(t => t.id)).not.include('ping');
            }));
    });

    context('webhook management', () => {

        it('registers a webhook, disclosing the secret exactly once', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'My hook'}).then(({webhook, secret}) => {
                // The secret is a 32-byte hex string, returned right here and never again
                expect(secret).match(/^[0-9a-f]{64}$/);
                expect(webhook)                .not.have.property('secret');
                expect(webhook.hasSecret)      .true;
                expect(webhook.url)            .eq(WEBHOOK_SINK_URL);
                expect(webhook.name)           .eq('My hook');
                expect(webhook.isEnabled)      .true;
                expect(webhook.events)         .deep.eq(['comment.created']);
                expect(webhook.domainId)       .eq(DOMAIN_ID);
                expect(webhook.userCreated)    .eq(USERS.ace.id);
                expect(webhook.countFailStreak).eq(0);

                // Fetching it back doesn't disclose the secret either
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.status)             .eq(200);
                    expect(r.body.webhook.secret).undefined;
                    expect(r.body.webhook.id)    .eq(webhook.id);
                });
            }));

        it('lists and filters the webhooks of a domain', () => {
            cy.webhookCreateViaApi(DOMAIN_ID, {url: 'https://example.com/one', name: 'First hook'});
            cy.webhookCreateViaApi(DOMAIN_ID, {url: 'https://example.com/two', name: 'Second hook'});

            // Both are listed
            api('GET', `/domain-webhooks?domain=${DOMAIN_ID}`).then(r => {
                expect(r.status).eq(200);
                expect(r.body.webhooks.map((w: any) => w.name)).deep.eq(['First hook', 'Second hook']);
            });

            // The filter matches both the URL and the name
            api('GET', `/domain-webhooks?domain=${DOMAIN_ID}&filter=second`)
                .then(r => expect(r.body.webhooks.map((w: any) => w.name)).deep.eq(['Second hook']));
            api('GET', `/domain-webhooks?domain=${DOMAIN_ID}&filter=/one`)
                .then(r => expect(r.body.webhooks.map((w: any) => w.name)).deep.eq(['First hook']));

            // The webhooks of another domain aren't among them. Ace only owns the localhost domain, hence the
            // superuser
            cy.then(() => cy.loginViaApi(USERS.root));
            api('GET', `/domain-webhooks?domain=${OTHER_DOMAIN_ID}`)
                .then(r => expect(r.body.webhooks ?? []).empty);
        });

        it('updates a webhook', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) =>
                api('PUT', `/domain-webhooks/${webhook.id}`, {
                    url:       'https://example.com/updated',
                    name:      'Updated',
                    isEnabled: false,
                    events:    ['comment.created', 'comment.created', 'ping', 'no.such.event'],
                })
                    .then(r => {
                        expect(r.status).eq(204);
                        return api('GET', `/domain-webhooks/${webhook.id}`);
                    })
                    .then(r => {
                        const w = r.body.webhook;
                        expect(w.url)      .eq('https://example.com/updated');
                        expect(w.name)     .eq('Updated');
                        expect(w.isEnabled).false;

                        // Duplicates, non-subscribable and unknown event types are silently dropped
                        expect(w.events).deep.eq(['comment.created']);

                        // The secret survives an update
                        expect(w.hasSecret).true;
                    })));

        it('rotates the signing secret', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook, secret}) =>
                api('POST', `/domain-webhooks/${webhook.id}/secret`).then(r => {
                    expect(r.status)      .eq(200);
                    expect(r.body.secret) .match(/^[0-9a-f]{64}$/);
                    expect(r.body.secret) .not.eq(secret);
                })));

        it('deletes a webhook', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                api('DELETE', `/domain-webhooks/${webhook.id}`).its('status').should('eq', 204);
                api('GET', `/domain-webhooks/${webhook.id}`).should('be.apiError', 404, 'not-found');
            }));

        it('rejects a webhook without a valid target URL', () => {
            // A malformed URL doesn't make it past request validation
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: 'not-a-url', isEnabled: true, events: ['comment.created']})
                .its('status').should('eq', 422);

            // A plain-HTTP URL is refused unless the instance allows insecure targets
            cy.backendUpdateWebhookConfig({allowInsecure: false});
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']})
                .should('be.apiError', 400, 'invalid-url');

            // An HTTPS URL is fine even then
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: 'https://example.com/hook', isEnabled: true, events: ['comment.created']})
                .its('status').should('eq', 200);
        });

        it('rejects a webhook subscribed to nothing', () =>
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: WEBHOOK_SINK_URL, isEnabled: true, events: []})
                .should('be.apiError', 400, 'missing-prop-value'));

        it('enforces the per-domain webhook limit', () => {
            cy.backendUpdateWebhookConfig({maxPerDomain: 2});
            cy.webhookCreateViaApi(DOMAIN_ID, {url: 'https://example.com/1'});
            cy.webhookCreateViaApi(DOMAIN_ID, {url: 'https://example.com/2'});
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: 'https://example.com/3', isEnabled: true, events: ['comment.created']})
                .should('be.apiError', 400, 'invalid-prop-value');

            // The limit is per domain, so another domain is unaffected (as a superuser: Ace owns no other domain)
            cy.then(() => cy.loginViaApi(USERS.root));
            cy.webhookCreateViaApi(OTHER_DOMAIN_ID, {url: 'https://example.com/3'});
        });

        it('clears the auto-disable state when the webhook is switched back on', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                // Have the webhook disabled by a streak of failures
                cy.backendUpdateWebhookConfig({maxFailStreak: 1});
                api('PUT', `/domain-webhooks/${webhook.id}`, {url: `${WEBHOOK_SINK_URL}?status=404`, isEnabled: true, events: ['comment.created']})
                    .its('status').should('eq', 204);
                commentAdd(TEST_PATHS.comments, 'Doomed delivery');
                cy.webhookAwaitDelivery(webhook.id);

                cy.then(() => api('GET', `/domain-webhooks/${webhook.id}`)).then(r => {
                    expect(r.body.webhook.isEnabled)      .false;
                    expect(r.body.webhook.countFailStreak).eq(1);
                    expect(r.body.webhook.disabledReason) .not.empty;
                    expect(r.body.webhook.disabledTime)   .not.eq(NO_TIME);
                });

                // Switching it back on resets the health counters
                api('PUT', `/domain-webhooks/${webhook.id}`, {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']})
                    .its('status').should('eq', 204);
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.isEnabled)      .true;
                    expect(r.body.webhook.countFailStreak).eq(0);
                    expect(r.body.webhook.disabledReason ?? '').empty;
                    expect(r.body.webhook.disabledTime)   .eq(NO_TIME);
                });
            }));
    });

    context('authorisation', () => {

        let webhookId: string;
        let deliveryId: string;

        beforeEach(() =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                webhookId = webhook.id;

                // Produce a delivery to run the delivery endpoints against
                commentAdd(TEST_PATHS.comments, 'Authorisation test');
                cy.webhookAwaitDelivery(webhookId).then(ds => deliveryId = ds[0].id);
            }));

        /** Every webhook endpoint, with the request that reaches it. */
        const endpoints = () => [
            {name: 'DomainWebhookList',           method: 'GET',    path: `/domain-webhooks?domain=${DOMAIN_ID}`},
            {name: 'DomainWebhookNew',            method: 'POST',   path: `/domain-webhooks?domain=${DOMAIN_ID}`, body: {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']}},
            {name: 'DomainWebhookGet',            method: 'GET',    path: `/domain-webhooks/${webhookId}`},
            {name: 'DomainWebhookUpdate',         method: 'PUT',    path: `/domain-webhooks/${webhookId}`, body: {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']}},
            {name: 'DomainWebhookSecretNew',      method: 'POST',   path: `/domain-webhooks/${webhookId}/secret`},
            {name: 'DomainWebhookTest',           method: 'POST',   path: `/domain-webhooks/${webhookId}/test`},
            {name: 'DomainWebhookDeliveryList',   method: 'GET',    path: `/domain-webhook-deliveries?webhookId=${webhookId}`},
            {name: 'DomainWebhookDeliveryGet',    method: 'GET',    path: `/domain-webhook-deliveries/${deliveryId}`},
            {name: 'DomainWebhookRedeliver',      method: 'POST',   path: `/domain-webhook-deliveries/${deliveryId}/redeliver`},
            {name: 'DomainWebhookDelete',         method: 'DELETE', path: `/domain-webhooks/${webhookId}`},
        ];

        it('rejects an anonymous user', () => {
            cy.clearCookies();
            cy.then(() => endpoints().forEach(e =>
                api(e.method, e.path, e.body).then(r => expect(r.status, e.name).eq(401))));
        });

        it('rejects a commenter', () => {
            cy.clearCookies();
            cy.then(() => cy.loginViaApi(USERS.commenterTwo));
            cy.then(() => endpoints().forEach(e =>
                api(e.method, e.path, e.body).then(r => {
                    expect(r.status, e.name)  .eq(403);
                    expect(r.body.id, e.name) .eq('not-domain-owner');
                })));
        });

        it('rejects a moderator: a webhook exports everything on the domain', () => {
            cy.clearCookies();
            cy.then(() => cy.loginViaApi(USERS.king));
            cy.then(() => endpoints().forEach(e =>
                api(e.method, e.path, e.body).then(r => {
                    expect(r.status, e.name)  .eq(403);
                    expect(r.body.id, e.name) .eq('not-domain-owner');
                })));
        });

        it('allows a superuser', () => {
            cy.clearCookies();
            cy.then(() => cy.loginViaApi(USERS.root));
            cy.then(() => endpoints().forEach(e =>
                api(e.method, e.path, e.body).then(r => expect(r.status, e.name).oneOf([200, 204]))));
        });
    });

    context('instance kill switch', () => {

        beforeEach(() => cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false}));

        it('refuses to register, update or test a webhook', () => {
            api('POST', `/domain-webhooks?domain=${DOMAIN_ID}`, {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']})
                .should('be.apiError', 403, 'feature-disabled');

            // Existing webhooks stay inspectable and removable while the feature is off
            cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: true});
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
                api('GET', `/domain-webhooks/${webhook.id}`).its('status').should('eq', 200);
                api('PUT', `/domain-webhooks/${webhook.id}`, {url: WEBHOOK_SINK_URL, isEnabled: true, events: ['comment.created']})
                    .should('be.apiError', 403, 'feature-disabled');
                api('POST', `/domain-webhooks/${webhook.id}/test`).should('be.apiError', 403, 'feature-disabled');
                api('POST', `/domain-webhooks/${webhook.id}/secret`).should('be.apiError', 403, 'feature-disabled');
                api('DELETE', `/domain-webhooks/${webhook.id}`).its('status').should('eq', 204);
            });
        });

        it('queues no event', () => {
            cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: true});
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
                commentAdd(TEST_PATHS.comments, 'Nobody is listening');
                cy.wait(NO_DELIVERY_WAIT);
                cy.backendGetWebhookDeliveries().should('be.empty');
                cy.webhookDeliveriesViaApi(webhook.id).should('be.empty');
            });
        });
    });

    context('test delivery', () => {

        it('delivers a signed ping and reports the outcome', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook, secret}) => {
                api('POST', `/domain-webhooks/${webhook.id}/test`).then(r => {
                    expect(r.status)                    .eq(200);
                    expect(r.body.result.succeeded)     .true;
                    expect(r.body.result.responseCode)  .eq(200);
                    expect(r.body.result.error ?? '')   .empty;
                    expect(r.body.result.elapsedMs)     .gte(0);
                    expect(r.body.result.responseBody)  .eq('{"received":true}');
                });

                // The sink has received exactly one delivery
                cy.webhookAwaitSink(1).then(ds => {
                    expect(ds).length(1);
                    const d = ds[0];

                    // Headers
                    expect(d.headers['Content-Type'])           .eq('application/json; charset=utf-8');
                    expect(d.headers['User-Agent'])             .match(/^Comentario\//);
                    expect(d.headers['X-Comentario-Event'])     .eq('ping');
                    expect(d.headers['X-Comentario-Attempt'])   .eq('1');
                    expect(d.headers['X-Comentario-Event-Id'])  .match(/^[0-9a-f-]{36}$/);
                    expect(d.headers['X-Comentario-Delivery'])  .match(/^[0-9a-f-]{36}$/);
                    expect(d.headers['X-Comentario-Timestamp']) .match(/^\d+$/);
                    expect(d.headers['X-Comentario-Signature']) .match(/^sha256=[0-9a-f]{64}$/);

                    // Payload envelope
                    const p = payloadOf(d);
                    expect(p.specVersion) .eq('1.0');
                    expect(p.eventType)   .eq('ping');
                    expect(p.eventId)     .eq(d.headers['X-Comentario-Event-Id']);
                    expect(p.webhookId)   .eq(webhook.id);
                    expect(p.eventTime)   .not.empty;
                    expect(p.domain.id)   .eq(DOMAIN_ID);
                    expect(p.domain.host) .eq(DOMAINS.localhost.host);
                    expect(p.domain.name) .eq(DOMAINS.localhost.name);

                    // The signature is an HMAC-SHA256 over "<timestamp>.<body>", which binds the payload to the moment
                    // it was signed
                    hmacSha256Hex(secret, `${d.headers['X-Comentario-Timestamp']}.${d.body}`)
                        .should('eq', d.headers['X-Comentario-Signature'].substring('sha256='.length));

                    // The backend's own verification agrees
                    expect(d.signatureValid).true;
                });

                // A test delivery is neither logged nor counted against the webhook's health
                cy.webhookDeliveriesViaApi(webhook.id).should('be.empty');
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.countFailStreak).eq(0);
                    expect(r.body.webhook.lastFailureTime).eq(NO_TIME);
                });
            }));

        it('reports a rejection by the endpoint', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: `${WEBHOOK_SINK_URL}?status=503`}).then(({webhook}) =>
                api('POST', `/domain-webhooks/${webhook.id}/test`).then(r => {
                    expect(r.body.result.succeeded)    .false;
                    expect(r.body.result.responseCode) .eq(503);
                    expect(r.body.result.error)        .contains('503');
                })));

        it('reports an unreachable endpoint', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: 'http://localhost:1/nothing-here'}).then(({webhook}) =>
                api('POST', `/domain-webhooks/${webhook.id}/test`).then(r => {
                    expect(r.body.result.succeeded)    .false;
                    expect(r.body.result.responseCode) .eq(0);
                    expect(r.body.result.error)        .not.empty;
                })));

        it('reports a target blocked by the SSRF guard', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: SINK_URL_UNPOOLED}).then(({webhook}) => {
                // The sink lives on the loopback interface, which is out of bounds unless the instance allows it
                cy.backendUpdateWebhookConfig({allowPrivateTargets: false});
                api('POST', `/domain-webhooks/${webhook.id}/test`).then(r => {
                    expect(r.body.result.succeeded)    .false;
                    expect(r.body.result.responseCode) .eq(0);
                    expect(r.body.result.error)        .contains('blocked');
                    expect(r.body.result.error)        .contains('loopback');
                });
                cy.backendGetWebhookDeliveries().should('be.empty');
            }));
    });

    context('comment.created', () => {

        it('delivers a new comment, carrying no personal data', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) =>
                commentAdd(TEST_PATHS.comments, 'Webhooks are **great**').then(comment =>
                    cy.webhookAwaitSink(1).then(ds => {
                        expect(ds).length(1);
                        const d = ds[0];
                        expect(d.headers['X-Comentario-Event']).eq('comment.created');
                        expect(d.signatureValid).true;

                        const p = payloadOf(d);
                        expect(p.eventType)   .eq('comment.created');
                        expect(p.webhookId)   .eq(webhook.id);
                        expect(p.domain.id)   .eq(DOMAIN_ID);

                        // The comment
                        expect(p.data.comment.id)         .eq(comment.id);
                        expect(p.data.comment.markdown)   .eq('Webhooks are **great**');
                        expect(p.data.comment.html)       .eq('<p>Webhooks are <strong>great</strong></p>\n');
                        expect(p.data.comment.isApproved) .eq(comment.isApproved);
                        expect(p.data.comment.isPending)  .eq(comment.isPending);
                        expect(p.data.comment.isDeleted)  .false;
                        expect(p.data.comment.url)        .contains(TEST_PATHS.comments);

                        // The page
                        expect(p.data.page.id)   .eq(comment.pageId);
                        expect(p.data.page.path) .eq(TEST_PATHS.comments);

                        // The commenter. An all-zero ID means the comment was posted anonymously; the name an
                        // unregistered commenter gave for themselves travels on the comment instead
                        expect(p.data.commenter.id)       .eq(USERS.anonymous.id);
                        expect(p.data.commenter.name)     .eq(USERS.anonymous.name);
                        expect(p.data.comment.authorName) .eq('Anonymous Ann');

                        // No personal data whatsoever: not the author's IP, not their country, not their email
                        expect(p.data.comment.authorIP)      .undefined;
                        expect(p.data.comment.authorCountry) .undefined;
                        expect(p.data.commenter.email)       .undefined;
                    }))));

        it('delivers a comment pending moderation, which is half the point of the feature', () =>
            // The domain holds anonymous comments back for moderation
            cy.webhookCreateViaApi(DOMAIN_ID).then(() =>
                commentAdd(TEST_PATHS.comments, 'Held back').then(comment => {
                    expect(comment.isPending).true;
                    return cy.webhookAwaitSink(1).then(ds => {
                        const c = payloadOf(ds[0]).data.comment;
                        expect(c.isPending)     .true;
                        expect(c.isApproved)    .false;
                        expect(c.pendingReason) .eq(comment.pendingReason);
                        expect(c.pendingReason) .not.empty;
                    });
                })));

        it('delivers an approved comment as approved', () => {
            // Let anonymous comments through without moderation
            cy.backendPatchDomain(DOMAIN_ID, {modAnonymous: false});
            cy.webhookCreateViaApi(DOMAIN_ID).then(() =>
                commentAdd(TEST_PATHS.comments, 'Straight through').then(comment => {
                    expect(comment.isApproved).true;
                    return cy.webhookAwaitSink(1).then(ds => {
                        const c = payloadOf(ds[0]).data.comment;
                        expect(c.isApproved) .true;
                        expect(c.isPending)  .false;
                    });
                }));
        });

        it('names the commenter when they are registered', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(() =>
                cy.request('POST', '/api/embed/auth/login', {email: USERS.commenterTwo.email, password: USERS.commenterTwo.password, domainId: DOMAIN_ID})
                    .then(r => commentAdd(TEST_PATHS.comments, 'Signed in', r.body.sessionToken))
                    .then(() => cy.webhookAwaitSink(1))
                    .then(ds => {
                        const commenter = payloadOf(ds[0]).data.commenter;
                        expect(commenter.id)          .eq(USERS.commenterTwo.id);
                        expect(commenter.name)        .eq(USERS.commenterTwo.name);
                        expect(commenter.isCommenter) .true;
                        expect(commenter.isModerator) .false;

                        // Still no email address
                        expect(commenter.email).undefined;
                    })));

        it('fans an event out to every subscribed webhook, sharing the event ID', () => {
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'A'});
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'B'});
            commentAdd(TEST_PATHS.comments, 'Two listeners');
            cy.webhookAwaitSink(2).then(ds => {
                expect(ds).length(2);

                // One event, two deliveries: the event ID is shared, so that a consumer receiving it more than once can
                // deduplicate on it, while the delivery IDs differ
                expect(ds[0].headers['X-Comentario-Event-Id']).eq(ds[1].headers['X-Comentario-Event-Id']);
                expect(ds[0].headers['X-Comentario-Delivery']).not.eq(ds[1].headers['X-Comentario-Delivery']);

                // Each payload names its own webhook
                expect(payloadOf(ds[0]).webhookId).not.eq(payloadOf(ds[1]).webhookId);
            });
        });

        it('skips a disabled webhook, one subscribed to nothing relevant, and one on another domain', () => {
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'Disabled', isEnabled: false});
            cy.then(() => cy.loginViaApi(USERS.root));
            cy.webhookCreateViaApi(OTHER_DOMAIN_ID, {name: 'Elsewhere'});
            commentAdd(TEST_PATHS.comments, 'Into the void');
            cy.wait(NO_DELIVERY_WAIT);
            cy.backendGetWebhookDeliveries().should('be.empty');
        });

        it('records a successful delivery in the log', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                commentAdd(TEST_PATHS.comments, 'Log me');
                cy.webhookAwaitDelivery(webhook.id).then(ds => {
                    expect(ds).length(1);
                    const d = ds[0];
                    expect(d.status)          .eq('success');
                    expect(d.eventType)       .eq('comment.created');
                    expect(d.attempts)        .eq(1);
                    expect(d.responseCode)    .eq(200);
                    expect(d.responseMs)      .gte(0);
                    expect(d.errorText ?? '') .empty;
                    expect(d.responseBody)    .eq('{"received":true}');
                    expect(d.nextAttemptTime) .eq(NO_TIME);
                    expect(d.lastAttemptTime) .not.eq(NO_TIME);

                    // The full payload is available from the single-delivery endpoint
                    api('GET', `/domain-webhook-deliveries/${d.id}`).then(r => {
                        expect(r.status).eq(200);
                        expect(JSON.parse(r.body.delivery.payload).eventType).eq('comment.created');
                    });
                });

                // A success resets the failure streak and stamps the last success time
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.countFailStreak).eq(0);
                    expect(r.body.webhook.lastSuccessTime).not.eq(NO_TIME);
                });
            }));
    });

    context('failure handling', () => {

        it('retries a server error without touching the health counters yet', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: `${WEBHOOK_SINK_URL}?status=500`}).then(({webhook}) => {
                commentAdd(TEST_PATHS.comments, 'Server is having a bad day');
                cy.webhookAwaitSink(1);

                // The delivery goes back to pending, with the next attempt scheduled
                cy.webhookDeliveriesViaApi(webhook.id).should(ds => {
                    expect(ds).length(1);
                    expect(ds[0].status)          .eq('pending');
                    expect(ds[0].attempts)        .eq(1);
                    expect(ds[0].responseCode)    .eq(500);
                    expect(ds[0].nextAttemptTime) .not.eq(NO_TIME);
                });

                // A delivery that's going to be retried says nothing about the webhook's health yet
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.countFailStreak).eq(0);
                    expect(r.body.webhook.isEnabled)      .true;
                });
            }));

        it('gives up on a client error, which retrying would not fix', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: `${WEBHOOK_SINK_URL}?status=404`}).then(({webhook}) => {
                commentAdd(TEST_PATHS.comments, 'Endpoint is gone');
                cy.webhookAwaitDelivery(webhook.id).then(ds => {
                    expect(ds[0].status)       .eq('failed');
                    expect(ds[0].attempts)     .eq(1);
                    expect(ds[0].responseCode) .eq(404);
                    expect(ds[0].errorText)    .contains('404');
                });
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.countFailStreak).eq(1);
                    expect(r.body.webhook.lastFailureTime).not.eq(NO_TIME);
                    expect(r.body.webhook.failStreakTime) .not.eq(NO_TIME);
                });
            }));

        it('does not follow a redirect', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: `${WEBHOOK_SINK_URL}?status=302`}).then(({webhook}) => {
                commentAdd(TEST_PATHS.comments, 'Off you go');
                cy.webhookAwaitDelivery(webhook.id).then(ds => {
                    expect(ds[0].status)       .eq('failed');
                    expect(ds[0].responseCode) .eq(302);
                    expect(ds[0].errorText)    .contains('redirect');
                });
            }));

        it('drops a delivery whose target has become out of bounds', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {url: SINK_URL_UNPOOLED}).then(({webhook}) => {
                cy.backendUpdateWebhookConfig({allowPrivateTargets: false});
                commentAdd(TEST_PATHS.comments, 'Blocked at dial time');
                cy.webhookAwaitDelivery(webhook.id).then(ds => {
                    expect(ds[0].status)     .eq('dropped');
                    expect(ds[0].errorText)  .contains('blocked');
                });

                // Nothing reached the sink
                cy.backendGetWebhookDeliveries().should('be.empty');
            }));

        it('drops the deliveries exceeding the per-domain rate limit', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                cy.backendUpdateWebhookConfig({maxPerMinute: 1});
                commentAdd(TEST_PATHS.comments, 'One');
                commentAdd(TEST_PATHS.comments, 'Two');
                cy.webhookAwaitDelivery(webhook.id, 2).then(ds => {
                    expect(ds.filter(d => d.status === 'success')).length(1);

                    const dropped = ds.filter(d => d.status === 'dropped');
                    expect(dropped)            .length(1);
                    expect(dropped[0].errorText).contains('rate limit');
                });

                // A dropped delivery is our own doing rather than the endpoint's fault, so the health counters stay put
                api('GET', `/domain-webhooks/${webhook.id}`).then(r => {
                    expect(r.body.webhook.countFailStreak).eq(0);
                    expect(r.body.webhook.isEnabled)      .true;
                });
            }));

        it('disables a webhook that keeps failing, notifying the domain owners', () =>
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'Dead endpoint', url: `${WEBHOOK_SINK_URL}?status=404`}).then(({webhook}) => {
                cy.backendUpdateWebhookConfig({maxFailStreak: 2});
                commentAdd(TEST_PATHS.comments, 'Strike one');
                cy.webhookAwaitDelivery(webhook.id, 1);
                commentAdd(TEST_PATHS.comments, 'Strike two');
                cy.webhookAwaitDelivery(webhook.id, 2);

                // The webhook is switched off, with the reason recorded
                cy.then(() => api('GET', `/domain-webhooks/${webhook.id}`)).then(r => {
                    expect(r.body.webhook.isEnabled)      .false;
                    expect(r.body.webhook.countFailStreak).eq(2);
                    expect(r.body.webhook.disabledReason) .eq('2 consecutive delivery failures');
                    expect(r.body.webhook.disabledTime)   .not.eq(NO_TIME);
                });

                // Its owner has been told about it
                cy.backendGetSentEmails().then(mails => {
                    const m = mails.filter(mail =>
                        mail.headers['To'] === USERS.ace.email && mail.headers['Subject'] === 'Comentario: A webhook has been disabled');
                    expect(m, 'Webhook disabled notification').length(1);
                    expect(m[0].body).contains('Dead endpoint');
                    expect(m[0].body).contains('2 consecutive delivery failures');
                });

                // Once it's off, no further event is queued for it at all
                cy.backendGetWebhookDeliveries().then(before => {
                    commentAdd(TEST_PATHS.comments, 'Nobody home');
                    cy.wait(NO_DELIVERY_WAIT);
                    cy.webhookDeliveriesViaApi(webhook.id).should('have.length', 2);
                    cy.backendGetWebhookDeliveries().should('have.length', before.length);
                });
            }));
    });

    context('delivery log', () => {

        it('filters the deliveries by status and keeps them per webhook', () => {
            cy.webhookCreateViaApi(DOMAIN_ID, {name: 'Good'}).then(({webhook: good}) =>
                cy.webhookCreateViaApi(DOMAIN_ID, {name: 'Bad', url: `${WEBHOOK_SINK_URL}?status=404`}).then(({webhook: bad}) => {
                    commentAdd(TEST_PATHS.comments, 'One for each');
                    cy.webhookAwaitDelivery(good.id);
                    cy.webhookAwaitDelivery(bad.id);

                    // Each webhook only sees its own deliveries
                    cy.webhookDeliveriesViaApi(good.id).should(ds => {
                        expect(ds).length(1);
                        expect(ds[0].status).eq('success');
                    });
                    cy.webhookDeliveriesViaApi(bad.id).should(ds => {
                        expect(ds).length(1);
                        expect(ds[0].status).eq('failed');
                    });

                    // The status filter narrows the list down
                    cy.webhookDeliveriesViaApi(good.id, 'success').should('have.length', 1);
                    cy.webhookDeliveriesViaApi(good.id, 'failed') .should('have.length', 0);
                    cy.webhookDeliveriesViaApi(bad.id, 'failed')  .should('have.length', 1);
                }));
        });

        it('rejects an unknown or malformed webhook and delivery ID', () => {
            api('GET', `/domain-webhook-deliveries?webhookId=${UNKNOWN_ID}`).should('be.apiError', 404, 'not-found');
            api('GET', `/domain-webhook-deliveries/${UNKNOWN_ID}`)          .should('be.apiError', 404, 'not-found');
            api('GET', '/domain-webhook-deliveries?webhookId=whatever')     .its('status').should('eq', 422);
        });

        it('queues a stored payload for delivery again', () =>
            cy.webhookCreateViaApi(DOMAIN_ID).then(({webhook}) => {
                commentAdd(TEST_PATHS.comments, 'Once more, with feeling');
                cy.webhookAwaitSink(1);
                cy.webhookAwaitDelivery(webhook.id).then(ds => {
                    const original = ds[0];

                    // Redeliver the stored payload
                    api('POST', `/domain-webhook-deliveries/${original.id}/redeliver`).then(r => {
                        expect(r.status).eq(200);
                        const nd = r.body.delivery;

                        // It's a new delivery carrying the same event, so the log keeps saying what happened the first
                        // time round
                        expect(nd.id)        .not.eq(original.id);
                        expect(nd.eventId)   .eq(original.eventId);
                        expect(nd.eventType) .eq(original.eventType);
                        expect(nd.payload)   .eq(original.payload);
                        expect(nd.attempts)  .eq(0);
                        expect(nd.status)    .eq('pending');
                    });

                    // The endpoint receives the event a second time, under the same event ID
                    cy.webhookAwaitSink(2).then(rs => {
                        expect(rs).length(2);
                        expect(rs[1].headers['X-Comentario-Event-Id']).eq(rs[0].headers['X-Comentario-Event-Id']);
                        expect(rs[1].headers['X-Comentario-Delivery']).not.eq(rs[0].headers['X-Comentario-Delivery']);
                        expect(rs[1].body).eq(rs[0].body);
                        expect(rs[1].signatureValid).true;
                    });

                    // Both deliveries are in the log
                    cy.webhookAwaitDelivery(webhook.id, 2).should('have.length', 2);
                });
            }));
    });
});
