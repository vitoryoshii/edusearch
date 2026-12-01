from contextlib import contextmanager

import psycopg
import pytest

from app.db import BaseDatabase
from app.errors import ApiError
from app.services.admin import AdminService


class MissingReadDatabase(BaseDatabase):
    @contextmanager
    def service_transaction(self):
        raise psycopg.errors.UndefinedFunction("migration not applied")
        yield  # pragma: no cover


def test_missing_admin_migration_fails_closed_without_legacy_financial_fallback():
    service = AdminService(MissingReadDatabase())
    with pytest.raises(ApiError) as error:
        service._read_v2("select private.admin_dashboard_v2(%s,%s,%s)", ())
    assert error.value.status_code == 503
    assert error.value.code == "admin_schema_update_required"
