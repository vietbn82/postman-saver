// ---------------------------------------------------------------------------
// Postman "Post-response" script.
//
// Paste into: Collection -> Scripts -> Post-response  (applies to every request)
// Requires sink.js running:  node sink.js
// ---------------------------------------------------------------------------

const SINK_URL = 'http://127.0.0.1:3777/save';

// pm.execution.location is ["Collection", "Folder", "Subfolder", "Request"]
// on Postman v11+. Fall back to variables / request name on older versions.
function resolveLocation() {
    let parts = [];
    try {
        if (pm.execution && pm.execution.location) {
            parts = Array.prototype.slice.call(pm.execution.location);
        }
    } catch (e) {
        parts = [];
    }

    if (parts.length >= 2) {
        return {
            collectionName: parts[0],
            folders: parts.slice(1, -1),
            requestName: parts[parts.length - 1]
        };
    }

    return {
        collectionName: pm.collectionVariables.get('collectionName') || 'UnknownCollection',
        folders: [],
        requestName: pm.info.requestName
    };
}

function parseBody(text) {
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch (e) {
        return text;
    }
}

const location = resolveLocation();

const payload = {
    capturedAt: new Date().toISOString(),
    collectionName: location.collectionName,
    folders: location.folders,
    requestName: location.requestName,
    request: {
        method: pm.request.method,
        url: pm.request.url.toString(),
        headers: pm.request.headers.toObject(),
        body: pm.request.body ? parseBody(pm.request.body.toString()) : null
    },
    response: {
        code: pm.response.code,
        status: pm.response.status,
        responseTimeMs: pm.response.responseTime,
        headers: pm.response.headers.toObject(),
        body: parseBody(pm.response.text())
    }
};

pm.sendRequest({
    url: SINK_URL,
    method: 'POST',
    header: { 'Content-Type': 'application/json' },
    body: { mode: 'raw', raw: JSON.stringify(payload) }
}, function (err, res) {
    if (err) {
        console.error('[saver] sink unreachable:', err.message);
    } else if (res.code !== 200) {
        console.error('[saver] sink error', res.code, res.text());
    } else {
        console.log('[saver]', res.json().responseFile);
    }
});
