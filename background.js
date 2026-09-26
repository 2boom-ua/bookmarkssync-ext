// Service worker. Wires bookmarks events, alarms, and the popup message API
// to the sync core.

import { syncOnce, setState, getState } from "./lib/sync.js";


const ALARM_NAME = "bm_periodic_sync";
const DEBOUNCE_MS = 5000;

// Set to true while we apply server changes locally, so bookmark events
// fired by our own writes do not trigger another sync.
var isApplying = { value: false };

var debounceTimer = null;


async function readConfig() {
	var stored = await chrome.storage.local.get([
		"server_url",
		"password",
		"slot",
		"interval_minutes",
		"auto_enabled"
	]);
	return {
		serverUrl: stored.server_url || "",
		password: stored.password || "",
		slot: stored.slot || "chrome",
		intervalMinutes: Number(stored.interval_minutes) || 5,
		autoEnabled: !!stored.auto_enabled
	};
}


async function scheduleAlarm() {
	var config = await readConfig();
	await chrome.alarms.clear(ALARM_NAME);
	if (!config.autoEnabled) return;
	var minutes = config.intervalMinutes;
	if (minutes < 5) minutes = 5;
	if (minutes > 120) minutes = 120;
	chrome.alarms.create(ALARM_NAME, { periodInMinutes: minutes });
}


function scheduleDebouncedSync() {
	if (isApplying.value) return;
	if (debounceTimer) clearTimeout(debounceTimer);
	debounceTimer = setTimeout(function () {
		debounceTimer = null;
		runSync({ force: false });
	}, DEBOUNCE_MS);
}


async function runSync(options) {
	var state = await getState();
	if (state.isSyncing) return;
	var config = await readConfig();
	if (!config.autoEnabled && !(options && options.manual)) return;
	if (state.autoPaused && !(options && options.manual)) return;

	await setState({ isSyncing: true, lastStatus: "syncing" });

	var result = await syncOnce({
		force: options && options.force,
		isApplyingRef: isApplying
	});

	return result;
}


chrome.bookmarks.onCreated.addListener(scheduleDebouncedSync);
chrome.bookmarks.onRemoved.addListener(scheduleDebouncedSync);
chrome.bookmarks.onChanged.addListener(scheduleDebouncedSync);
chrome.bookmarks.onMoved.addListener(scheduleDebouncedSync);


chrome.alarms.onAlarm.addListener(function (alarm) {
	if (alarm.name !== ALARM_NAME) return;
	runSync({ force: false });
});


async function resetTransientState() {
	await setState({
		isSyncing: false,
		lastStatus: "idle",
		lastError: null,
		pendingForce: false
	});
}


chrome.runtime.onInstalled.addListener(function () {
	resetTransientState().then(function () {
		scheduleAlarm();
	});
});


chrome.runtime.onStartup.addListener(function () {
	resetTransientState().then(function () {
		scheduleAlarm();
	});
});


chrome.storage.onChanged.addListener(function (changes, area) {
	if (area !== "local") return;
	var relevant = [
		"server_url",
		"password",
		"slot",
		"interval_minutes",
		"auto_enabled"
	];
	var touched = relevant.some(function (key) { return key in changes; });
	if (touched) {
		scheduleAlarm();
	}
});


resetTransientState();


chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
	if (!message || typeof message.type !== "string") return false;

	if (message.type === "sync_now") {
		runSync({ force: false, manual: true }).then(function (result) {
			sendResponse({ ok: true, result: result });
		}).catch(function (e) {
			sendResponse({ ok: false, error: String(e && e.message || e) });
		});
		return true;
	}

	if (message.type === "force_sync") {
		runSync({ force: true, manual: true }).then(function (result) {
			sendResponse({ ok: true, result: result });
		}).catch(function (e) {
			sendResponse({ ok: false, error: String(e && e.message || e) });
		});
		return true;
	}

	if (message.type === "get_state") {
		getState().then(function (state) {
			sendResponse({ ok: true, state: state });
		});
		return true;
	}

	return false;
});