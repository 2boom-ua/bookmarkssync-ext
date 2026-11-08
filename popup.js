// Popup UI. Reads and writes settings, triggers sync, shows state.

import { setState, getState } from "./lib/sync.js";
import { detectBrowser } from "./lib/browser-name.js";


var INTERVAL_STEPS = [5, 10, 15, 30, 60, 120];
var SLOTS = ["slot1", "slot2", "slot3", "slot4", "slot5", "slot6", "slot7", "slot8"];


var el = {
	serverUrl: document.getElementById("server_url"),
	password: document.getElementById("password"),
	slot: document.getElementById("slot"),
	interval: document.getElementById("interval_minutes"),
	intervalValue: document.getElementById("interval_value"),
	autoEnabled: document.getElementById("auto_enabled"),
	error: document.getElementById("error"),
	save: document.getElementById("save"),
	sync: document.getElementById("sync"),
	lastSync: document.getElementById("last_sync"),
	lastStatus: document.getElementById("last_status"),
	lastError: document.getElementById("last_error"),
	errorRow: document.getElementById("error_row"),
	conflictSection: document.getElementById("conflict-section"),
	force: document.getElementById("force"),
	toast: document.getElementById("toast")
};


function sendMessage(message) {
	return new Promise(function (resolve) {
		chrome.runtime.sendMessage(message, function (response) {
			resolve(response || {});
		});
	});
}


var toastTimer = null;
function showToast(message) {
	el.toast.textContent = message;
	el.toast.className = "toast show";
	if (toastTimer) clearTimeout(toastTimer);
	toastTimer = setTimeout(function () {
		el.toast.classList.remove("show");
	}, 2500);
}


function intervalFromSlider(value) {
	var idx = parseInt(value, 10);
	if (isNaN(idx) || idx < 0) idx = 0;
	if (idx >= INTERVAL_STEPS.length) idx = INTERVAL_STEPS.length - 1;
	return INTERVAL_STEPS[idx];
}


function sliderFromInterval(minutes) {
	var n = parseInt(minutes, 10);
	if (isNaN(n)) return 0;
	var best = 0;
	for (var i = 0; i < INTERVAL_STEPS.length; i++) {
		if (INTERVAL_STEPS[i] === n) return i;
		if (INTERVAL_STEPS[i] < n) best = i;
	}
	return best;
}


function formatInterval(minutes) {
	if (minutes < 60) return minutes + "m";
	if (minutes === 60) return "1h";
	return (minutes / 60) + "h";
}


function normalizeUrl(value) {
	var trimmed = (value || "").trim();
	if (trimmed === "") return "";
	if (trimmed.charAt(trimmed.length - 1) === "/") {
		trimmed = trimmed.slice(0, -1);
	}
	return trimmed;
}


function validate() {
	var serverUrl = normalizeUrl(el.serverUrl.value);
	if (serverUrl === "") return "Server URL is required";
	try {
		var u = new URL(serverUrl);
		if (u.protocol !== "https:" && u.protocol !== "http:") {
			return "Server URL must start with http:// or https://";
		}
	} catch (e) {
		return "Server URL is not valid";
	}
	if (!el.password.value) return "Password is required";
	var slot = el.slot.value;
	if (SLOTS.indexOf(slot) === -1) return "Slot is required";
	return "";
}


function getProfileEmail() {
	return new Promise(function (resolve) {
		try {
			chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, function (info) {
				if (chrome.runtime.lastError) {
					resolve("");
					return;
				}
				resolve((info && info.email) || "");
			});
		} catch (e) {
			resolve("");
		}
	});
}


async function saveSettings() {
	var errorText = validate();
	el.error.textContent = errorText;
	if (errorText) return false;

	var email = await getProfileEmail();
	var browserName = await detectBrowser();

	await chrome.storage.local.set({
		server_url: normalizeUrl(el.serverUrl.value),
		password: el.password.value,
		slot: el.slot.value,
		interval_minutes: intervalFromSlider(el.interval.value),
		auto_enabled: !!el.autoEnabled.checked,
		comment: email,
		browser_name: browserName
	});
	await setState({ autoPaused: false, pendingForce: false, lastError: null });
	return true;
}


