import json
from datetime import datetime
from types import SimpleNamespace

import pytest
from enea_outages.models import Outage, OutageType

import update_data

ADDRESS = {"address": "Kwiatowa, Poznań", "lat": 52.4, "lon": 16.9}


def make_outage(description="Poznań ul. Kwiatowa 1", hour=8, **flags):
    # Not the library's Outage: 0.6.1 does not have the cancelled/resolved fields yet.
    return SimpleNamespace(
        description=description,
        start_time=datetime(2026, 12, 27, hour),
        end_time=datetime(2026, 12, 27, hour + 4),
        **flags,
    )


class FakeClient:
    def __init__(self, planned=(), unplanned=()):
        self.outages = {OutageType.PLANNED: list(planned), OutageType.UNPLANNED: list(unplanned)}

    def get_outages_for_department(self, department, outage_type):
        return self.outages[outage_type]


@pytest.fixture
def run_update(tmp_path, monkeypatch):
    """Runs the whole script on fake notices and returns the saved outages of the day."""
    cache_file = tmp_path / "cache.json"
    cache_file.write_text(json.dumps({"kwiatowa, Poznań": ADDRESS}), encoding="utf-8")
    monkeypatch.setattr(update_data, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(update_data, "CACHE_FILE", cache_file)

    def fail_geocode(query, **kwargs):
        raise AssertionError(f"unexpected geocoding of {query}")

    monkeypatch.setattr(update_data, "geocode", fail_geocode)

    def run(**notices):
        monkeypatch.setattr(update_data, "EneaOutagesClient", lambda: FakeClient(**notices))
        update_data.main()
        files = list((tmp_path / "data").glob("outages_*.json"))
        return json.loads(files[0].read_text(encoding="utf-8"))["outages"] if files else None

    return run


def test_outage_cancelled_after_it_was_saved_is_removed(run_update):
    other = make_outage(hour=14)
    assert len(run_update(planned=[make_outage(), other])) == 2

    saved = run_update(planned=[make_outage(cancelled=True), other])
    assert [o["start_time"] for o in saved] == ["2026-12-27T14:00:00"]


def test_last_outage_of_the_day_can_be_removed(run_update):
    assert len(run_update(planned=[make_outage()])) == 1
    assert run_update(planned=[make_outage(cancelled=True)]) == []


def test_resolved_failure_is_removed(run_update):
    # A working source always lists planned outages somewhere in the region.
    planned = [make_outage("Luboń ul. Cicha 2")]
    assert len(run_update(planned=planned, unplanned=[make_outage()])) == 1
    assert run_update(planned=planned, unplanned=[make_outage(resolved=True)]) == []


def test_cancelled_outage_is_never_saved_nor_geocoded(run_update):
    saved = run_update(
        planned=[
            make_outage(cancelled=True),
            make_outage("Poznań ul. Nieznana 5", cancelled=True),
            make_outage(hour=14, cancelled=False, resolved=False),
        ]
    )
    assert [o["start_time"] for o in saved] == ["2026-12-27T14:00:00"]
    assert "withdrawn" not in saved[0]


def test_notice_listed_as_cancelled_and_active_is_kept(run_update):
    assert len(run_update(planned=[make_outage(cancelled=True), make_outage()])) == 1
    assert len(run_update(planned=[make_outage(), make_outage(cancelled=True)])) == 1


def test_outage_that_disappeared_from_the_source_is_kept(run_update):
    run_update(planned=[make_outage()])
    assert len(run_update(planned=[make_outage(hour=14)])) == 2


def test_installed_library_outage_counts_as_active():
    outage = Outage(region="Poznań", description="", start_time=None, end_time=None)
    assert update_data.is_withdrawn(outage) is False
