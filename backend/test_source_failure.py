import json
from datetime import datetime

import pytest
from enea_outages.models import Outage, OutageType

import update_data

START = datetime(2026, 12, 27, 8)
POZNAN = Outage("Poznań", "Poznań ul. Kwiatowa 1", START, START)
OTHER_TOWN = Outage("Września", "Luboń ul. Cicha 2", START, START)


@pytest.fixture
def run_update(tmp_path, monkeypatch):
    """Runs the whole script on given source responses and returns the saved data of the day."""
    cache_file = tmp_path / "cache.json"
    cache_file.write_text(json.dumps({"kwiatowa, Poznań": {"address": "Kwiatowa", "lat": 52.4, "lon": 16.9}}))
    monkeypatch.setattr(update_data, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(update_data, "CACHE_FILE", cache_file)

    def run(planned, unplanned):
        responses = {OutageType.PLANNED: planned, OutageType.UNPLANNED: unplanned}

        class FakeClient:
            def get_outages_for_department(self, department, outage_type):
                if isinstance(responses[outage_type], Exception):
                    raise responses[outage_type]
                return responses[outage_type]

        monkeypatch.setattr(update_data, "EneaOutagesClient", FakeClient)
        update_data.main()
        files = list((tmp_path / "data").glob("outages_*.json"))
        return json.loads(files[0].read_text(encoding="utf-8")) if files else None

    return run


@pytest.mark.parametrize("response", [TimeoutError("timed out"), []], ids=["error", "maintenance page"])
def test_source_failure_does_not_touch_last_update(run_update, response):
    before = run_update([POZNAN], [])
    assert run_update(response, response) == before


ERROR = TimeoutError("timed out")
PARTIAL_FAILURES = pytest.mark.parametrize(
    ("planned", "unplanned"),
    [(ERROR, [OTHER_TOWN]), ([], [OTHER_TOWN]), ([OTHER_TOWN], ERROR), (ERROR, []), ([], ERROR)],
    ids=["planned error", "planned maintenance", "unplanned error", "planned error only", "both"],
)


@PARTIAL_FAILURES
def test_partial_failure_without_poznan_does_not_start_a_new_day(run_update, planned, unplanned):
    assert run_update(planned, unplanned) is None


@PARTIAL_FAILURES
def test_partial_failure_without_poznan_does_not_touch_last_update(run_update, planned, unplanned):
    before = run_update([POZNAN], [])
    assert run_update(planned, unplanned) == before


def test_partial_failure_still_saves_outages_in_poznan(run_update):
    assert len(run_update(ERROR, [POZNAN])["outages"]) == 1


def test_unchanged_outages_still_move_last_update(run_update):
    before = run_update([POZNAN], [])
    after = run_update([POZNAN], [])
    assert after["outages"] == before["outages"]
    assert after["last_update"] > before["last_update"]


def test_working_source_without_outages_in_poznan_is_saved(run_update):
    saved = run_update([OTHER_TOWN], [])
    assert saved["outages"] == []
    assert saved["last_update"]
