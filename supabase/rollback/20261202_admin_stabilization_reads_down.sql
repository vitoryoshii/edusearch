-- Optional compensating rollback for Admin V2.1 READ FUNCTIONS ONLY.
-- Prefer retaining these additive functions when rolling back API/Admin.
-- Never run automatically. After review, execute within a transaction only AFTER
-- reverting consumers or placing ONLY the Admin host in maintenance.
-- If the original migration is recorded as applied, use a NEW compensating migration;
-- do not delete or edit migration history. Roll forward with a new migration as needed.
-- No CASCADE: unexpected dependencies must stop the rollback for review.
drop function if exists private.admin_financial_list_v2(uuid,text,integer,integer,text);
drop function if exists private.admin_dashboard_v2(uuid,timestamptz,text);
drop function if exists private.admin_teachers_v2(uuid,integer,integer,text);
