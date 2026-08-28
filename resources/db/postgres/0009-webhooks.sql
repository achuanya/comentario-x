------------------------------------------------------------------------------------------------------------------------
-- Domain webhooks (outbound event notifications)
------------------------------------------------------------------------------------------------------------------------

create table cm_domain_webhooks (
    id                uuid                                not null, -- Unique record ID
    domain_id         uuid                                not null, -- Reference to the domain
    url               varchar(2083)                       not null, -- Target URL the payload is POSTed to
    secret            char(64)                            not null, -- Signing secret (hex), never returned by the API
    name              varchar(255)  default ''            not null, -- User-provided label
    is_enabled        boolean       default true          not null, -- Whether deliveries are attempted
    ts_created        timestamp                           not null, -- When the record was created
    user_created      uuid,                                         -- Reference to the user who created the webhook
    ts_disabled       timestamp,                                    -- When the webhook was automatically disabled, if it was
    disabled_reason   varchar(255)  default ''            not null, -- Why the webhook was automatically disabled
    count_fail_streak integer       default 0             not null, -- Number of consecutive failed deliveries
    ts_fail_streak    timestamp,                                    -- When the current streak of failed deliveries started
    ts_last_success   timestamp,                                    -- When the last successful delivery occurred
    ts_last_failure   timestamp                                     -- When the last failed delivery occurred
);

-- Constraints
alter table cm_domain_webhooks add primary key (id);
alter table cm_domain_webhooks add constraint fk_domain_webhooks_domain_id    foreign key (domain_id)    references cm_domains(id) on delete cascade;
alter table cm_domain_webhooks add constraint fk_domain_webhooks_user_created foreign key (user_created) references cm_users(id)   on delete set null;

-- Indices
create index idx_domain_webhooks_domain_id on cm_domain_webhooks (domain_id);

------------------------------------------------------------------------------------------------------------------------
-- Event types each webhook is subscribed to
------------------------------------------------------------------------------------------------------------------------

create table cm_domain_webhook_events (
    webhook_id uuid        not null, -- Reference to the webhook
    event_type varchar(64) not null  -- Type of the event, e.g. 'comment.created'
);

-- Constraints
alter table cm_domain_webhook_events add primary key (webhook_id, event_type);
alter table cm_domain_webhook_events add constraint fk_domain_webhook_events_webhook_id foreign key (webhook_id) references cm_domain_webhooks(id) on delete cascade;

------------------------------------------------------------------------------------------------------------------------
-- Webhook delivery queue, doubling as the delivery audit log
------------------------------------------------------------------------------------------------------------------------

create table cm_webhook_deliveries (
    id              uuid                     not null, -- Unique record ID
    webhook_id      uuid                     not null, -- Reference to the webhook
    event_id        uuid                     not null, -- ID shared by all deliveries of the same event
    event_type      varchar(64)              not null, -- Type of the event, e.g. 'comment.created'
    payload         text                     not null, -- Rendered JSON body, signed and sent as-is
    status          varchar(16)              not null, -- Delivery status: 'pending', 'sending', 'success', 'failed', 'dropped'
    attempts        integer       default 0  not null, -- Number of attempts made so far
    ts_created      timestamp                not null, -- When the record was created
    ts_next_attempt timestamp,                         -- When the next attempt is due; null once the delivery is terminal
    ts_last_attempt timestamp,                         -- When the last attempt was made
    lease_until     timestamp,                         -- Claim lease expiry; allows recovering crashed/stuck deliveries
    response_code   integer,                           -- HTTP status code of the last attempt
    response_ms     integer,                           -- Round-trip duration of the last attempt, in milliseconds
    error_text      varchar(1000) default '' not null, -- Error description of the last attempt
    response_body   varchar(1000) default '' not null  -- Response body of the last attempt, truncated to 1 KB
);

-- Constraints
alter table cm_webhook_deliveries add primary key (id);
alter table cm_webhook_deliveries add constraint fk_webhook_deliveries_webhook_id foreign key (webhook_id) references cm_domain_webhooks(id) on delete cascade;

-- Indices
create index idx_webhook_deliveries_due     on cm_webhook_deliveries (status, ts_next_attempt);
create index idx_webhook_deliveries_webhook on cm_webhook_deliveries (webhook_id, ts_created desc);