function fmtRelative(ts) {
	if (!ts) return "never";
	var sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
	if (sec < 45) return "just now";
	var min = Math.round(sec / 60);
	if (min < 60) return min + " min ago";
	var h = Math.round(min / 60);
	if (h < 24) return h + " h ago";
	return Math.round(h / 24) + " d ago";
}


function renderState(state) {
	el.lastSync.textContent = fmtRelative(state.lastSyncAt);

	var statusText = state.lastStatus || "idle";
	if (state.autoPaused) {
		statusText = "paused";
	}
	el.lastStatus.textContent = statusText;

	if (state.lastError) {
		el.errorRow.classList.remove("hidden");
		el.lastError.textContent = state.lastError;
	} else {
		el.errorRow.classList.add("hidden");
		el.lastError.textContent = "";
	}

	el.conflictSection.classList.toggle("hidden", !state.pendingForce);
}


async function refreshState() {
	var response = await sendMessage({ type: "get_state" });
	if (response && response.ok && response.state) {
		renderState(response.state);
	}
}


function generateClientId() {
	var bytes = new Uint8Array(8);
	crypto.getRandomValues(bytes);
	var hex = "";
	for (var i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, "0");
	}
	return hex;
}


async function ensureClientId() {
	var stored = await chrome.storage.local.get(["client_id"]);
	if (stored.client_id) return stored.client_id;
	var id = generateClientId();
	await chrome.storage.local.set({ client_id: id });
	return id;
}


async function loadSettings() {
	await ensureClientId();
	var stored = await chrome.storage.local.get([
		"server_url",
		"password",
		"slot",
		"interval_minutes",
		"auto_enabled"
	]);
	el.serverUrl.value = stored.server_url || "";
	el.password.value = stored.password || "";
	el.slot.value = stored.slot || "slot1";
	el.interval.value = sliderFromInterval(stored.interval_minutes || 5);
	el.intervalValue.textContent = formatInterval(intervalFromSlider(el.interval.value));
	el.autoEnabled.checked = !!stored.auto_enabled;
}


async function onSave() {
	var ok = await saveSettings();
	if (!ok) return;
	el.error.textContent = "";
	await refreshState();
	showToast("Settings saved");
}


async function onSyncNow() {
	var ok = await saveSettings();
	if (!ok) return;
	el.error.textContent = "";
	setBusy(true);
	var response = await sendMessage({ type: "sync_now" });
	setBusy(false);
	await refreshState();
	var status = response && response.ok && response.result ? response.result.status : "error";
	if (status === "ok") {
		showToast("Sync complete");
	} else if (status === "conflict") {
		showToast("Sync conflict");
		el.conflictSection.classList.remove("hidden");
	} else if (status === "slot_in_use") {
		showToast("Slot is in use by another client");
	} else {
		showToast("Sync failed");
	}
}


async function onForceSync() {
	var ok = await saveSettings();
	if (!ok) return;
	el.error.textContent = "";
	setBusy(true);
	var response = await sendMessage({ type: "force_sync" });
	setBusy(false);
	await refreshState();
	var status = response && response.ok && response.result ? response.result.status : "error";
	if (status === "ok") {
		showToast("Force sync complete");
		el.conflictSection.classList.add("hidden");
	} else {
		showToast("Force sync failed");
	}
}

function setBusy(busy) {
	el.save.disabled = busy;
	el.sync.disabled = busy;
	el.force.disabled = busy;
}


el.save.addEventListener("click", onSave);
el.sync.addEventListener("click", onSyncNow);
el.force.addEventListener("click", onForceSync);
el.interval.addEventListener("input", function () {
	el.intervalValue.textContent = formatInterval(intervalFromSlider(el.interval.value));
});


document.addEventListener("DOMContentLoaded", async function () {
	await loadSettings();
	await refreshState();
});