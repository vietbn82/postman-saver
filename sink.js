/**
 * Postman capture sink.
 *
 * Listens on http://127.0.0.1:<port>/save and writes each captured
 * request/response pair to disk. Output directory and file-name formats
 * come from config.json (override path with CONFIG=<file>).
 *
 * Run: node sink.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
    port: 3777,
    outputDir: path.join(__dirname, 'data', '{collection}').replace(/\\/g, '/'),
    requestFile: '{timestamp}_{folder}_{request}_Request.json',
    responseFile: '{timestamp}_{folder}_{request}_Response.json',
    timestampFormat: 'YYYYMMDD_HHmmss',
    timezone: 'local',
    folderSeparator: '-',
    maxBodyMB: 32,
    pretty: true
};

const CONFIG_PATH = process.env.CONFIG || path.join(__dirname, 'config.json');

function loadConfig() {
    let fileConfig = {};
    try {
        fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    } catch (err) {
        if (err.code === 'ENOENT') {
            console.warn(`[warn] ${CONFIG_PATH} not found - using defaults`);
        } else {
            throw new Error(`bad config ${CONFIG_PATH}: ${err.message}`);
        }
    }
    return Object.assign({}, DEFAULTS, fileConfig);
}

const config = loadConfig();
const PORT = Number(process.env.PORT || config.port);
const MAX_BODY_BYTES = Number(config.maxBodyMB) * 1024 * 1024;

// --- naming ----------------------------------------------------------------

/** Strip anything unsafe or illegal in a Windows path segment. */
function sanitizeSegment(value, fallback) {
    const cleaned = String(value == null ? '' : value)
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^[._]+|[._]+$/g, '')
        .slice(0, 80);
    return cleaned || fallback;
}

function formatTimestamp(date, pattern, timezone) {
    const utc = String(timezone).toLowerCase() === 'utc';
    const p = (n, w) => String(n).padStart(w || 2, '0');
    const map = {
        YYYY: utc ? date.getUTCFullYear() : date.getFullYear(),
        MM: p((utc ? date.getUTCMonth() : date.getMonth()) + 1),
        DD: p(utc ? date.getUTCDate() : date.getDate()),
        HH: p(utc ? date.getUTCHours() : date.getHours()),
        mm: p(utc ? date.getUTCMinutes() : date.getMinutes()),
        ss: p(utc ? date.getUTCSeconds() : date.getSeconds()),
        SSS: p(utc ? date.getUTCMilliseconds() : date.getMilliseconds(), 3)
    };
    // SSS before ss, YYYY before any shorter token.
    return String(pattern).replace(/YYYY|SSS|MM|DD|HH|mm|ss/g, t => map[t]);
}

/** Replace {token} placeholders; unknown tokens are left as-is. */
function render(template, tokens) {
    return String(template).replace(/\{(\w+)\}/g, (m, key) =>
        Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : m
    );
}

/** Tidy separators left behind by empty tokens (e.g. no folder). */
function tidy(name) {
    return name
        .replace(/_{2,}/g, '_')
        .replace(/-{2,}/g, '-')
        .replace(/^[_\-.]+/, '');
}

function buildTokens(payload) {
    const captured = new Date(payload.capturedAt);
    const date = Number.isNaN(captured.getTime()) ? new Date() : captured;
    const folders = Array.isArray(payload.folders)
        ? payload.folders
        : payload.folder
            ? [payload.folder]
            : [];

    return {
        timestamp: formatTimestamp(date, config.timestampFormat, config.timezone),
        collection: sanitizeSegment(payload.collectionName, 'UnknownCollection'),
        folder: folders.map(f => sanitizeSegment(f, '')).filter(Boolean).join(config.folderSeparator),
        request: sanitizeSegment(payload.requestName, 'UnnamedRequest'),
        method: sanitizeSegment(payload.request && payload.request.method, 'NA'),
        code: sanitizeSegment(payload.response && payload.response.code, 'NA')
    };
}

/** Append -2, -3, ... before the extension when a name already exists. */
function uniquePath(dir, fileName) {
    const ext = path.extname(fileName);
    const base = fileName.slice(0, fileName.length - ext.length);
    let candidate = path.join(dir, fileName);
    let n = 2;
    while (fs.existsSync(candidate)) {
        candidate = path.join(dir, `${base}-${n}${ext}`);
        n += 1;
    }
    return candidate;
}

// --- writing ---------------------------------------------------------------

function save(payload) {
    const tokens = buildTokens(payload);
    const dir = path.resolve(render(config.outputDir, tokens));
    fs.mkdirSync(dir, { recursive: true });

    const meta = {
        capturedAt: payload.capturedAt,
        collection: payload.collectionName,
        folders: payload.folders,
        requestName: payload.requestName
    };
    const space = config.pretty ? 2 : 0;
    const written = {};

    if (config.requestFile) {
        const file = uniquePath(dir, tidy(render(config.requestFile, tokens)));
        fs.writeFileSync(file, JSON.stringify({ ...meta, request: payload.request }, null, space), 'utf8');
        written.requestFile = file;
    }
    if (config.responseFile) {
        const file = uniquePath(dir, tidy(render(config.responseFile, tokens)));
        fs.writeFileSync(file, JSON.stringify({ ...meta, response: payload.response }, null, space), 'utf8');
        written.responseFile = file;
    }
    return written;
}

// --- server ----------------------------------------------------------------

const server = http.createServer((req, res) => {
    const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
    };

    if (req.method === 'GET' && req.url === '/health') {
        return send(200, { ok: true, config: CONFIG_PATH, outputDir: config.outputDir });
    }
    if (req.method !== 'POST' || !req.url.startsWith('/save')) {
        return send(404, { ok: false, error: 'POST /save' });
    }

    let raw = '';
    let size = 0;
    let aborted = false;

    req.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
            aborted = true;
            send(413, { ok: false, error: 'payload too large' });
            req.destroy();
            return;
        }
        raw += chunk;
    });

    req.on('end', () => {
        if (aborted) return;
        try {
            const written = save(JSON.parse(raw));
            console.log('saved', Object.values(written).map(f => path.basename(f)).join(' + '));
            send(200, Object.assign({ ok: true }, written));
        } catch (err) {
            console.error('save failed:', err.message);
            send(400, { ok: false, error: err.message });
        }
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`postman sink listening on http://127.0.0.1:${PORT}`);
    console.log(`config     ${CONFIG_PATH}`);
    console.log(`outputDir  ${config.outputDir}`);
    console.log(`request    ${config.requestFile || '(disabled)'}`);
    console.log(`response   ${config.responseFile || '(disabled)'}`);
});
