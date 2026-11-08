// Detect the current browser from the user agent and browser-specific APIs.

export async function detectBrowser() {
	var ua = navigator.userAgent || "";

	if (ua.indexOf("Edg/") !== -1) return "edge";
	if (ua.indexOf("OPR/") !== -1 || ua.indexOf("Opera") !== -1) return "opera";
	if (ua.indexOf("Vivaldi") !== -1) return "vivaldi";
	if (ua.indexOf("YaBrowser") !== -1) return "yandex";
	if (ua.indexOf("SamsungBrowser") !== -1) return "samsung";
	if (ua.indexOf("Arc") !== -1) return "arc";
	if (ua.indexOf("Firefox") !== -1) return "firefox";
	if (ua.indexOf("Chromium") !== -1) return "chromium";

	if (navigator.brave && typeof navigator.brave.isBrave === "function") {
		try {
			var brave = await navigator.brave.isBrave();
			if (brave) return "brave";
		} catch (e) {}
	}

	if (ua.indexOf("Chrome/") !== -1) return "chrome";

	return "other";
}