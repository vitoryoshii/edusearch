"""Release gate: upgrade populated local data, financial boundaries and lossless rollback.

Only synthetic fixtures in TEST_DATABASE_URL; no processor calls or teacher approvals.
"""

import uuid
from pathlib import Path

from tests.db.test_admin_db import grant_admin, make_teacher

ROOT = Path(__file__).resolve().parents[4]
MIGRATION = ROOT / "supabase/migrations/20261202100000_admin_stabilization_reads.sql"
ROLLBACK = ROOT / "supabase/rollback/20261202_admin_stabilization_reads_down.sql"
TABLES = (
    "public.profiles",
    "public.teacher_profiles",
    "public.account_roles",
    "public.lessons",
    "public.payment_intents",
    "public.teacher_payout_accounts",
    "private.teacher_verifications",
    "private.admin_memberships",
    "private.admin_audit_log",
)
SIGNATURES = (
    "private.admin_teachers_v2(uuid,integer,integer,text)",
    "private.admin_dashboard_v2(uuid,timestamp with time zone,text)",
    "private.admin_financial_list_v2(uuid,text,integer,integer,text)",
)


def snapshot(conn):
    data = {
        table: conn.execute(
            f"select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,'[]')) as digest from {table} t"  # noqa: S608 -- fixed local table allowlist
        ).fetchone()["digest"]
        for table in TABLES
    }
    functions = conn.execute(
        "select p.proname,pg_get_functiondef(p.oid) as definition,p.proacl::text as acl "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace "
        "where n.nspname='private' and p.proname in "
        "('admin_dashboard','admin_list_teachers','admin_transition_teacher','admin_has_permission',"
        "'admin_role_for','admin_audit','admin_operational_list') order by p.proname"
    ).fetchall()
    rls = conn.execute(
        "select n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity "
        "from pg_class c join pg_namespace n on n.oid=c.relnamespace "
        "where c.relkind='r' and n.nspname in ('public','private') order by 1,2"
    ).fetchall()
    policies = conn.execute(
        "select schemaname,tablename,policyname,roles::text,cmd,qual,with_check "
        "from pg_policies where schemaname in ('public','private') order by 1,2,3"
    ).fetchall()
    return data, functions, rls, policies


def test_populated_upgrade_financial_boundaries_and_lossless_rollback(admin, users):
    # The schema fixture installs all migrations. Remove only the three new readers
    # within a rollback-only transaction to model the pre-upgrade production schema.
    with admin.transaction(force_rollback=True):
        admin.execute(ROLLBACK.read_text(encoding="utf-8"))
        operator = users.create("Release gate admin", email_confirmed=True)
        grant_admin(admin, operator, "super_admin")
        teacher = make_teacher(admin, users, "Release gate uncredentialed teacher")
        student = users.create("Release gate student", email_confirmed=True)

        production_ids = set()

        def payment(environment, status="paid", fee=80, amount=9000):
            row = admin.execute(
                "insert into public.payment_intents "
                "(student_id,teacher_id,amount_cents,commission_cents,teacher_share_cents,"
                "environment,status,idempotency_key,expires_at,paid_at,paid_amount_cents,gateway_fee_cents) "
                "values (%s,%s,%s,%s,%s,%s,%s,%s,now()+interval '1 hour',now(),%s,%s) returning id",
                (
                    student,
                    teacher,
                    amount,
                    amount * 15 // 100,
                    amount * 85 // 100,
                    environment,
                    status,
                    uuid.uuid4(),
                    amount,
                    fee,
                ),
            ).fetchone()
            if environment == "production":
                production_ids.add(str(row["id"]))

        # Same aggregate as inspected in production: four paid sandbox records,
        # BRL 360 nominal, 54 commission, 3.20 known fees. No production data copied.
        for _ in range(4):
            payment("sandbox")
        before = snapshot(admin)
        sql = MIGRATION.read_text(encoding="utf-8")
        admin.execute(sql)
        assert snapshot(admin) == before  # data, old functions/ACL and all RLS flags unchanged
        for signature in SIGNATURES:
            for role, expected in (
                ("anon", False),
                ("authenticated", False),
                ("edusearch_api", True),
            ):
                assert (
                    admin.execute(
                        "select has_function_privilege(%s,%s,'execute') as allowed",
                        (role, signature),
                    ).fetchone()["allowed"]
                    is expected
                )
            row = admin.execute(
                "select p.prosecdef,p.provolatile,p.proconfig,"
                "exists(select 1 from aclexplode(p.proacl) a where a.grantee=0) as public_grant "
                "from pg_proc p where oid=%s::regprocedure",
                (signature,),
            ).fetchone()
            assert row["prosecdef"] and row["provolatile"] == "s"
            assert row["proconfig"] == ['search_path=""'] and not row["public_grant"]

        # Same least-privileged role as the deployed API, within the rollback-only transaction.
        # Use SQL reads within the transaction: HTTP connections cannot see uncommitted fixtures.
        # Isolate this financial cohort without deleting historical records left by other tests.
        def dashboard(environment):
            with admin.transaction():
                admin.execute("set local role edusearch_api")
                data = admin.execute(
                    "select private.admin_dashboard_v2(%s,transaction_timestamp(),%s) as data",
                    (operator, environment),
                ).fetchone()["data"]
                admin.execute("reset role")
            return data["finance"]

        production = dashboard("production")
        assert production["payments_paid"] == 0
        assert all(
            production[key] == 0
            for key in (
                "transacted_volume_cents",
                "platform_commission_cents",
                "gateway_fees_cents",
                "refunds_cents",
                "refunded_commission_cents",
                "net_revenue_cents",
            )
        )
        sandbox = dashboard("sandbox")
        assert (
            sandbox["payments_paid"],
            sandbox["transacted_volume_cents"],
            sandbox["platform_commission_cents"],
            sandbox["gateway_fees_cents"],
            sandbox["net_revenue_cents"],
        ) == (4, 36000, 5400, 320, 5080)
        payment("production", amount=10000, fee=200)
        assert dashboard("production")["net_revenue_cents"] == 1300
        payment("production", status="refunded", amount=10000, fee=100)
        p = dashboard("production")
        assert (
            p["transacted_volume_cents"],
            p["platform_commission_cents"],
            p["gateway_fees_cents"],
            p["refunds_cents"],
            p["refunded_commission_cents"],
            p["net_revenue_cents"],
        ) == (20000, 3000, 300, 10000, 1500, 1200)
        payment("production", status="under_dispute", amount=10000, fee=50)
        assert dashboard("production")["disputed_count"] == 1
        assert dashboard("production")["net_revenue_cents"] is None
        payment("production", amount=10000, fee=None)
        assert dashboard("production")["fees_unknown_count"] == 1
        assert dashboard("production")["net_revenue_cents"] is None
        assert dashboard("sandbox") == sandbox
        with admin.transaction():
            admin.execute("set local role edusearch_api")
            rows = admin.execute(
                "select private.admin_financial_list_v2(%s,'payments',25,0,'production') as data",
                (operator,),
            ).fetchone()["data"]["items"]
            assert len(production_ids) == 4
            assert production_ids <= {row["id"] for row in rows}
            assert all(row["environment"] == "production" for row in rows)
            admin.execute("reset role")
        after_reads = snapshot(admin)
        admin.execute(ROLLBACK.read_text(encoding="utf-8"))
        assert snapshot(admin) == after_reads
        assert all(
            admin.execute("select to_regprocedure(%s) as proc", (sig,)).fetchone()["proc"] is None
            for sig in SIGNATURES
        )
        admin.execute(sql)
        assert snapshot(admin) == after_reads
