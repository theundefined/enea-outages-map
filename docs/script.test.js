const { categorizeOutage, groupVisibleOutages, staleDataNotice } = require('./script.js');

describe('categorizeOutage', () => {

    // --- Unplanned Outage Test Data ---
    const unplannedOutage = {
        type: "unplanned",
        end_time: "2025-12-04T11:00:00",
    };

    // --- Planned Outage Test Data ---
    const plannedOutage = {
        type: "planned",
        start_time: "2025-12-05T10:00:00",
        end_time: "2025-12-05T14:00:00",
    };

    // --- UNPLANNED OUTAGE TESTS (Should be unaffected) ---

    describe('Unplanned Outages', () => {
        test('should SHOW in historical view', () => {
            const result = categorizeOutage(unplannedOutage, new Date('2025-12-04T12:00:00'), false);
            expect(result.visible).toBe(true);
            expect(result.layerName).toBe('unplanned');
        });

        test('should SHOW in current view if not ended', () => {
            const result = categorizeOutage(unplannedOutage, new Date('2025-12-04T10:00:00'), true);
            expect(result.visible).toBe(true);
        });

        test('should HIDE in current view if ended', () => {
            const result = categorizeOutage(unplannedOutage, new Date('2025-12-04T15:00:00'), true);
            expect(result.visible).toBe(false);
        });
    });

    // --- PLANNED OUTAGE TESTS (Reflects new requirements) ---

    describe('Planned Outages', () => {
        // --- Test Group 1: Historical View (`isCurrentView: false`) ---
        describe('in Historical View', () => {
            const isCurrentView = false;
            // The reference date IS important for historical view to determine the selected day.
            const referenceDateForDec5 = new Date('2025-12-05T12:00:00'); 

            test('should SHOW if it overlaps with the selected day', () => {
                const result = categorizeOutage(plannedOutage, referenceDateForDec5, isCurrentView);
                expect(result.visible).toBe(true);
            });
            
            test('should HIDE if it does not overlap with the selected day', () => {
                // This outage is on Dec 5, but we are viewing Dec 4. It should be hidden.
                const referenceDateForDec4 = new Date('2025-12-04T12:00:00');
                const result = categorizeOutage(plannedOutage, referenceDateForDec4, isCurrentView);
                expect(result.visible).toBe(false);
            });

            test('should have status "Planowana na ten dzień" when visible', () => {
                const result = categorizeOutage(plannedOutage, referenceDateForDec5, isCurrentView);
                expect(result.status).toBe('Planowana na ten dzień');
            });

            test('should use "ongoing" layer for consistent color when visible', () => {
                const result = categorizeOutage(plannedOutage, referenceDateForDec5, isCurrentView);
                expect(result.layerName).toBe('ongoing');
            });
        });

        // --- Test Group 2: Current View (`isCurrentView: true`) ---
        describe('in Current View', () => {
            const isCurrentView = true;

            test('should SHOW as "trwająca" if currently active', () => {
                const now = new Date('2025-12-05T12:00:00'); // During the outage
                const result = categorizeOutage(plannedOutage, now, isCurrentView);
                expect(result.visible).toBe(true);
                expect(result.status).toBe('Planowana (trwająca)');
                expect(result.layerName).toBe('ongoing');
            });

            test('should SHOW as "w ciągu 24h" if starting soon', () => {
                const now = new Date('2025-12-05T08:00:00'); // 2 hours before start
                const result = categorizeOutage(plannedOutage, now, isCurrentView);
                expect(result.visible).toBe(true);
                expect(result.status).toBe('Planowana (w ciągu 24h)');
                expect(result.layerName).toBe('next24h');
            });


            test('should HIDE if already finished', () => {
                const now = new Date('2025-12-05T16:00:00'); // 2 hours after end
                const result = categorizeOutage(plannedOutage, now, isCurrentView);
                expect(result.visible).toBe(false);
            });

            test('should SHOW as ">24h" if starting far in the future', () => {
                const now = new Date('2025-12-04T08:00:00'); // More than 24h before start
                const result = categorizeOutage(plannedOutage, now, isCurrentView);
                expect(result.visible).toBe(true);
                expect(result.status).toBe('Planowana (>24h)');
                expect(result.layerName).toBe('other');
            });
        });
    });
});

