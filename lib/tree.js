// Tree conversion between chrome.bookmarks format and the server format.
//
// Server format:
//   folder:  { title: string, children: [...] }
//   bookmark: { title: string, url: string, dateAdded: number|null }
//
// Root folders are matched by role, not by title:
//   bookmark_bar, other, mobile.
//
// Not every browser has all three root folders. For example, Edge has
// "Favorites bar" and "Other favorites" but no "Mobile bookmarks". Roles
// that are missing in the current browser are silently skipped during
// applyAdd and applyRemove.


const ROOT_ROLES_BY_INDEX = ["bookmark_bar", "other", "mobile"];


function rootRoleById(id, index) {
	// Prefer the well-known ids used by desktop Chrome and Edge.
	var byId = {
		"1": "bookmark_bar",
		"2": "other",
		"3": "mobile"
	};
	if (byId[id]) return byId[id];
	return ROOT_ROLES_BY_INDEX[index] || null;
}


function nodeToServer(node) {
	if (!node) return null;
	var title = node.title || "";
	if (node.url) {
		var result = { title: title, url: node.url };
		if (typeof node.dateAdded === "number") {
			result.dateAdded = node.dateAdded;
		}
		return result;
	}
	var children = [];
	if (Array.isArray(node.children)) {
		for (var i = 0; i < node.children.length; i++) {
			var child = nodeToServer(node.children[i]);
			if (child !== null) {
				children.push(child);
			}
		}
	}
	return { title: title, children: children };
}


export function buildServerTree(chromeTree) {
	var roots = [];
	if (!Array.isArray(chromeTree) || chromeTree.length === 0) {
		return roots;
	}
	var root = chromeTree[0];
	var children = Array.isArray(root.children) ? root.children : [];
	var byRole = {};
	for (var i = 0; i < children.length; i++) {
		var child = children[i];
		var role = rootRoleById(child.id, i);
		if (role) {
			byRole[role] = child;
		}
	}
	var order = ["bookmark_bar", "other", "mobile"];
	for (var j = 0; j < order.length; j++) {
		var roleName = order[j];
		var node = byRole[roleName];
		if (!node) continue;
		var converted = nodeToServer(node);
		if (converted && converted.children) {
			converted.title = roleName;
			roots.push(converted);
		}
	}
	return roots;
}


function findFolderByPath(parentId, path) {
	// path is an array of folder titles, e.g. ["Work", "Projects"].
	// Returns the folder id, or null.
	return new Promise(function (resolve) {
		if (path.length === 0) {
			resolve(parentId);
			return;
		}
		chrome.bookmarks.getChildren(parentId, function (children) {
			if (chrome.runtime.lastError) {
				resolve(null);
				return;
			}
			for (var i = 0; i < children.length; i++) {
				var child = children[i];
				if (!child.url && child.title === path[0]) {
					findFolderByPath(child.id, path.slice(1)).then(resolve);
					return;
				}
			}
			resolve(null);
		});
	});
}


function findRootIdByRole(role) {
	return new Promise(function (resolve) {
		chrome.bookmarks.getTree(function (tree) {
			if (!tree || tree.length === 0) {
				resolve(null);
				return;
			}
			var children = Array.isArray(tree[0].children) ? tree[0].children : [];
			for (var i = 0; i < children.length; i++) {
				if (rootRoleById(children[i].id, i) === role) {
					resolve(children[i].id);
					return;
				}
			}
			resolve(null);
		});
	});
}


function roleExists(role) {
	return findRootIdByRole(role).then(function (id) {
		return id !== null;
	});
}


function ensureFolderPath(role, folderPath) {
	// folderPath excludes the role; e.g. for ["bookmark_bar", "Work"] the
	// caller passes role = "bookmark_bar" and folderPath = ["Work"].
	return findRootIdByRole(role).then(function (rootId) {
		if (rootId === null) {
			throw new Error("Root folder not found for role: " + role);
		}
		return ensureChain(rootId, folderPath);
	});
}


