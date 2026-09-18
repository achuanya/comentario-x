------------------------------------------------------------------------------------------------------------------------
-- Named key-value stores owned by plugins
------------------------------------------------------------------------------------------------------------------------

create table cm_plugin_stores (
    id          uuid                   not null, -- Unique record ID
    plugin_id   varchar(255)           not null, -- ID of the plugin owning the store
    name        varchar(255)           not null, -- Store name, unique within the plugin
    default_ttl integer      default 0 not null, -- Lifetime applied to entries stored without one, in seconds; 0 means they never expire
    ts_created  timestamp              not null  -- When the record was created
);

-- Constraints
alter table cm_plugin_stores add primary key (id);
alter table cm_plugin_stores add constraint uk_plugin_stores_plugin_name unique (plugin_id, name);

------------------------------------------------------------------------------------------------------------------------
-- Entries of the plugin key-value stores
------------------------------------------------------------------------------------------------------------------------

create table cm_plugin_store_data (
    store_id   uuid                      not null, -- Reference to the store the entry belongs to
    key        varchar(255)              not null, -- Entry key, unique within the store
    value      varchar(65536) default '' not null, -- Entry value
    ts_updated timestamp                 not null, -- When the record was last updated
    ts_expires timestamp                           -- When the entry expires; null means it never does
);

-- Constraints
alter table cm_plugin_store_data add primary key (store_id, key);
alter table cm_plugin_store_data add constraint fk_plugin_store_data_store_id foreign key (store_id) references cm_plugin_stores(id) on delete cascade;

-- Indices
create index idx_plugin_store_data_expires on cm_plugin_store_data (ts_expires);
