// Core sync loop. Called from the service worker.

import { syncPush, syncAck } from "./api.js";
import { buildServerTree, applyAdd, applyRemove, findBookmarkByKey } from "./tree.js";


const STATE_KEY = "bm_state";
const SLOTS = ["slot1", "slot2", "slot3", "slot4", "slot5", "slot6", "slot7", "slot8"];


export async function getState() {
	var stored = await chrome.storage.local.get([STATE_KEY]);
	return stored[STATE_KEY] || {
		lastSyncAt: null,
		lastError: null,
		lastStatus: "idle",
		isSyncing: false,
		autoPaused: false
	};
}


export async function setState(patch) {
	var current = await getState();
	var next = Object.assign({}, current, patch);
	await chrome.storage.local.set({ [STATE_KEY]: next });
	return next;
}


async function getConfig() {
	var stored = await chrome.storage.local.get([
		"server_url",
		"password",
		"slot",
		"interval_minutes",
		"auto_enabled",
		"comment",
		"client_id",
		"browser_name"
	]);
	return {
		serverUrl: stored.server_url || "",
		password: stored.password || "",
		slot: stored.slot || "slot1",
		intervalMinutes: Number(stored.interval_minutes) || 5,
		autoEnabled: !!stored.auto_enabled,
		comment: stored.comment || "",
		clientId: stored.client_id || "",
		browserName: stored.browser_name || ""
	};
}


function getBookmarksTree() {
	return new Promise(function (resolve, reject) {
		chrome.bookmarks.getTree(function (tree) {
			if (chrome.runtime.lastError) {
				reject(new Error(chrome.runtime.lastError.message));
				return;
			}
			resolve(tree);
		});
	});
}


async function applyChanges(addList, removeList, isApplyingRef) {
	isApplyingRef.value = true;
	try {
		for (var i = 0; i < addList.length; i++) {
			await applyAdd(addList[i]);
		}
		for (var j = 0; j < removeList.length; j++) {
			var exists = await findBookmarkByKey(removeList[j]);
			if (exists) {
				await applyRemove(removeList[j]);
			}
		}
	} finally {
		isApplyingRef.value = false;
	}
}


export async function syncOnce(options) {
	options = options || {};
	var isApplyingRef = options.isApplyingRef || { value: false };

	var config = await getConfig();
	if (!config.serverUrl || !config.password) {
		await setState({ lastStatus: "idle", lastError: null });
		return { status: "idle" };
	}
    if (SLOTS.indexOf(config.slot) === -1) {
		await setState({ lastStatus: "error", lastError: "Invalid slot" });
		return { status: "error", error: "Invalid slot" };
	}

	await setState({ isSyncing: true, lastStatus: "syncing" });

	try {
		var chromeTree = await getBookmarksTree();
		var serverTree = buildServerTree(chromeTree);
	} catch (e) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Failed to read bookmarks: " + e.message
		});
		return { status: "error", error: e.message };
	}

	var force = !!options.force;

	var pushResponse;
	try {
		pushResponse = await syncPush(
			config.serverUrl,
			config.password,
			config.slot,
			serverTree,
			force
		);
	} catch (e) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Network error: " + e.message
		});
		return { status: "error", error: e.message };
	}

	if (pushResponse.status === 401) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Invalid password",
			autoPaused: true
		});
		return { status: "auth_failed", error: "Invalid password" };
	}

	if (pushResponse.status === 403) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Password change required",
			autoPaused: true
		});
		return { status: "auth_failed", error: "Password change required" };
	}

	if (pushResponse.status === 409 && !force) {
		await setState({
			isSyncing: false,
			lastStatus: "conflict",
			lastError: "Mass delete blocked",
			pendingForce: true
		});
		return { status: "conflict", error: "Mass delete blocked" };
	}

	if (pushResponse.status === 423) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Slot is locked on the server",
			autoPaused: true
		});
		return { status: "slot_locked", error: "Slot is locked on the server" };
	}

	if (pushResponse.status !== 200) {
		var msg = (pushResponse.data && pushResponse.data.error) || ("HTTP " + pushResponse.status);
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: msg
		});
		return { status: "error", error: msg };
	}

	var syncId = pushResponse.data.sync_id;
	var addList = pushResponse.data.add || [];
	var removeList = pushResponse.data.remove || [];

	try {
		await applyChanges(addList, removeList, isApplyingRef);
	} catch (e) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Failed to apply changes: " + e.message
		});
		return { status: "error", error: e.message };
	}

	var ackResponse;
	try {
		ackResponse = await syncAck(config.serverUrl, config.password, config.slot, syncId, config.comment, config.clientId, config.browserName);
	} catch (e) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Ack failed: " + e.message
		});
		return { status: "error", error: e.message };
	}

	if (ackResponse.status === 401 || ackResponse.status === 403) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Authentication failed during ack",
			autoPaused: true
		});
		return { status: "auth_failed", error: "Authentication failed" };
	}

	if (ackResponse.status === 409 && ackResponse.data && ackResponse.data.error === "slot_in_use") {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Slot is in use by another client",
			autoPaused: true
		});
		return { status: "slot_in_use", error: "Slot is in use by another client" };
	}
    
	if (ackResponse.status === 423) {
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: "Slot is locked on the server",
			autoPaused: true
		});
		return { status: "slot_locked", error: "Slot is locked on the server" };
	}

	if (ackResponse.status !== 200) {
		var ackMsg = (ackResponse.data && ackResponse.data.error) || ("HTTP " + ackResponse.status);
		await setState({
			isSyncing: false,
			lastStatus: "error",
			lastError: ackMsg
		});
		return { status: "error", error: ackMsg };
	}

	await setState({
		isSyncing: false,
		lastStatus: "ok",
		lastError: null,
		lastSyncAt: Date.now(),
		autoPaused: false,
		pendingForce: false
	});
	return { status: "ok" };
}