function ensureChain(parentId, path) {
	return new Promise(function (resolve, reject) {
		if (path.length === 0) {
			resolve(parentId);
			return;
		}
		var name = path[0];
		chrome.bookmarks.getChildren(parentId, function (children) {
			if (chrome.runtime.lastError) {
				reject(new Error(chrome.runtime.lastError.message));
				return;
			}
			for (var i = 0; i < children.length; i++) {
				var child = children[i];
				if (!child.url && child.title === name) {
					ensureChain(child.id, path.slice(1)).then(resolve, reject);
					return;
				}
			}
			chrome.bookmarks.create({ parentId: parentId, title: name }, function (created) {
				if (chrome.runtime.lastError) {
					reject(new Error(chrome.runtime.lastError.message));
					return;
				}
				ensureChain(created.id, path.slice(1)).then(resolve, reject);
			});
		});
	});
}


function removeBookmarkByKey(role, folderPath, title, url) {
	return findRootIdByRole(role).then(function (rootId) {
		if (rootId === null) return false;
		return findFolderByPath(rootId, folderPath);
	}).then(function (parentId) {
		if (parentId === null) return false;
		return new Promise(function (resolve) {
			chrome.bookmarks.getChildren(parentId, function (children) {
				if (chrome.runtime.lastError) {
					resolve(false);
					return;
				}
				for (var i = 0; i < children.length; i++) {
					var child = children[i];
					if (child.url === url && child.title === title) {
						chrome.bookmarks.remove(child.id, function () {
							resolve(true);
						});
						return;
					}
				}
				resolve(false);
			});
		});
	});
}


export function applyAdd(entry) {
	// entry: { folder_path: [...], title, url }
	var folderPath = Array.isArray(entry.folder_path) ? entry.folder_path.slice() : [];
	if (folderPath.length === 0) {
		return Promise.resolve(null);
	}
	var role = folderPath[0];
	var inner = folderPath.slice(1);
	return roleExists(role).then(function (exists) {
		if (!exists) {
			// This browser does not have this root folder.
			// Silently skip; the server keeps it for other slots.
			return null;
		}
		return ensureFolderPath(role, inner).then(function (parentId) {
			return new Promise(function (resolve, reject) {
				chrome.bookmarks.create({
					parentId: parentId,
					title: entry.title,
					url: entry.url
				}, function (created) {
					if (chrome.runtime.lastError) {
						reject(new Error(chrome.runtime.lastError.message));
						return;
					}
					resolve(created);
				});
			});
		});
	});
}


export function applyRemove(entry) {
	var folderPath = Array.isArray(entry.folder_path) ? entry.folder_path.slice() : [];
	if (folderPath.length === 0) {
		return Promise.resolve(false);
	}
	var role = folderPath[0];
	var inner = folderPath.slice(1);
	return roleExists(role).then(function (exists) {
		if (!exists) return false;
		return removeBookmarkByKey(role, inner, entry.title, entry.url);
	});
}


export function findBookmarkByKey(entry) {
	// Used to verify that a bookmark exists before removing it.
	var folderPath = Array.isArray(entry.folder_path) ? entry.folder_path.slice() : [];
	if (folderPath.length === 0) return Promise.resolve(false);
	var role = folderPath[0];
	var inner = folderPath.slice(1);
	return findRootIdByRole(role).then(function (rootId) {
		if (rootId === null) return false;
		return findFolderByPath(rootId, inner);
	}).then(function (parentId) {
		if (parentId === false || parentId === null) return false;
		return new Promise(function (resolve) {
			chrome.bookmarks.getChildren(parentId, function (children) {
				if (chrome.runtime.lastError) {
					resolve(false);
					return;
				}
				for (var i = 0; i < children.length; i++) {
					var child = children[i];
					if (child.url === entry.url && child.title === entry.title) {
						resolve(true);
						return;
					}
				}
				resolve(false);
			});
		});
	});
}