describe('groupVisibleOutages', () => {
    const now = new Date('2025-12-05T12:00:00');
    const planned = (lat, lon, description) => ({
        type: 'planned', lat, lon,
        start_time: '2025-12-05T10:00:00', end_time: '2025-12-05T14:00:00',
        geocoded_address: 'Adres', original_description: description,
    });
    const unplanned = (lat, lon, description, end_time = '2025-12-05T13:00:00') => ({
        type: 'unplanned', lat, lon, start_time: 'Brak danych', end_time,
        geocoded_address: 'Adres', original_description: description,
    });

    test('merges outages of the same layer at the same coordinates', () => {
        const groups = groupVisibleOutages([planned(52, 16, 'A'), planned(52, 16, 'B')], now, true);
        expect(groups).toHaveLength(1);
        expect(groups[0].entries).toHaveLength(2);
        expect(groups[0].offsetIndex).toBe(0);
    });

    test('keeps different layers at the same coordinates separate with distinct offsets', () => {
        const groups = groupVisibleOutages([planned(52, 16, 'A'), unplanned(52, 16, 'B')], now, true);
        expect(groups.map(g => g.layerName)).toEqual(['unplanned', 'ongoing']);
        expect(groups.map(g => g.offsetIndex)).toEqual([0, 1]);
    });

    test('does not offset markers at different coordinates', () => {
        const groups = groupVisibleOutages([planned(52, 16, 'A'), unplanned(53, 17, 'B')], now, true);
        expect(groups.map(g => g.offsetIndex)).toEqual([0, 0]);
    });

    test('deduplicates identical popup content', () => {
        const groups = groupVisibleOutages([planned(52, 16, 'A'), planned(52, 16, 'A')], now, true);
        expect(groups[0].entries).toHaveLength(1);
    });

    test('excludes hidden outages', () => {
        const groups = groupVisibleOutages([unplanned(52, 16, 'A', '2025-12-05T11:00:00')], now, true);
        expect(groups).toHaveLength(0);
    });
});

describe('staleDataNotice', () => {
    const now = new Date('2026-12-27T12:00:00Z');

    test('is empty while the data is regularly updated', () => {
        expect(staleDataNotice('2026-12-27T11:50:00.123456+00:00', now)).toBeNull();
        expect(staleDataNotice('2026-12-27T11:01:00+00:00', now)).toBeNull();
    });

    test('names the last successful fetch when the data is outdated', () => {
        expect(staleDataNotice('2026-12-27T11:00:00+00:00', now)).toContain('27 grudnia 2026');
        expect(staleDataNotice('2026-12-18T14:16:14.888592+00:00', now)).toContain('18 grudnia 2026');
    });

    test('is empty when the time is unknown or ahead of the clock', () => {
        expect(staleDataNotice('', now)).toBeNull();
        expect(staleDataNotice(undefined, now)).toBeNull();
        expect(staleDataNotice('2026-12-27T13:00:00+00:00', now)).toBeNull();
    });
});

describe('stale data notice on the page', () => {
    const files = {};
    const flush = () => jest.advanceTimersByTimeAsync(0);
    const notice = () => document.getElementById('stale-notice');

    // Just enough of Leaflet for the page to start.
    function fakeLeaflet() {
        const layer = () => ({ addTo() { return this; }, clearLayers() {}, bindPopup() { return this; }, on() {} });
        const control = () => ({ addTo() { if (this.onAdd) this.onAdd(); return this; } });
        control.layers = control;
        return {
            map: () => ({ setView() { return this; }, on() {} }),
            tileLayer: layer, layerGroup: layer, marker: layer, control,
            Icon: class {},
            DomUtil: { create: tag => document.createElement(tag) },
        };
    }

    async function select(value) {
        const selector = document.getElementById('date-selector');
        selector.value = value;
        selector.dispatchEvent(new Event('change'));
        await flush();
    }

    beforeAll(async () => {
        jest.useFakeTimers({ now: new Date('2026-12-27T12:00:00Z') });
        const html = require('fs').readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');
        document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)[1];
        global.L = fakeLeaflet();
        global.fetch = jest.fn(async url => (
            files[url] ? { ok: true, json: async () => JSON.parse(JSON.stringify(files[url])) } : { ok: false, status: 404 }
        ));
        files['data/master_index.json'] = ['2026-12-27', '2026-12-18'];
        files['data/outages_2026-12-27.json'] = { last_update: '2026-12-27T11:55:00+00:00', outages: [] };
        files['data/outages_2026-12-18.json'] = { last_update: '2026-12-18T14:16:14+00:00', outages: [] };
        document.dispatchEvent(new Event('DOMContentLoaded'));
        await flush();
    });

    afterAll(() => {
        jest.useRealTimers();
        delete global.L;
        delete global.fetch;
    });

    test('follows the age of the data in the current view only', async () => {
        expect(notice().hidden).toBe(true);

        // The updater keeps failing, so the file stays the same.
        await jest.advanceTimersByTimeAsync(54 * 60 * 1000);
        expect(notice().hidden).toBe(true);
        await jest.advanceTimersByTimeAsync(2 * 60 * 1000);
        expect(notice().hidden).toBe(false);
        expect(notice().textContent).toContain('27 grudnia 2026');

        // Old days are final, not outdated.
        await select('2026-12-18');
        expect(notice().hidden).toBe(true);
        await select('current');
        expect(notice().hidden).toBe(false);

        // A successful fetch without any change in the outages moves last_update only.
        files['data/outages_2026-12-27.json'].last_update = new Date().toISOString();
        await jest.advanceTimersByTimeAsync(60 * 1000);
        expect(notice().hidden).toBe(true);
    });

    test('appears also when the open page cannot refresh the data', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        delete files['data/outages_2026-12-27.json'];
        await jest.advanceTimersByTimeAsync(61 * 60 * 1000);
        expect(notice().hidden).toBe(false);
        console.error.mockRestore();
    });
});
