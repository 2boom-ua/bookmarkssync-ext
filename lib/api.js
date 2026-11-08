// HTTP client for the bookmarks-sync server.

const REQUEST_TIMEOUT_MS = 30000;


function normalizeBaseUrl(url) {
	if (typeof url !== "string") return "";
	var trimmed = url.trim();
	if (trimmed === "") return "";
	if (trimmed.charAt(trimmed.length - 1) === "/") {
		trimmed = trimmed.slice(0, -1);
	}
	return trimmed;
}


function isValidServerUrl(url) {
	var normalized = normalizeBaseUrl(url);
	if (normalized === "") return false;
	try {
		var u = new URL(normalized);
		return u.protocol === "https:" || u.protocol === "http:";
	} catch (e) {
		return false;
	}
}


function fetchWithTimeout(url, options, timeoutMs) {
	var controller = new AbortController();
	var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
	return fetch(url, Object.assign({}, options, { signal: controller.signal }))
		.finally(function () { clearTimeout(timer); });
}


function buildHeaders(password, hasBody) {
	var headers = {};
	if (password) {
		headers["Authorization"] = "Bearer " + password;
	}
	if (hasBody) {
		headers["Content-Type"] = "application/json";
	}
	return headers;
}


async function parseResponse(response) {
	var data = {};
	try {
		data = await response.json();
	} catch (e) {
		data = {};
	}
	console.log("[api]", response.url, response.status, data);
	return { status: response.status, data: data };
}


export async function apiGet(baseUrl, path, password) {
	var url = normalizeBaseUrl(baseUrl) + path;
	var response = await fetchWithTimeout(url, {
		method: "GET",
		headers: buildHeaders(password, false)
	}, REQUEST_TIMEOUT_MS);
	return parseResponse(response);
}


export async function apiPost(baseUrl, path, password, body) {
	var url = normalizeBaseUrl(baseUrl) + path;
	var response = await fetchWithTimeout(url, {
		method: "POST",
		headers: buildHeaders(password, body !== undefined),
		body: body !== undefined ? JSON.stringify(body) : undefined
	}, REQUEST_TIMEOUT_MS);
	return parseResponse(response);
}


export async function checkAuth(baseUrl, password) {
	return apiGet(baseUrl, "/auth/status", password);
}


export async function syncPush(baseUrl, password, browser, tree, force) {
	return apiPost(baseUrl, "/sync", password, {
		browser: browser,
		tree: tree,
		force: !!force
	});
}


export async function syncAck(baseUrl, password, browser, syncId, comment, clientId, browserName) {
	var body = {
		browser: browser,
		sync_id: syncId,
		comment: comment || "",
		client_id: clientId || ""
	};
	if (browserName) {
		body.browser_name = browserName;
	}
	return apiPost(baseUrl, "/sync/ack", password, body);
}