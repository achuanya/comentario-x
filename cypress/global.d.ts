declare namespace Cypress {

    interface Credentials {
        /** Email address to authenticate with. */
        email: string;
        /** Password to authenticate with. */
        password: string;
    }

    type CredentialsWithName = Credentials & {
        /** Name of the user. */
        name: string;
    }

    interface User extends CredentialsWithName {
        /** Whether it's the special "anonymous" user. */
        isAnonymous: boolean;
        /** Unique user ID. */
        id: string;
        /** Whether the user is banned. */
        isBanned?: boolean;
        /** Whether the user is authenticated with a federated identity provider. */
        isFederated?: boolean;
    }

    interface Domain {
        /** Unique domain ID. */
        id: string;
        /** Domain host, optionally including the port. */
        host: string;
        /** Display name of the domain. */
        name?: string;
    }

    /** An email actually sent. */
    interface SentMail {
        /** Mail headers, keyed by header name. */
        headers: Record<string, string>;
        /** Names of the files embedded in the mail. */
        embedFiles: string[];
        /** Mail body. */
        body: string;
        /** Whether the mail was sent successfully. */
        succeeded: boolean;
    }

    /** Email expectation used for checking against a SentMail. */
    interface ExpectedMail {
        /** Recipient. */
        to: string;
        /** Sender. */
        from?: string;
        /** Subject. */
        subject?: string;
        /** Substrings or patterns to find in the mail's body. */
        inBody?: (string | RegExp)[];
    }

    /** A webhook delivery received by the backend's webhook sink. */
    interface ReceivedWebhook {
        /** Request headers, with the header names in their canonical form. */
        headers: Record<string, string>;
        /** Raw request body, as received. */
        body: string;
        /** Whether the delivery's signature checks out against the secret of the webhook the payload names. */
        signatureValid: boolean;
    }

    /** CAPTCHA settings that can be overridden on-the-fly. */
    interface CaptchaConfig {
        /** Difficulty of the proof-of-work challenges issued from now on. */
        maxNumber?: number;
        /** Token accepted as a solution of any proof-of-work challenge; empty to accept none. */
        passToken?: string;
        /**
         * URL Turnstile, hCaptcha, and reCAPTCHA solutions are verified at; empty for the providers' own. Defaults to
         * the backend's stand-in, which judges a solution by its content: "pass", optionally followed by
         * ";action=...", ";hostname=..." (default "localhost"), ";score=..." (default 0.9), succeeds.
         */
        verifyUrl?: string;
    }

    /** Static webhook settings that can be overridden on-the-fly. */
    interface WebhookConfig {
        /** Max. number of deliveries per domain per minute. */
        maxPerMinute?: number;
        /** Number of consecutive failures that disables a webhook. 0 switches the rule off. */
        maxFailStreak?: number;
        /** Number of days of unbroken failure that disables a webhook. 0 switches the rule off. */
        maxFailDays?: number;
        /** Max. number of webhooks that can be registered on a domain. */
        maxPerDomain?: number;
        /** Whether insecure (plain HTTP) target URLs are allowed. */
        allowInsecure?: boolean;
        /** Whether target URLs resolving to private/loopback addresses are allowed. */
        allowPrivateTargets?: boolean;
    }

    /** A webhook registered on a domain, as served by the webhook endpoints. */
    interface Webhook {
        /** Unique webhook ID. */
        id: string;
        /** ID of the domain the webhook is registered on. */
        domainId: string;
        /** Target URL the event payload is POSTed to. */
        url: string;
        /** Optional user-provided label of the webhook. */
        name?: string;
        /** Whether deliveries are attempted. */
        isEnabled: boolean;
        /** Types of the events the webhook is subscribed to. */
        events: string[];
        /** Whether a signing secret is configured. The secret itself is never returned by the API. */
        hasSecret: boolean;
        /** Time the webhook was created. */
        createdTime: string;
        /** ID of the user who created the webhook. */
        userCreated: string;
        /** Time the webhook was automatically disabled, if it was. */
        disabledTime?: string;
        /** Why the webhook was automatically disabled. */
        disabledReason?: string;
        /** Number of consecutive failed deliveries. */
        countFailStreak?: number;
        /** Time the current streak of failed deliveries started. */
        failStreakTime?: string;
        /** Time of the last successful delivery. */
        lastSuccessTime?: string;
        /** Time of the last failed delivery. */
        lastFailureTime?: string;
    }

    /** A newly registered webhook, as returned by the creation endpoint. */
    interface CreatedWebhook {
        /** The registered webhook. */
        webhook: Webhook;
        /** Hex-encoded signing secret. The API discloses it exactly once, here. */
        secret: string;
    }

    /** A webhook delivery as served by the delivery log endpoints. */
    interface WebhookDelivery {
        /** Unique delivery ID. */
        id: string;
        /** ID of the webhook the event is delivered to. */
        webhookId: string;
        /** ID of the event. The same for all webhooks receiving this event, and across all delivery attempts. */
        eventId: string;
        /** Type of the delivered event. */
        eventType: string;
        /** Status of the delivery. */
        status: string;
        /** Number of delivery attempts made so far. */
        attempts: number;
        /** Time the delivery was created. */
        createdTime: string;
        /** Time the next attempt is due. Absent once the delivery is terminal. */
        nextAttemptTime?: string;
        /** Time the last attempt was made. */
        lastAttemptTime?: string;
        /** HTTP status code of the last attempt, 0 if no response was received. */
        responseCode: number;
        /** Round-trip duration of the last attempt, in milliseconds. 0 if no request was made. */
        responseMs: number;
        /** Error description of the last attempt. */
        errorText: string;
        /** Response body of the last attempt, truncated to 1 KB. */
        responseBody: string;
        /** Rendered JSON body, signed and sent as-is. */
        payload: string;
    }

    /** A comment button residing on the card's bottom toolbar. The elements are actually button titles. */
    type CommentButton = 'Upvote' | 'Downvote' | 'Reply' | 'Approve' | 'Reject' | 'Sticky' | 'Sticky comment' | 'Unsticky' | 'Edit' | 'Delete';

    /** Rendered comment. */
    interface Comment {
        /** Unique comment ID. */
        id?: string;
        /** Rendered comment text as HTML. */
        html?: string;
        /** Displayed name of the comment author. */
        author?: string;
        /** Text of the subtitle line under the author name. */
        subtitle?: string;
        /** Comment score, null if no score is displayed. */
        score?: number | null;
        /** Whether the current user has upvoted the comment. */
        upvoted?: boolean;
        /** Whether the current user has downvoted the comment. */
        downvoted?: boolean;
        /** Whether the comment is sticky. */
        sticky?: boolean;
        /** Whether the comment is pending moderation. */
        pending?: boolean;
        /** Whether the comment is deleted. */
        deleted?: boolean;
        /** Titles of the buttons visible in the comment toolbar. */
        buttons?: CommentButton[];
        /** Child comments, if any. */
        children?: Comment[];
    }

    /** A labeled metric with a numeric value and an optional sublabel. */
    interface Metric {
        /** Metric label. */
        label: string;
        /** Optional additional label. */
        sublabel?: string;
        /** Metric value. */
        value: number;
    }

    interface LoginOptions {
        /** Whether to go to the login page before trying to login. Defaults to true. */
        goTo?: boolean;
        /** Whether login must succeed. Defaults to true. */
        succeeds?: boolean;
        /** Path the user is redirected to after login. Only when succeeds is true. Defaults to the Dashboard path. */
        redirectPath?: string | RegExp | IsAtObjectWithUnderscore;
        /** ID of the error notice shown after login fails. Mandatory when `succeeds` is `false`, ignored otherwise. */
        errNotice?: string;
    }

    /** Login options for test site (embedded Comentario comments). */
    interface TestSiteLoginOptions {
        /**
         * Whether to click the "Sign in" button in the profile bar. If false, the Login dialog must already be open.
         * Defaults to true; ignored when logging in via API.
         */
        clickSignIn?: boolean;
        /** Whether to verify the result (only works if the embedded Comentario is visible upon login). Defaults to true. */
        verify?: boolean;
        /** Whether login must succeed. Ignored when verify is false, otherwise defaults to true. */
        succeeds?: boolean;
        /** Error notification shown after login fails. Ignored unless succeeds is false, otherwise mandatory. */
        errMessage?: string;
        /** Custom headers to use (only when logging via API). */
        headers?: Record<string, string>;
    }

    /** Settings for verifying test site (embedded Comentario) comment page layout. */
    export interface TestSiteLayoutSettings {
        /** Whether the user is not logged in. Defaults to false. */
        anonymous?: boolean;
        /** Whether login button is available (only when anonymous is true). Defaults to true. */
        login?: boolean;
        /** Whether the comments are read-only (also applies when no auth method is available). */
        readonly?: boolean;
        /** Whether root font is applied. Defaults to true. */
        hasRootFont?: boolean;
        /** Whether RSS button is visible in the thread toolbar. Defaults to true. */
        hasRss?: boolean;
        /** Whether sort buttons are visible in the thread toolbar. Defaults to true. */
        hasSortButtons?: boolean;
        /** Moderation notice, if any. */
        notice?: string;
        /** Number of comments expected. */
        numComments?: number;
    }

    /** Commenter settings for a particular domain and page. */
    export interface CommenterSettings {
        /** ID of the domain page to apply user notification settings on. */
        pageId: string;
        /** Whether the user is to be notified about replies to their comments (domain-wide). */
        notifyReplies: boolean;
        /** Whether the user is to receive moderator notifications (domain-wide). */
        notifyModerator: boolean;
        /** Whether the user is to be notified about status changes (approved/rejected) of their comments (domain-wide). */
        notifyCommentStatus: boolean;
        /** Whether the user is to be notified about new comments for this particular page. */
        notifyNewCommentsOnPage: boolean;
        /** Custom display name for the user. */
        customName?: string;
    }

    /** A path node in PATHS, whose own path is stored in the `_` property because the node also has child paths. */
    interface IsAtObjectWithUnderscore {
        /** The path of the node itself. */
        _: string | RegExp;
    }

    /** A key realPress() can press. */
    type RealKey = 'Escape';

    interface MediaFeature {
        /** Media feature name, such as 'prefers-contrast'. */
        name: string;
        /** Emulated value of the feature, such as 'more'. */
        value: string;
    }

    interface IsAtOptions {
        /** If true, the query string is ignored. */
        ignoreQuery?: boolean;
        /** Whether the path refers to the test site, rather than the front-end. */
        testSite?: boolean;
    }

    interface Chainable {

        /**
         * Assert the current URL corresponds to the given relative path.
         * @param expected Literal path or a regex to match the current path against
         * @param options Additional options
         */
        isAt(expected: string | RegExp | IsAtObjectWithUnderscore, options?: IsAtOptions): Chainable<string>;

        /**
         * Assert the document title is the given page title followed by the product name, prefixed with the instance
         * label the backend is started with, such as "[e2e] Log in - Comentario".
         * @param expected Page title. If omitted, the title must be just the product name.
         */
        hasTitle(expected?: string): Chainable<string>;

        /**
         * Assert the user is authenticated (or not).
         * @param loggedIn If true (the default), the user must be logged in, otherwise they must be logged out.
         */
        isLoggedIn(loggedIn?: boolean): Chainable<void>;

        /**
         * Set an input's value directly.
         */
        setValue(s: string): Chainable<JQueryWithSelector>;

        /**
         * Tests every element passed as subject whether they have the specified class, and returns the result as a
         * boolean[].
         */
        hasClass(className: string): Chainable<boolean[]>;

        /**
         * Collect attribute values of all subject elements, and return them as a string array.
         */
        attrValues(attrName: string): Chainable<(string | null)[]>;

        /**
         * Collect visible texts of all child elements or all elements matching the selector and return them as a string
         * array. Must either be used as a child command, or be given a selector (or both).
         */
        texts(selector?: string): Chainable<string[]>;

        /**
         * Collect a select's <option>s values and texts return as an array of two-element
         * arrays: `[[value1, text1], [value2, text2], ...]`. Must be chained off a `<select>` element.
         */
        optionValuesTexts(): Chainable<string[][]>;

        /**
         * Collect visible texts of <dt> and <dd> elements of a definition list and return as an array of two-element
         * arrays: `[[dt, dd], [dt, dd], ...]`. Must be chained off a `<dl>` element.
         */
        dlTexts(): Chainable<string[][]>;

        /**
         * Return the `<dd>` element immediately following the `<dt>` containing the given text. Must be chained off a
         * `<dl>` element.
         */
        ddItem(dtText: string): Chainable<JQueryWithSelector>

        /**
         * Collect metric cards and return them in an array. Must be chained off an element that contains cards.
         */
        metricCards(): Chainable<Metric[]>;

        /**
         * Collect labels and number from a pie chart legend and return them in an array. Must be chained off a pie
         * chart element having a legend.
         */
        pieChartLegend(): Chainable<Metric[]>;

        /**
         * Verify the passed element has no invalid feedback.
         */
        isValid(): Chainable<JQueryWithSelector>;

        /**
         * Verify the passed element has the .is-invalid class, invalid feedback, and, optionally, its text(s).
         */
        isInvalid(...messages: (string | false | null | undefined)[]): Chainable<JQueryWithSelector>;

        /**
         * Select the specified item in the typeahead window associated with the subject element.
         * @param text text to use when searching for the option button
         * @param setAsValue whether to set the passed text as the input's value before searching
         * @param expectNumItems expected number of items in the typeahead, used to wait for any filtering to complete,
         *     defaults to 1
         * @returns The typeahead element
         */
        typeaheadSelect(text: string, setAsValue?: boolean, expectNumItems?: number): Chainable<JQueryWithSelector>;

        /**
         * Login as provided user via the UI.
         * @param creds Credentials to login with
         * @param options Additional login options.
         */
        login(creds: Credentials, options?: LoginOptions): Chainable<void>;

        /**
         * Log the currently authenticated user out via the UI.
         * NB: the sidebar must be visible.
         */
        logout(): Chainable<void>;

        /**
         * Login as provided user directly, via an API call: depending on the user kind, by calling loginViaApi() or
         * loginFederatedViaApi().
         * @param user User to login as.
         * @param targetUrl URL to go to after the login. If omitted, no navigation occurs.
         * @param visitOptions Optional visit options.
         */
        loginUserViaApi(user: User, targetUrl?: string, visitOptions?: Partial<VisitOptions>): Chainable<void>;

        /**
         * Login as provided local user directly, via an API call.
         * @param creds Credentials to login with.
         * @param targetUrl URL to go to after the login. If omitted, no navigation occurs.
         * @param visitOptions Optional visit options.
         */
        loginViaApi(creds: Credentials, targetUrl?: string, visitOptions?: Partial<VisitOptions>): Chainable<void>;

        /**
         * Login as provided federated user directly, via an API call.
         * @param id ID of the user to login as.
         * @param targetUrl URL to go to after the login. If omitted, no navigation occurs.
         * @param visitOptions Optional visit options.
         */
        loginFederatedViaApi(id: string, targetUrl?: string, visitOptions?: Partial<VisitOptions>): Chainable<void>;

        /**
         * Verify there is no notice in the given placement. Only page notices are looked at by default: they're the
         * outcome of what the user just did, while global ones are about the user or the instance, and may well be up
         * whatever the test does.
         * @param placement Placement to check, defaults to 'page'.
         */
        noNotice(placement?: 'page' | 'global'): Chainable<Element>;

        /**
         * Verify the latest page or global notice has the given ID, and, optionally, details text, then close it with
         * the Close button.
         * @param id ID of the notice's message to check.
         * @param details If provided, the notice must contain this text. Empty string explicitly indicates no details.
         */
        dismissNotice(id: string, details?: string): Chainable<Element>;

        /**
         * Verify the modal notice is shown with the given ID, and, optionally, details text.
         * @param id ID of the notice's message.
         * @param details If provided, the notice must contain this text. Empty string explicitly indicates no details.
         * @return The notice's dialog.
         */
        noticeModal(id: string, details?: string): Chainable<JQueryWithSelector>;

        /**
         * Verify the subject button shows the tick confirming a successful action, and the message with the given ID
         * is announced. Must follow the action right away, since the tick only lasts a second.
         * @param id ID of the announced message.
         * @return The button.
         */
        buttonDone(id: string): Chainable<JQueryWithSelector>;

        /**
         * Click the label associated with the given element (based on the label's "for" attribute).
         */
        clickLabel(position?: PositionType): Chainable<JQueryWithSelector>;

        /**
         * Click a sidebar item with the given label and verify the resulting path.
         * @param itemLabel Label of the sidebar item to click.
         * @param isAt Path to verify.
         */
        sidebarClick(itemLabel: string, isAt: string | RegExp | IsAtObjectWithUnderscore): Chainable<void>;

        /**
         * Select a domain using the Domains page.
         * NB: the sidebar must be visible.
         * @param domain Domain to select.
         */
        selectDomain(domain: Domain): Chainable<void>;

        /**
         * Return the currently open confirmation dialog.
         * @param text Optional text the dialog has to contain.
         */
        confirmationDialog(text?: string | RegExp): Chainable<JQueryWithSelector>;

        /**
         * Click a confirmation dialog button having the given label. Must be chained off a dialog returned with
         * confirmationDialog().
         * @param text Button text.
         */
        dlgButtonClick(text: string): Chainable<JQueryWithSelector>;

        /**
         * Cancel the confirmation dialog. Must be chained off a dialog returned with confirmationDialog().
         */
        dlgCancel(): Chainable<JQueryWithSelector>;

        /**
         * Check the currently active sorting in the sort dropdown.
         * @param sort Expected current sort label.
         * @param order Expected current sort order.
         * @return The sort dropdown button.
         */
        checkListSort(sort: string, order: 'asc' | 'desc'): Chainable<JQueryWithSelector>;

        /**
         * Check the currently active sorting in the sort dropdown, then click the dropdown button and subsequently a
         * sort button with the given label.
         * @param curSort Current sort label.
         * @param curOrder The expected current sort order.
         * @param label Sort button label to click.
         * @param expectOrder The expected sort order after the click.
         */
        changeListSort(curSort: string, curOrder: 'asc' | 'desc', label: string, expectOrder: 'asc' | 'desc'): Chainable<void>;

        /**
         * Run through the given sequence of sort changes, verifying the sort order is retained after reload.
         * @param selector String selector for searching the element (we cannot pass the element itself because this
         *     command executes page reloads).
         * @param sequence Sorting steps to follow.
         */
        checkListSortRetained(selector: string, sequence: {sort: string; order: 'asc' | 'desc'}[]): Chainable<void>;

        /**
         * Verify that when visiting the given path, the application first redirects to the login page and subsequently
         * back to that path.
         * @param path Path to verify.
         * @param user User to login as.
         * @param redirectPath Real redirect path. Defaults to `path`.
         */
        verifyRedirectsAfterLogin(path: string, user: User, redirectPath?: string | RegExp | IsAtObjectWithUnderscore): Chainable<void>;

        /**
         * Verify the application stays on the provided page after a reload.
         * @param path Path to verify.
         * @param user Optional user to login as.
         */
        verifyStayOnReload(path: string, user?: User): Chainable<void>;

        /**
         * Verify text in the list footer. Can be chained off an element containing the footer.
         * @param count Expected number of items reported in the footer.
         * @param more Whether there are more items that can be loaded.
         * @param noDataText Optional (partial) custom text to expect if there's no data.
         * @return The footer element.
         */
        verifyListFooter(count: number, more: boolean, noDataText?: string): Chainable<JQueryWithSelector>;

        /**
         * Run common text input validations against the passed element.
         * NB: the input must be touched.
         * @param minLength Minimum allowed input length.
         * @param maxLength Maximum allowed input length.
         * @param required Whether the input is required.
         * @param errMessageRequired Error message to expect on missing value.
         */
        verifyTextInputValidation(minLength: number, maxLength: number, required: boolean, errMessageRequired?: string): Chainable<JQueryWithSelector>;

        /**
         * Run common numeric input validations against the passed element.
         * NB: the input must be touched.
         * @param min Minimum allowed input value.
         * @param max Maximum allowed input value.
         * @param required Whether the input is required.
         */
        verifyNumericInputValidation(min: number, max: number, required: boolean): Chainable<JQueryWithSelector>;

        /**
         * Run common email input validations against the passed element (new version).
         * NB: the input must be touched.
         */
        verifyEmailInputValidation(): Chainable<JQueryWithSelector>;

        /**
         * Run common URL input validations against the passed element.
         * NB: the input must be touched.
         * @param required Whether the input is required.
         * @param secureOnly Whether only secure URLs are allowed.
         * @param errMessage Error message to expect on an invalid input.
         */
        verifyUrlInputValidation(required: boolean, secureOnly: boolean, errMessage?: string): Chainable<JQueryWithSelector>;

        /**
         * Run common password input validations against the passed element.
         * NB: the input must be touched.
         */
        verifyPasswordInputValidation(options?: {required?: boolean, strong?: boolean}): Chainable<JQueryWithSelector>;

        /**
         * Run common validations against the passed RSS link component.
         * @param domainId ID of the currently selected domain.
         * @param curUserId ID of the currently authenticated user.
         * @param pageId Optional ID of the domain page, if there's any selected.
         */
        verifyRssLink(domainId: string, curUserId: string, pageId?: string): Chainable<JQueryWithSelector>;

        /**
         * Submit a new comment via an API call. If the user is logged in (i.e. the commenter session cookie exists, or
         * a session token is given), the comment is submitted as that user, otherwise as unregistered author.
         * @param domainId ID of the domain to submit comment on.
         * @param path Path on the host.
         * @param parentId Optional parent comment ID. If null/undefined, a root comment will be added.
         * @param markdown Comment text in markdown.
         * @param authorName Optional name of the author in case the user isn't logged in.
         * @param sessionToken Optional commenter session token, for a test that holds no session cookie. Takes
         * precedence over the cookie.
         */
        commentAddViaApi(domainId: string, path: string, parentId: string | null | undefined, markdown: string, authorName?: string, sessionToken?: string): Chainable<Response<any>>;

        /**
         * Delete an existing comment via an API call. The user must be logged in.
         * @param id Comment ID to delete.
         */
        commentDeleteViaApi(id: string): Chainable<Response<void>>;

        /**
         * Moderate the given comment via an API call. The user must be logged in as a moderator.
         * @param id Comment ID to moderate.
         * @param approve Whether to approve (true) or reject (false) the comment.
         */
        commentModerateViaApi(id: string, approve: boolean): Chainable<Response<void>>;

        /**
         * Sticky or unsticky the given comment via an API call. The user must be logged in as a moderator.
         * @param id Comment ID to (un)sticky.
         * @param sticky Whether to make the comment sticky.
         */
        commentStickyViaApi(id: string, sticky: boolean): Chainable<Response<void>>;

        /**
         * Vote for the given comment via an API call. The user must be logged in.
         * @param id Comment ID to vote for.
         * @param direction Vote direction.
         */
        commentVoteViaApi(id: string, direction: -1 | 0 | 1): Chainable<Response<void>>;

        /**
         * Update the setting of the currently logged-in commenter (domain user) for a specific domain directly via API.
         * The user must be authenticated (i.e. session cookie must be present).
         * @param settings Settings to apply.
         */
        commenterUpdateSettingsViaApi(settings: CommenterSettings): Chainable<Response<void>>;

        /**
         * Register a new webhook on the given domain via an API call, returning it along with its generated signing
         * secret. The user must be logged in and allowed to manage the domain.
         * @param domainId ID of the domain to register the webhook on.
         * @param props Webhook properties overriding the defaults, which subscribe an enabled webhook pointing at the
         * backend's webhook sink to the 'comment.created' event.
         */
        webhookCreateViaApi(domainId: string, props?: Partial<Webhook>): Chainable<CreatedWebhook>;

        /**
         * Fetch and return the delivery log of the webhook with the given ID.
         * @param webhookId ID of the webhook.
         * @param status Optional delivery status to filter by.
         */
        webhookDeliveriesViaApi(webhookId: string, status?: string): Chainable<WebhookDelivery[]>;

        /**
         * Poll the delivery log of a webhook with the given ID until at least the given number of deliveries reached a
         * final status.
         * @param webhookId ID of the webhook.
         * @param count Minimum count of the deliveries to expect. Defaults to 1.
         */
        webhookAwaitDelivery(webhookId: string, count?: number): Chainable<WebhookDelivery[]>;

        /**
         * Poll the backend's webhook sink until it has received at least the given number of deliveries, returning all
         * of them in the order of their arrival.
         * @param count Minimum count of the deliveries to expect. Defaults to 1.
         */
        webhookAwaitSink(count?: number): Chainable<ReceivedWebhook[]>;

        /***************************************************************************************************************
          Test site
        ***************************************************************************************************************/

        /**
         * Just like cy.visit(), but uses the test site URL as base.
         * @param path Path to visit.
         * @param options Optional visit options.
         */
        testSiteVisit(path: string, options?: Partial<VisitOptions>): Chainable<AUTWindow>;

        /**
         * Verify the comment page layout. Can be chained off an element containing the desired Comentario instance, if
         * no subject is provided, looks for the first <comentario-comments> tag.
         * @param settings Layout settings to verify the page against.
         */
        testSiteVerifyLayout(settings?: TestSiteLayoutSettings): Chainable<void>;

        /**
         * Run an Axe accessibility check against the first Comentario instance on the test site page, failing on any
         * WCAG 2.2 level A/AA violation. Target size isn't checked, and colour contrast only is in the high-contrast
         * mode (see the command for details). The violations found, if any, are printed to the terminal.
         * @param context Optional selector of the element to check, defaults to the Comentario root.
         */
        testSiteCheckA11y(context?: string): Chainable<void>;

        /**
         * Press the given key the way a user does, through the browser's own input pipeline rather than with a
         * synthetic event, so that the browser's default handling of the key (such as Escape cancelling a modal
         * dialog) takes place. Only works in Chromium-based browsers, since it's sent as a CDP command (see
         * emulateMedia()). The key goes to the focused element.
         * @param key Key to press.
         */
        realPress(key: RealKey): Chainable<void>;

        /**
         * Emulate the given CSS media features (such as prefers-contrast or forced-colors) in the browser. Only works
         * in Chromium-based browsers, because it sends Emulation.setEmulatedMedia, a Chrome DevTools Protocol (CDP)
         * command, through Cypress.automation('remote:debugger:protocol', ...), which gives direct access to the
         * browser's DevTools protocol. The emulation persists across page loads until reset with an empty list.
         * @param features Media features to emulate, replacing any previously emulated ones.
         */
        emulateMedia(features: MediaFeature[]): Chainable<void>;

        /**
         * Collect page comments and return them as a tree structure. Can be chained off an element containing the
         * desired Comentario instance, if no subject is provided, looks for the first <comentario-comments> tag.
         * @param properties Properties to keep for each comment. If not provided, keeps all properties.
         */
        commentTree(...properties: (keyof Comment)[]): Chainable<Comment[]>;

        /**
         * Verifies the number of comments reported in the thread toolbar is correct. Can be chained off an element
         * containing the desired Comentario instance, if no subject is provided, looks for the first
         * <comentario-comments> tag.
         * @param num Expected number of comments
         */
        testSiteVerifyNumComments(num: number): Chainable<void>;

        /**
         * Verify the user is logged in on the test site.
         * @param name Name of the user.
         */
        testSiteIsLoggedIn(name: string): Chainable<void>;

        /**
         * Login into the embedded Comentario (test site) as provided user via the UI.
         * NB: the required test site page must be open, and, if clickSignIn is false, the Login dialog, too.
         * @param creds Credentials to login with.
         * @param options Optional login options.
         */
        testSiteLogin(creds: CredentialsWithName, options?: TestSiteLoginOptions): Chainable<void>;

        /**
         * Login as provided user into embedded Comentario directly, via an API call.
         * @param creds Credentials to login with
         * @param path Path to go to after the login. If not provided, no navigation takes places.
         * @param options Optional login options. Ignored if path is not given.
         */
        testSiteLoginViaApi(creds: CredentialsWithName, path?: string, options?: TestSiteLoginOptions): Chainable<void>;

        /**
         * Login into the embedded Comentario (test site) using SSO, via the UI.
         * NB: the required test site page must be open.
         */
        testSiteSsoLogin(): Chainable<void>;

        /**
         * Complete an interactive federated (OAuth/SSO) authentication that the embedded Comentario has initiated by
         * opening a popup window, without involving a real popup window (which a headless browser cannot drive).
         * NB: the test site page must have been visited with the Util.stubWinOpen options.
         * @param urlPattern Pattern the URL passed to window.open() must match.
         */
        testSiteCompleteOAuthPopup(urlPattern: RegExp): Chainable<void>;

        /**
         * Log out from the embedded Comentario (test site).
         * NB: the required test site page must be open.
         */
        testSiteLogout(): Chainable<void>;

        /**
         * Verify the text in the message box on the test site.
         * @param message Expected message (partial) text.
         * @param success Whether the message is a success message, defaults to false.
         */
        testSiteCheckMessage(message: string, success?: boolean): Chainable<void>;

        /***************************************************************************************************************
          Backend
         ***************************************************************************************************************/

        /**
         * Request the backend to reset the database and all the settings to test defaults.
         */
        backendReset(): void;

        /**
         * Request the backend to update the given dynamic config items.
         */
        backendUpdateDynConfig(values: Record<string, string | number | boolean>): Chainable<void>;

        /**
         * Enable or disable page view statistics gathering and reporting in the backend. The setting is restored to its
         * configured value by backendReset().
         */
        backendUpdatePageViewStats(enabled: boolean): Chainable<void>;

        /**
         * Update the latest released version returned by the backend.
         */
        backendUpdateLatestRelease(name: string, version: string, pageUrl: string): Chainable<void>;

        /**
         * Obtain and return all sent emails from the backend.
         */
        backendGetSentEmails(): Chainable<SentMail[]>;

        /**
         * Assert there's no email sent.
         */
        backendHasNoEmail(): Chainable<void>;

        /**
         * Assert there are only emails with the given properties on the list.
         */
        backendHasEmails(...mails: ExpectedMail[]): Chainable<SentMail[]>;

        /**
         * Obtain and return all webhook deliveries received by the backend's webhook sink, in the order of their
         * arrival. The list is emptied by backendReset().
         */
        backendGetWebhookDeliveries(): Chainable<ReceivedWebhook[]>;

        /**
         * Override the backend's static webhook configuration. The settings are restored to their e2e defaults by
         * backendReset().
         * @param values Settings to override. Settings not provided will be left unchanged.
         */
        backendUpdateWebhookConfig(values: WebhookConfig): Chainable<void>;

        /**
         * Override the backend's CAPTCHA settings. The settings are restored to their e2e defaults (proof-of-work
         * challenges solved in no time, and a pass token "pass") by backendReset().
         * @param values Settings to override. Settings not provided will be left unchanged.
         */
        backendUpdateCaptchaConfig(values: CaptchaConfig): Chainable<void>;

        /**
         * Replace the extensions enabled for the specified domain, without validating them.
         * @param id ID of the domain.
         * @param extensions Extensions to enable, with optional configuration.
         */
        backendUpdateDomainExtensions(id: string, extensions: {id: string; config?: string}[]): Chainable<void>;

        /**
         * Patch properties of the specified domain.
         * @param id ID of the domain to patch.
         * @param values Properties to patch. Properties not provided will be left unchanged.
         */
        backendPatchDomain(id: string, values: any): Chainable<void>;

        /**
         * Update attributes for the specified domain.
         * @param id ID of the domain.
         * @param values New attributes values.
         */
        backendUpdateDomainAttrs(id: string, values: Record<string, string>): Chainable<void>;

        /**
         * Update the value of the given config item for the specified domain.
         * @param id ID of the domain to patch.
         * @param values New configuration item values.
         */
        backendUpdateDomainConfig(id: string, values: Record<string, string | number | boolean>): Chainable<void>;

        /**
         * Update the list of federated identity providers enabled for the specified domain.
         * @param id ID of the domain to patch.
         * @param idps List of enabled IdP IDs.
         */
        backendUpdateDomainIdps(id: string, idps: string[]): Chainable<void>;

        /**
         * Update attributes for the specified user.
         * @param id ID of the user.
         * @param values New attributes values.
         */
        backendUpdateUserAttrs(id: string, values: Record<string, string>): Chainable<void>;

    }

    // noinspection JSUnusedGlobalSymbols
    interface Chainer<Subject> {
        (chainer:
             'arrayMatch'  | 'not.arrayMatch'  |
             'matrixMatch' | 'not.matrixMatch' |
             'yamlMatch'   | 'not.yamlMatch'   |
             'be.anchor'   | 'not.be.anchor'
        ): Chainable<Subject>;

        // Response assertions, which take arguments of their own
        (chainer: 'be.apiError' | 'not.be.apiError', status: number, id: string, details?: string): Chainable<Subject>;
        (chainer: 'be.validationError' | 'not.be.validationError', message?: string): Chainable<Subject>;
    }
}


