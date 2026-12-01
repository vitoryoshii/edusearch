from collections import Counter
from pathlib import Path


def test_migration_versions_are_unique():
    root = Path(__file__).resolve().parents[3]
    versions = Counter(
        path.name.split("_", 1)[0] for path in (root / "supabase/migrations").glob("*.sql")
    )
    assert not {version: count for version, count in versions.items() if count > 1}
