------------------------------------------------------------------------------------------------------------------------
-- Audit log: who did what to which object. Append-only, and without foreign keys on purpose: an entry has to outlive
-- the user, domain or comment it names
------------------------------------------------------------------------------------------------------------------------

create table cm_audit_log (
    id             uuid                       not null, -- Unique record ID (v7, so IDs sort by time)
    ts_created     timestamp                  not null, -- When the entry was recorded
    plugin_id      varchar(255)  default ''   not null, -- ID of the plugin that recorded the entry; empty for the host
    action         varchar(128)               not null, -- Dotted action name, unique within the plugin (or the host)
    outcome        varchar(16)                not null, -- 'success', or 'denied'/'failed' for an entry recorded on its own
    actor_kind     varchar(16)                not null, -- 'user', 'system' or 'anonymous'
    actor_user_id  uuid,                                -- ID of the acting user
    actor_name     varchar(255)  default ''   not null, -- Snapshot of the actor's name and email at the time
    object_type    varchar(32)                not null, -- Type of the object acted on: 'user', 'domain', ...
    object_id      uuid,                                -- ID of the object acted on
    object_name    varchar(255)  default ''   not null, -- Snapshot label of the object: an email, a host, ...
    domain_id      uuid,                                -- ID of the domain the entry belongs to, if any
    audience       varchar(16)                not null, -- Who may read the entry: 'superuser', 'domain' or 'self'
    msg_id         varchar(255)               not null, -- ID of the message describing the entry
    details        jsonb         default '{}' not null, -- JSON object: message parameters, field changes, ...
    ip             varchar(39),                         -- Requester IP, masked unless full IPs are configured
    correlation_id uuid                       not null  -- ID shared by all entries recorded within one request or task
);

-- Constraints
alter table cm_audit_log add primary key (id);

-- Indices
create index idx_audit_log_ts_created       on cm_audit_log (ts_created);
create index idx_audit_log_domain_id        on cm_audit_log (domain_id, ts_created);
create index idx_audit_log_object           on cm_audit_log (object_type, object_id, ts_created);
create index idx_audit_log_actor_user_id    on cm_audit_log (actor_user_id, ts_created);
create index idx_audit_log_plugin_id_action on cm_audit_log (plugin_id, action, ts_created);
create index idx_audit_log_correlation_id   on cm_audit_log (correlation_id);