declare namespace Chai {
    // Implemented in assertions.ts
    // noinspection JSUnusedGlobalSymbols
    interface Assertion {
        /**
         * Check the subject string array against the expectation, element by element. A string[] expectation element is
         * converted into a linebreak-separated string; a null element means the value isn't checked.
         * @param expected Expected element values.
         * @param options Additional options.
         */
        arrayMatch(expected: (string | string[] | RegExp)[], options?: {trim: boolean}): void;
        /**
         * Check the subject two-dimensional string array against the expectation, the same way arrayMatch() does. A null
         * row means the row isn't checked.
         * @param expected Expected element values, row by row.
         */
        matrixMatch(expected: (string | string[] | RegExp)[][]): void;
        /**
         * Deeply compare the subject object against the expectation, given as a YAML string. A string value can also be
         * matched against a regex.
         * @param expected Expectation as YAML.
         */
        yamlMatch(expected: string): void;
        /**
         * Check the subject element is an anchor pointing at the given URL, and, optionally, its target and rel
         * attributes.
         * @param expectedUrl Literal URL or a regex to match the anchor's href against.
         * @param options Expected link attributes. Those not provided aren't checked.
         */
        anchor(expectedUrl: string | RegExp, options?: {newTab?: boolean; noOpener?: boolean; noReferrer?: boolean; noFollow?: boolean}): void;
        /**
         * Check the subject element is an anchor pointing at the comment RSS feed with the given query params.
         * @param params Expected query params of the feed URL.
         */
        rssLink(params: Record<string, string>): void;
        /**
         * Check the subject response is a Comentario API error carrying the given status, error ID and, optionally,
         * details.
         * @param status Expected HTTP status code.
         * @param id Expected error ID.
         * @param details Expected error details, if any.
         */
        apiError(status: number, id: string, details?: string): void;
        /**
         * Check the subject response is a request validation failure produced by go-swagger, which carries no error ID.
         * @param message Expected error message, if any.
         */
        validationError(message?: string): void;
    }
}
