------------------------------------------------------------------------------------------------------------------------
-- Give comments of Commento++'s named anonymous commenters their author names, saved by the migration of the legacy
-- schema (0001) before cm_comments.author_name existed. Does nothing unless that migration has just run
------------------------------------------------------------------------------------------------------------------------

do $$
begin
    if to_regclass('cm_legacy_anon_names') is not null then
        update cm_comments c
            set author_name=n.name
            from cm_legacy_anon_names n
            where n.comment_id=c.id;
        drop table cm_legacy_anon_names;
    end if;
end $$;
