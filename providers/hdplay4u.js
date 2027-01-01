function getStreams(tmdbId, mediaType, season, episode) {
    var BASE_URL = "https://hdplay4u.net";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var K_SEAL = "f7329be5140bfa12d1865b74cb5b39a310bf83344e86a977dce89065d549f926";
    var SHA256_K = new Int32Array([
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    var SHA_H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

    mediaType = String(mediaType || "").toLowerCase().trim();
    if (mediaType === "series" || mediaType === "show" || mediaType === "other") mediaType = "tv";

    function runAll(list, fn) {
        var results = new Array(list.length);
        var next = 0;
        var workers = [];
        var width = BLOCKING ? 1 : IS_SMART ? 4 : list.length;

        function worker() {
            var i = next;
            if (i >= list.length) return Promise.resolve();
            next += 1;
            return Promise.resolve()
                .then(function () { return fn(list[i]); })
                .then(function (r) { results[i] = r; }, function () { results[i] = null; })
                .then(worker);
        }

        while (workers.length < width && workers.length < list.length) workers.push(worker());
        return Promise.all(workers).then(function () { return results; });
    }

    function buildQuery() {
        if (mediaType !== "movie" && mediaType !== "tv") return null;
        var isSeries = mediaType === "tv";
        var id = String(tmdbId || "").trim();
        if (!/^tt\d+$/.test(id) && !/^\d+$/.test(id)) return null;
        if (isSeries && (season == null || episode == null)) return null;
        return { id: id, isSeries: isSeries };
    }

    function parseJson(text) {
        try {
            return JSON.parse(text);
        } catch (e) {
            return null;
        }
    }

    function fetchText(url, headers) {
        return Promise.resolve()
            .then(function () {
                return fetch(url, { headers: headers });
            })
            .then(function (response) {
                return response.ok ? response.text() : "";
            })
            .then(null, function () {
                return "";
            });
    }

    function fetchJson(url, headers) {
        return fetchText(url, headers).then(parseJson);
    }

    function pad(value) {
        var text = String(value);
        while (text.length < 2) {
            text = "0" + text;
        }
        return text;
    }

    function imdbIdOf(query) {
        if (/^tt\d+$/.test(query.id)) return Promise.resolve(query.id);
        var url = TMDB_API + "/" + (query.isSeries ? "tv" : "movie") + "/" + query.id +
            "/external_ids?api_key=" + encodeURIComponent(TMDB_KEY);
        return fetchJson(url, { "User-Agent": USER_AGENT }).then(function (data) {
            return (data && data.imdb_id) || null;
        });
    }

    function pageUrlOf(query, imdbId) {
        if (!query.isSeries) return BASE_URL + "/watch/" + imdbId;
        return BASE_URL + "/series/" + imdbId + "/s-" + pad(season) + "/ep-" + pad(episode);
    }

    function readState(html) {
        var marker = /window\.__PA_PLAY__\s*=\s*\{/.exec(html);
        if (!marker) return null;
        var start = marker.index + marker[0].length - 1;
        var depth = 0;
        var inString = false;
        var escaped = false;
        var i;
        for (i = start; i < html.length; i++) {
            var ch = html.charAt(i);
            if (inString) {
                if (escaped) escaped = false;
                else if (ch === "\\") escaped = true;
                else if (ch === "\"") inString = false;
            } else if (ch === "\"") {
                inString = true;
            } else if (ch === "{") {
                depth++;
            } else if (ch === "}") {
                depth--;
                if (depth === 0) return parseJson(html.slice(start, i + 1));
            }
        }
        return null;
    }

    function readPageXorKey(html) {
        var found = html.match(/window\.__PA_SEAL_KEY__\s*=\s*"([^"]+)"/);
        return found ? found[1] : null;
    }

    function decodeBase64(text) {
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var data = text.replace(/[\t\n\f\r ]/g, "");
        if (data.length % 4 === 0) data = data.replace(/={1,2}$/, "");
        if (data.length % 4 === 1 || /[^A-Za-z0-9+\/]/.test(data)) return null;
        var out = "";
        var acc = 0;
        var bits = 0;
        var i;
        for (i = 0; i < data.length; i++) {
            acc = (acc << 6) | alphabet.indexOf(data.charAt(i));
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out += String.fromCharCode((acc >> bits) & 255);
                acc = acc & ((1 << bits) - 1);
            }
        }
        return out;
    }

    function unseal(value, overrideKey) {
        if (typeof value !== "string") return "";
        if (value.substring(0, 4) !== "pa!~") return value;
        var key = overrideKey || "pa4u-stream-seal-v1";
        var base64 = value.substring(4).replace(/-/g, "+").replace(/_/g, "/");
        var binary = decodeBase64(base64 + "===".slice(0, (4 - base64.length % 4) % 4));
        if (binary === null) return "";
        var out = "";
        var i;
        for (i = 0; i < binary.length; i++) {
            out += String.fromCharCode(binary.charCodeAt(i) ^ key.charCodeAt(i % key.length));
        }
        return out;
    }

    function looksPlayableUrl(candidate) {
        if (typeof candidate !== "string" || candidate.length < 16) return false;
        if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(candidate)) return false;
        return !/[\x00-\x20\x7f-\uffff]/.test(candidate);
    }

    function withHlsHint(candidate) {
        if (!looksPlayableUrl(candidate)) return null;
        return candidate + (candidate.indexOf("?") < 0 ? "?type=.m3u8" : "&type=.m3u8");
    }

    function heightOf(stream) {
        var heights = (stream.qualities || []).map(function (quality) {
            var match = String(quality.label || quality.slug || "").match(/\d{3,4}/);
            return parseInt(quality.height, 10) || (match ? parseInt(match[0], 10) : 0);
        });
        var best = 0;
        var i;
        for (i = 0; i < heights.length; i++) {
            if (heights[i] > best) best = heights[i];
        }
        return best;
    }

    function labelOf(stream) {
        var names = (stream.languages || [])
            .map(function (language) { return language && language.name; })
            .filter(Boolean);
        if (names.length > 2) return "Hdplay4u \u2022 Multi-Dub";
        return names.length ? "Hdplay4u \u2022 " + names.join(" \u2022 ") : "Hdplay4u";
    }

    function collect(streams, pageKey) {
        return streams
            .filter(function (stream) { return stream && stream.m3u8_url; })
            .map(function (stream, index) {
                var decoded = unseal(stream.m3u8_url, pageKey);
                if (!looksPlayableUrl(decoded) && pageKey) decoded = unseal(stream.m3u8_url);
                return {
                    order: index,
                    height: heightOf(stream),
                    url: withHlsHint(decoded),
                    label: labelOf(stream)
                };
            });
    }

    function rank(candidates) {
        var seen = {};
        return candidates
            .filter(function (candidate) {
                if (candidate.height < 1080 || !candidate.url) return false;
                var key = "k" + candidate.url;
                if (seen[key]) return false;
                seen[key] = true;
                return true;
            })
            .sort(function (a, b) {
                return (b.height - a.height) || (a.order - b.order);
            });
    }

    function shaCompress(words, state) {
        var i;
        for (i = 16; i < 64; i++) {
            var w15 = words[i - 15];
            var w2 = words[i - 2];
            var s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
            var s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
            words[i] = (words[i - 16] + s0 + words[i - 7] + s1) | 0;
        }
        var a = state[0], b = state[1], c = state[2], d = state[3];
        var e = state[4], f = state[5], g = state[6], h = state[7];
        for (i = 0; i < 64; i++) {
            var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            var ch = (e & f) ^ (~e & g);
            var t1 = (h + S1 + ch + SHA256_K[i] + words[i]) | 0;
            var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            var maj = (a & b) ^ (a & c) ^ (b & c);
            var t2 = (S0 + maj) | 0;
            h = g; g = f; f = e; e = (d + t1) | 0;
            d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
        state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
        state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
        state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
    }

    function shaBytes(bytes) {
        var len = bytes.length;
        var total = ((len + 9 + 63) >> 6) << 6;
        var buf = new Uint8Array(total);
        var i, j;
        for (i = 0; i < len; i++) buf[i] = bytes[i];
        buf[len] = 0x80;
        var hi = Math.floor(len / 0x20000000);
        var lo = (len << 3) >>> 0;
        buf[total - 8] = (hi >>> 24) & 255; buf[total - 7] = (hi >>> 16) & 255;
        buf[total - 6] = (hi >>> 8) & 255; buf[total - 5] = hi & 255;
        buf[total - 4] = (lo >>> 24) & 255; buf[total - 3] = (lo >>> 16) & 255;
        buf[total - 2] = (lo >>> 8) & 255; buf[total - 1] = lo & 255;
        var words = new Int32Array(64);
        var state = new Int32Array(SHA_H0);
        for (var off = 0; off < total; off += 64) {
            for (j = 0; j < 16; j++) {
                words[j] = (buf[off + j * 4] << 24) | (buf[off + j * 4 + 1] << 16) | (buf[off + j * 4 + 2] << 8) | buf[off + j * 4 + 3];
            }
            shaCompress(words, state);
        }
        var out = [];
        for (i = 0; i < 8; i++) out.push((state[i] >>> 24) & 255, (state[i] >>> 16) & 255, (state[i] >>> 8) & 255, state[i] & 255);
        return out;
    }

    function asciiBytes(text) {
        var out = [];
        var i;
        text = String(text == null ? "" : text);
        for (i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 255);
        return out;
    }

    // Hashes salt + n for n = 0..limit. Rounds that only read the salt are done once, and a
    // wrong n is rejected after round 61, which already fixes the last word of the digest.
    function findNonce(salt, target, max) {
        var clean = String(target || "").toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(clean)) return -1;
        var wanted = [];
        var i, j, n;
        for (i = 0; i < 8; i++) wanted.push(parseInt(clean.substr(i * 8, 8), 16) | 0);
        var prefix = asciiBytes(salt);
        var limit = Math.max(0, Math.min(Number(max) || 0, 10000000));
        var fast = prefix.length + String(limit).length <= 55;

        function matches(number) {
            var d = shaBytes(prefix.concat(asciiBytes(String(number))));
            for (var k = 0; k < 8; k++) {
                if (((d[k * 4] << 24) | (d[k * 4 + 1] << 16) | (d[k * 4 + 2] << 8) | d[k * 4 + 3]) !== wanted[k]) return false;
            }
            return true;
        }

        if (!fast) {
            for (n = 0; n <= limit; n++) {
                if (matches(n)) return n;
            }
            return -1;
        }

        var p = prefix.length;
        var fixed = p >> 2;
        var block = new Uint8Array(64);
        for (i = 0; i < p; i++) block[i] = prefix[i];
        var words = new Int32Array(64);
        for (j = 0; j < 16; j++) {
            words[j] = (block[j * 4] << 24) | (block[j * 4 + 1] << 16) | (block[j * 4 + 2] << 8) | block[j * 4 + 3];
        }

        // Runs rounds from..to-1 on the eight words in v.
        function rounds(v, from, to) {
            var a = v[0], b = v[1], c = v[2], d = v[3], e = v[4], f = v[5], g = v[6], h = v[7];
            var k, t1, t2;
            for (k = from; k < to; k++) {
                t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) +
                    ((e & f) ^ (~e & g)) + SHA256_K[k] + words[k]) | 0;
                t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) +
                    ((a & b) ^ (a & c) ^ (b & c))) | 0;
                h = g; g = f; f = e; e = (d + t1) | 0;
                d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            v[0] = a; v[1] = b; v[2] = c; v[3] = d; v[4] = e; v[5] = f; v[6] = g; v[7] = h;
        }
        var mid = new Int32Array(SHA_H0);
        rounds(mid, 0, fixed);
        var v = new Int32Array(8);
        var last = (wanted[7] - SHA_H0[7]) | 0;

        var digits = [48];
        for (n = 0; n <= limit; n++) {
            var length = digits.length;
            for (i = 0; i < length; i++) block[p + i] = digits[i];
            block[p + length] = 0x80;
            var end = (p + length) >> 2;
            for (j = fixed; j <= end; j++) {
                words[j] = (block[j * 4] << 24) | (block[j * 4 + 1] << 16) | (block[j * 4 + 2] << 8) | block[j * 4 + 3];
            }
            words[15] = (p + length) * 8;
            for (i = 16; i < 61; i++) {
                var w15 = words[i - 15];
                var w2 = words[i - 2];
                words[i] = (words[i - 16] + (((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3)) +
                    words[i - 7] + (((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10))) | 0;
            }
            for (i = 0; i < 8; i++) v[i] = mid[i];
            rounds(v, fixed, 61);
            if (v[4] === last && matches(n)) return n;

            for (i = digits.length - 1; i >= 0 && digits[i] === 57; i--) digits[i] = 48;
            if (i < 0) digits.unshift(49);
            else digits[i]++;
        }
        return -1;
    }

    function unsealK(k) {
        if (!k || typeof k !== "object" || Number(k.v) !== 2 || !k.s || !k.c || !k.b) return null;
        var max = Number(k.m) > 0 ? Number(k.m) : 150000;
        var nonce = findNonce(k.s, k.c, max);
        if (nonce < 0) return null;
        var key = shaBytes(asciiBytes(String(k.s) + ":" + nonce + ":" + K_SEAL));
        var raw = decodeBase64(String(k.b));
        if (!raw) return null;
        var plain = "";
        var block, offset, i, stream, end;
        for (block = 0, offset = 0; offset < raw.length; block++, offset += 32) {
            stream = shaBytes(key.concat([(block >>> 24) & 255, (block >>> 16) & 255, (block >>> 8) & 255, block & 255]));
            end = Math.min(offset + 32, raw.length);
            for (i = offset; i < end; i++) plain += String.fromCharCode(raw.charCodeAt(i) ^ stream[i - offset]);
        }
        plain = plain.replace(/\0+$/, "");
        try { plain = decodeURIComponent(escape(plain)); } catch (e) { }
        try {
            var parsed = JSON.parse(plain);
            return Array.isArray(parsed) ? parsed : null;
        } catch (e) {
            return null;
        }
    }

    function applyPatches(root, patches) {
        if (!root || !Array.isArray(patches)) return root;
        var i, j;
        for (i = 0; i < patches.length; i++) {
            var entry = patches[i];
            if (!Array.isArray(entry) || entry.length !== 2) continue;
            var path = entry[0];
            if (!Array.isArray(path) || path.length < 2 || path[0] !== "p") continue;
            var target = root;
            for (j = 1; j < path.length - 1; j++) {
                var key = path[j];
                if (target == null) break;
                if (target[key] == null || typeof target[key] !== "object") {
                    target[key] = typeof path[j + 1] === "number" ? [] : {};
                }
                target = target[key];
            }
            if (target != null && typeof target === "object") target[path[path.length - 1]] = entry[1];
        }
        return root;
    }

    function unlockPlay(play) {
        if (play && typeof play === "object" && play.k && typeof play.k === "object") {
            var patches = unsealK(play.k);
            if (patches) applyPatches(play, patches);
        }
        return play;
    }

    function load(query, imdbId) {
        if (!imdbId) return [];
        return fetchText(pageUrlOf(query, imdbId), {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "Referer": BASE_URL + "/"
        })
            .then(function (html) {
                var state = html && readState(html);
                if (state) unlockPlay(state);
                if (!state || !state.ok || !Array.isArray(state.streams)) return [];
                return rank(collect(state.streams, readPageXorKey(html))).map(toStream);
            });
    }

    function buildSortTag(rank) {
        var bits = Math.max(0, 3 - rank).toString(2);
        while (bits.length < 20) bits = "0" + bits;
        return bits.replace(/./g, function (b) { return b === "1" ? "\uFEFF" : "\u200B"; });
    }

    function toStream(candidate) {
        var label = (IS_SMART || (IS_TV && mediaType === "tv") ? "" : buildSortTag(candidate.height >= 2160 ? 3 : candidate.height >= 1440 ? 2 : 1)) + candidate.label;
        return {
            name: label,
            title: label,
            url: candidate.url,
            quality: candidate.height + "p",
            type: "hls",
            headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Origin": BASE_URL }
        };
    }

    try {
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        return imdbIdOf(query)
            .then(function (imdbId) {
                return load(query, imdbId);
            })
            .then(null, function () {
                return [];
            });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
