function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "HdHub4u";
    var BASE_URL = "https://new19.hdhub4u.cl";
    var CNFG_URL = "https://cdn.eclipsia.dpdns.org/config.json";
    var TMDB_API = "https://api.themoviedb.org/3";
    var SRCH_URL = "https://search.pingora.fyi";
    var HBC_BASE = "https://hubcloud.mov";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var HEADERS = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"
    };
    var runtimeMinutes = null;

    mediaType = String(mediaType || "").toLowerCase().trim();
    if (mediaType === "series" || mediaType === "show" || mediaType === "other") mediaType = "tv";

    function request(url, options) {
        return Promise.resolve().then(function () {
            return fetch(url, options);
        }).then(null, function () {
            return null;
        });
    }

    function getText(url, headers) {
        var options = { skipSizeCheck: true, redirect: "follow" };
        if (headers) options.headers = headers;
        return request(url, options).then(function (res) {
            return res ? res.text() : null;
        }).then(null, function () {
            return null;
        });
    }

    function runAll(list, fn) {
        if (!IS_TV) {
            return Promise.all(list.map(function (item) {
                return Promise.resolve().then(function () { return fn(item); }).then(null, function () { return null; });
            }));
        }
        var results = [];
        return list.reduce(function (chain, item) {
            return chain
                .then(function () { return fn(item); })
                .then(function (r) { results.push(r); }, function () { results.push(null); });
        }, Promise.resolve()).then(function () { return results; });
    }

    function guard(task, fallback) {
        try {
            return task();
        } catch (e) {
            return fallback(e);
        }
    }

    function attempt(task) {
        return Promise.resolve().then(task).then(null, function () {
            return [];
        });
    }

    function extend(target, source) {
        var keys = Object.keys(source || {});
        for (var i = 0; i < keys.length; i++) target[keys[i]] = source[keys[i]];
        return target;
    }

    function flatten(lists) {
        var out = [];
        for (var i = 0; i < lists.length; i++) out = out.concat(lists[i] || []);
        return out;
    }

    function unique(list) {
        var seen = Object.create(null);
        return list.filter(function (item) {
            if (seen[item]) return false;
            seen[item] = true;
            return true;
        });
    }

    function sortStable(list, compare) {
        var slots = list.map(function (item, index) {
            return { item: item, index: index };
        });
        slots.sort(function (a, b) {
            return compare(a.item, b.item) || a.index - b.index;
        });
        return slots.map(function (slot) {
            return slot.item;
        });
    }

    function buildQuery(tmdbId, mediaType, season, episode) {
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (mediaType !== "movie" && mediaType !== "tv") return null;
        if (mediaType === "tv" && (season == null || episode == null)) return null;
        return { tmdbId: tmdbId, mediaType: mediaType, season: season, episode: episode };
    }

    function pickBaseUrl(value) {
        var candidate = value;
        if (candidate && typeof candidate === "object") {
            candidate = candidate.base_url || candidate.baseUrl || candidate.url;
        }
        if (typeof candidate !== "string" || !/^https?:\/\/[^\/\s]+/i.test(candidate)) return null;
        return candidate.replace(/\/+$/, "");
    }

    function fetchBaseUrl() {
        return getText(CNFG_URL, { "User-Agent": HEADERS["User-Agent"], "Accept": "application/json" }).then(function (text) {
            if (text === null) return null;
            var data;
            try {
                data = JSON.parse(text);
            } catch (error) {
                return null;
            }
            if (!data || typeof data !== "object") return null;
            var keys = Object.keys(data);
            for (var i = 0; i < keys.length; i++) {
                if (keys[i].toLowerCase().replace(/[^a-z0-9]+/g, "").indexOf("hdhub4u") === -1) continue;
                var base = pickBaseUrl(data[keys[i]]);
                if (base) return base;
            }
            return null;
        });
    }

    function resolveSettings() {
        var s = (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) || {};

        function cap(key, def) {
            var raw = s[key];
            if (raw === undefined || raw === null || raw === "") return def;
            if (raw === "unlimited") return Infinity;
            var n = parseInt(raw, 10);
            return (isNaN(n) || n <= 0) ? def : n;
        }

        return {
            sortBySize: s.sortBySize === true,
            enable4K: s.enable4K !== false,
            enable1080p: s.enable1080p !== false,
            max4K: cap("max4K", Infinity),
            max1080p: cap("max1080p", Infinity)
        };
    }

    function resWeight(quality) {
        var q = (quality || "").toUpperCase();
        if (q === "4K" || q === "2160P") return 5;
        if (q === "1440P") return 4;
        if (q === "1080P") return 3;
        if (q === "720P") return 2;
        if (q === "480P") return 1;
        return 0;
    }

    function getInvertedSortTag(score, maxScore) {
        var val = Math.max(0, parseInt(score, 10) || 0);
        var bin = Math.max(0, maxScore - val).toString(2);
        while (bin.length < 20) bin = "0" + bin;
        var chars = [];
        for (var i = 0; i < bin.length; i++) {
            chars.push(bin.charAt(i) === "1" ? "\uFEFF" : "\u200B");
        }
        return chars.join("");
    }

    function applySettings(streams, settings) {
        streams = streams.filter(function (s) {
            if (s._resolution === "2160p" && !settings.enable4K) return false;
            if (s._resolution === "1080p" && !settings.enable1080p) return false;
            return true;
        });

        streams = sortStable(streams, function (a, b) {
            var d = 0;
            if (!settings.sortBySize) d = resWeight(b._resolution) - resWeight(a._resolution);
            if (d === 0) d = (b._bytes || 0) - (a._bytes || 0);
            return d;
        });

        var resCounts = {};
        streams = streams.filter(function (s) {
            var res = s._resolution || "";
            var limit = res === "2160p" ? settings.max4K : res === "1080p" ? settings.max1080p : Infinity;
            if (limit === Infinity) return true;
            resCounts[res] = (resCounts[res] || 0) + 1;
            return resCounts[res] <= limit;
        });

        var total = streams.length;
        return streams.map(function (s, i) {
            var tag = !(IS_TV && mediaType === "tv") ? getInvertedSortTag(total - i, total + 1) : "";
            return {
                name: tag + s.name,
                title: tag + s.title,
                url: s.url,
                quality: s.quality,
                headers: s.headers
            };
        });
    }

    function originOf(url) {
        var m = /^(https?:\/\/[^\/]+)/.exec(url || "");
        return m ? m[1] : "";
    }

    function hostnameOf(url) {
        var m = /^https?:\/\/([^\/:?#]+)/i.exec(url || "");
        return m ? m[1].toLowerCase() : "";
    }

    function parseResolutionValue(str) {
        var m = /(\d{3,4})[pP]/.exec(str || "");
        return m ? parseInt(m[1], 10) : 2160;
    }

    function resolutionLabel(pixels) {
        return pixels >= 2160 ? "2160p" : "1080p";
    }

    function parseSizeToBytes(sizeStr) {
        var m = /([\d.]+)\s*(GB|MB|KB)/i.exec(sizeStr || "");
        if (!m) return 0;
        var val = parseFloat(m[1]);
        var unit = m[2].toUpperCase();
        if (unit === "GB") return val * Math.pow(1024, 3);
        if (unit === "MB") return val * Math.pow(1024, 2);
        return val * 1024;
    }

    function formatFileSize(bytes) {
        if (!bytes) return "";
        var k = 1024;
        var units = ["Bytes", "KB", "MB", "GB", "TB"];
        var i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + units[i];
    }

    function formatBitrate(bytes, minutes) {
        if (!bytes || !minutes) return "";
        return ((bytes * 8) / (minutes * 60) / 1000000).toFixed(1) + " Mbps";
    }

    function passesMinSizeCheck(bytes) {
        return true;
    }

    function composeStreamMeta(displayTitle, qualityStr, headerText, serverLabel, sizeStr, sizeBytes) {
        var src = (headerText + " " + (displayTitle || "")).toLowerCase();
        return enrichMetadata(src, qualityStr, serverLabel, sizeStr, sizeBytes);
    }

    function enrichMetadata(src, qualityStr, serverLabel, sizeStr, sizeBytes) {
        var bullet = " \u2022 ";

        var R51 = "5[.\\s]?1";
        var R71 = "7[.\\s]?1";
        var AUDIO_TABLE = [
            [new RegExp("ddp.?" + R51 + ".*truehd.*" + R71 + "|truehd.*" + R71 + ".*ddp.?" + R51, "i"), "DDP 5.1 + TrueHD 7.1"],
            [new RegExp("ddp.?" + R51 + ".*ddp.?" + R71 + "|ddp.?" + R71 + ".*ddp.?" + R51, "i"), "DDP 5.1 + DDP 7.1"],
            [new RegExp("ddp.?" + R51 + ".*aac.?" + R71 + "|aac.?" + R71 + ".*ddp.?" + R51, "i"), "DDP 5.1 + AAC 7.1"],
            [new RegExp("ddp.?" + R51, "i"), "DDP 5.1"],
            [/truehd/i, "TrueHD 7.1"],
            [new RegExp("aac.*" + R71 + "|" + R71 + ".*aac", "i"), "AAC 7.1"],
            [/aac/i, "AAC 5.1"]
        ];
        var LANG_PATTERNS = [
            [/\b(?:english|eng)\b/i, "English"],
            [/\bhindi\b/i, "Hindi"],
            [/\btamil\b/i, "Tamil"],
            [/\btelugu\b/i, "Telugu"],
            [/\bmalayalam\b/i, "Malayalam"],
            [/\bkannada\b/i, "Kannada"],
            [/\b(?:bengali|bangla)\b/i, "Bengali"],
            [/\bpunjabi\b/i, "Punjabi"],
            [/\bmarathi\b/i, "Marathi"]
        ];

        var langParts = [];
        for (var i = 0; i < LANG_PATTERNS.length; i++) {
            if (LANG_PATTERNS[i][0].test(src)) langParts.push(LANG_PATTERNS[i][1]);
        }
        var audioChannels = langParts.length > 2 ? "Multi Audio" : langParts.length === 2 ? "Dual Audio" : "";

        var source = "WEB-DL";
        var isRemux = false;
        if (/\bremux\b/i.test(src)) {
            source = "Blu-ray";
            isRemux = true;
        } else if (/\bblu[-\s]?ray\b/i.test(src)) {
            source = "Blu-ray";
        } else if (/\b(?:webrip|hdrip)\b/i.test(src)) {
            source = "WEB-Rip";
        }

        var isImax = /\bimax\b/i.test(src);
        var bit10Tag = /\b10[\s-]?bit\b/i.test(src) ? "10Bit" : "";
        var dvTag = /\b(?:dv|dolby[\s-]?vision)\b/i.test(src) ? "DV" : "";

        var hdrTag = "";
        if (/\b(?:hdr10\+|hdr10p)\b/i.test(src)) hdrTag = "HDR10+";
        else if (/\bhdr10\b/i.test(src)) hdrTag = "HDR10";
        else if (/\bhdr\b/i.test(src)) hdrTag = "HDR";
        else if (/\bsdr\b/i.test(src)) hdrTag = "SDR";

        var codec = /\b(?:hevc|x265|h\.?265)\b/i.test(src) ? "H.265" : "H.264";

        var audio = "";
        for (var j = 0; j < AUDIO_TABLE.length; j++) {
            if (AUDIO_TABLE[j][0].test(src)) {
                audio = AUDIO_TABLE[j][1];
                break;
            }
        }
        if (/\batmos\b/i.test(src)) audio = audio ? audio + " Atmos" : "Atmos";

        var title = [PROVIDER, qualityStr, sizeStr].filter(Boolean).join(bullet);

        var langLine = langParts.length
            ? [String(qualityStr || "").toUpperCase()].concat(langParts).filter(Boolean).join(bullet)
            : "";
        var sourceLine = [
            source,
            isRemux && "REMUX",
            isImax && "IMAX",
            serverLabel,
            formatBitrate(sizeBytes, runtimeMinutes)
        ].filter(Boolean).join(bullet);
        var techLine = [bit10Tag, dvTag, hdrTag, codec, audio, audioChannels].filter(Boolean).join(bullet);

        return {
            title: title,
            quality: [langLine, sourceLine, techLine].filter(Boolean).join("\n")
        };
    }

    function decodeBase64(value) {
        var input = (value || "").replace(/[^A-Za-z0-9+\/=]/g, "");
        if (input.length % 4 === 0) input = input.replace(/==?$/, "");
        if (input.length % 4 === 1 || /[^A-Za-z0-9+\/]/.test(input)) throw new Error("base64");
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var out = "";
        var buffer = 0;
        var bits = 0;
        for (var i = 0; i < input.length; i++) {
            buffer = (buffer << 6) | alphabet.indexOf(input.charAt(i));
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out += String.fromCharCode((buffer >> bits) & 255);
                buffer &= (1 << bits) - 1;
            }
        }
        return out;
    }

    function applyRot13(value) {
        return (value || "").replace(/[a-zA-Z]/g, function (c) {
            var base = c <= "Z" ? 65 : 97;
            return String.fromCharCode((c.charCodeAt(0) - base + 13) % 26 + base);
        });
    }

    function decodeEntities(text) {
        return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));/g, function (all, dec, hex, name) {
            if (name) {
                return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0" }[name];
            }
            var code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
            return code > 0 && code < 65536 ? String.fromCharCode(code) : all;
        });
    }

    function parseAttributes(source) {
        var attrs = Object.create(null);
        var re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
        var m;
        while ((m = re.exec(source)) !== null) {
            var name = m[1].toLowerCase();
            if (name in attrs) continue;
            var value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : "";
            attrs[name] = decodeEntities(value);
        }
        return attrs;
    }

    function parseHtml(html) {
        var root = { tag: "#root", attrs: Object.create(null), parent: null, parts: [] };
        var all = [];
        var stack = [root];
        var voids = " area base br col embed hr img input link meta param source track wbr ";
        var re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<[^>]*>|[^<]+|</g;
        var m;
        while ((m = re.exec(String(html || ""))) !== null) {
            var top = stack[stack.length - 1];
            if (m[2] === undefined) {
                if (m[0].charAt(0) !== "<" || m[0] === "<") top.parts.push(decodeEntities(m[0]));
                continue;
            }
            var tag = m[2].toLowerCase();
            if (m[1] === "/") {
                for (var i = stack.length - 1; i > 0; i--) {
                    if (stack[i].tag === tag) {
                        stack.length = i;
                        break;
                    }
                }
                continue;
            }
            var el = { tag: tag, attrs: parseAttributes(m[3]), parent: top, parts: [] };
            top.parts.push(el);
            all.push(el);
            if (voids.indexOf(" " + tag + " ") >= 0) continue;
            if (tag === "script" || tag === "style") {
                var close = String(html).toLowerCase().indexOf("</" + tag, re.lastIndex);
                if (close < 0) {
                    re.lastIndex = String(html).length;
                } else {
                    var end = String(html).indexOf(">", close);
                    re.lastIndex = end < 0 ? String(html).length : end + 1;
                }
                continue;
            }
            stack.push(el);
        }
        return { root: root, all: all };
    }

    function textOf(node) {
        var out = "";
        for (var i = 0; i < node.parts.length; i++) {
            var part = node.parts[i];
            out += typeof part === "string" ? part : textOf(part);
        }
        return out;
    }

    function hasClass(el, name) {
        return (" " + (el.attrs["class"] || "").replace(/\s+/g, " ") + " ").indexOf(" " + name + " ") >= 0;
    }

    function inside(el, test) {
        for (var p = el.parent; p; p = p.parent) {
            if (test(p)) return true;
        }
        return false;
    }

    function select(doc, test) {
        return doc.all.filter(test);
    }

    function isTag(name) {
        return function (el) {
            return el.tag === name;
        };
    }

    function anchorsUnder(doc, test) {
        return select(doc, function (el) {
            return el.tag === "a" && inside(el, test);
        });
    }

    function hrefOf(el) {
        return el.attrs.href || "";
    }

    function bodyText(text) {
        var doc = parseHtml(text);
        var bodies = select(doc, isTag("body"));
        if (bodies.length) return textOf(bodies[0]).trim();
        var out = "";
        for (var i = 0; i < doc.root.parts.length; i++) {
            var part = doc.root.parts[i];
            if (typeof part === "string") out += part;
            else if (part.tag !== "head") out += textOf(part);
        }
        return out.trim();
    }

    function parseRedirect(html) {
        return guard(function () {
            var regex = /s\('o','([A-Za-z0-9+\/=]+)'|ck\('_wp_http_\d+','([^']+)'/g;
            var combined = "";
            var m;
            while ((m = regex.exec(html)) !== null) combined += m[1] || m[2] || "";

            var payload = JSON.parse(decodeBase64(applyRot13(decodeBase64(decodeBase64(combined)))));
            return {
                encodedUrl: decodeBase64(payload.o || "").trim(),
                data: (payload.data || "").trim(),
                wpHttp: (payload.blog_url || payload.l || "").trim()
            };
        }, function () {
            return null;
        });
    }

    function resolveRedirectTarget(url) {
        return getText(url, HEADERS).then(function (html) {
            if (html === null) return url;
            var info = parseRedirect(html);
            if (!info) return url;
            if (!info.wpHttp || !info.data) return info.encodedUrl || url;

            var follow = getText(info.wpHttp + "?re=" + info.data);
            if (info.encodedUrl.length) return info.encodedUrl;
            return follow.then(function (text) {
                return text === null ? url : bodyText(text);
            });
        });
    }

    function hubCloudHref(currentUrl, baseUrl) {
        if (currentUrl.indexOf("hubcloud.php") >= 0) return Promise.resolve(currentUrl);
        return getText(currentUrl, HEADERS).then(function (html) {
            if (html === null) return "";
            var found = select(parseHtml(html), function (el) {
                return el.attrs.id === "download";
            });
            var raw = found.length ? hrefOf(found[0]) : "";
            if (!raw) {
                var varMatch = /var\s+url\s*=\s*['"]([^'"]+)['"]/i.exec(html);
                if (varMatch) raw = varMatch[1];
            }
            if (!raw) {
                var phpMatch = /href\s*=\s*['"]([^'"]*hubcloud\.php[^'"]*)['"]/i.exec(html);
                if (phpMatch) raw = phpMatch[1].replace(/&amp;/g, "&");
            }
            if (!raw) return currentUrl;
            return raw.toLowerCase().indexOf("http") === 0
                ? raw
                : baseUrl.replace(/\/+$/, "") + "/" + raw.replace(/^\/+/, "");
        });
    }

    function normalizePixeldrain(link) {
        if (/pixeldrain\.[a-z0-9.-]+\/u\//i.test(link)) {
            var pdId = link.split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").pop();
            if (pdId) return "https://pixeldrain.com/api/file/" + pdId;
        }
        return link;
    }

    function isWorkingDirectUrl(url) {
        if (!url || !/^https?:\/\//i.test(url)) return false;
        var lower = url.toLowerCase();
        // Reject dead/unsupported hosts, ads, archives, and unresolved wrapper pages
        if (/telegram|t\.me|whatsapp|discord|facebook|twitter|instagram|youtube|reddit|javascript:/i.test(lower)) return false;
        if (/mega\.nz|mega\.co(?!\.nz\/cs\/g)|gofile\.io\/d\/|buzzheavier|bzzhr\.co|vikingfile|mediafire|1fichier|terabox|dropbox|streamtape|doodstream|mixdrop|filepress|gdtot/i.test(lower)) return false;
        if (/hubcloud\.php|hubdrive\.|hblinks\.|abhilinks\.|thenaukriadda\.|driveseed\.|search-recover\.php|href\.li|bit\.ly|tinyurl/i.test(lower)) return false;
        if (/\/(?:login|dmca|contact|about|privacy|category|tag)\b/i.test(lower)) return false;
        if (/\.(zip|rar|7z|tar|gz)(?:$|\?)/i.test(lower)) return false;
        if (/vcloud\.[a-z0-9.-]+\/[a-z0-9_-]+(?:$|\?)/i.test(lower) && !/\.(mkv|mp4|m3u8|mpd|webm)(?:$|\?)/i.test(lower)) return false;
        // Allow known working CDN/direct hosts or direct video file extensions
        if (/(r2\.cloudflarestorage\.com|\.r2\.dev|\.workers\.dev|fsl-buckets\.life|fsl-cdn|fslv2|googleusercontent\.com|pixeldrain\.[a-z]+\/api\/file\/|bt7\.api\.mega\.co\.nz\/cs\/g|\.gofile\.io\/download\/|cdn\.video-gen|pub-[a-z0-9]+\.r2\.dev)/i.test(lower)) return true;
        if (/\.(mkv|mp4|m3u8|mpd|webm)(?:$|\?)/i.test(lower)) return true;
        return false;
    }

    function tiB64UrlToBytes(str) {
        var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4) s += "=";
        var bin = atob(s);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function tiDecryptName(attrB64, keyB64) {
        if (!attrB64 || !keyB64) return "";
        try {
            var nc = null;
            try { nc = require("crypto"); } catch (_) { nc = null; }
            if (!nc || typeof nc.createDecipheriv !== "function") return "";
            var rawKeyStr = String(keyB64).split(":").pop();
            var attrBytes = tiB64UrlToBytes(attrB64);
            var keyBytes = tiB64UrlToBytes(rawKeyStr);
            if (!attrBytes.length || attrBytes.length % 16 !== 0 || keyBytes.length < 16) return "";
            var aesKey = new Uint8Array(16);
            if (keyBytes.length >= 32) {
                for (var i = 0; i < 16; i++) aesKey[i] = keyBytes[i] ^ keyBytes[i + 16];
            } else {
                aesKey.set(keyBytes.slice(0, 16));
            }
            var decipher = nc.createDecipheriv("aes-128-cbc", aesKey, new Uint8Array(16));
            decipher.setAutoPadding(false);
            var p1 = decipher.update(attrBytes);
            var p2 = decipher.final();
            var plain = new Uint8Array(p1.length + p2.length);
            plain.set(p1, 0);
            plain.set(p2, p1.length);
            var end = plain.length;
            while (end > 0 && plain[end - 1] === 0) end--;
            var txt = "";
            for (var j = 0; j < end; j++) txt += String.fromCharCode(plain[j]);
            if (typeof TextDecoder !== "undefined") {
                try { txt = new TextDecoder("utf-8").decode(plain.subarray(0, end)); } catch (_) { }
            }
            if (txt.slice(0, 4) !== "MEGA") return "";
            var obj = JSON.parse(txt.slice(4));
            return (obj && typeof obj.n === "string") ? obj.n : "";
        } catch (_) {
            return "";
        }
    }

    function extractBuzz(href, displayTitle, fallbackQuality, fallbackHeader, sizeStr, sizeBytes) {
        return attempt(function () {
            function extractId(u) {
                var clean = String(u || "").split("#")[0].split("?")[0].replace(/\/+$/, "");
                var fm = /\/f\/([a-z0-9]{6,32})(?:\/go)?$/i.exec(clean);
                if (fm) return fm[1];
                var seg = clean.split("/").pop() || "";
                if (/^[a-z0-9]{6,32}$/i.test(seg)) return seg;
                var any = /([a-z0-9]{8,24})$/i.exec(clean);
                return any ? any[1] : seg;
            }
            function absUrl(raw, base) {
                raw = String(raw || "").replace(/&amp;/g, "&").trim();
                if (!raw) return "";
                if (/^https?:\/\//i.test(raw)) return raw;
                if (raw.indexOf("//") === 0) return "https:" + raw;
                return base + (raw.charAt(0) === "/" ? "" : "/") + raw;
            }
            function readCookies(res) {
                if (!res || !res.headers) return "";
                try {
                    var list = (typeof res.headers.getSetCookie === "function") ? res.headers.getSetCookie() : [];
                    if (!Array.isArray(list) || !list.length) {
                        var raw = res.headers.get && res.headers.get("set-cookie");
                        list = raw ? [String(raw)] : [];
                    }
                    var pairs = [];
                    for (var i = 0; i < list.length; i++) {
                        var parts = String(list[i] || "").split(/,(?=\s*[^;,=\s]+=[^;,]+)/);
                        for (var j = 0; j < parts.length; j++) {
                            var kv = parts[j].split(";")[0].trim();
                            if (kv && pairs.indexOf(kv) === -1) pairs.push(kv);
                        }
                    }
                    return pairs.join("; ");
                } catch (e) { return ""; }
            }
            function isDirectUrl(u) {
                if (!u || !/^https?:\/\//i.test(u)) return false;
                if (/t\.me|telegram|discord|twitter|x\.com|facebook|instagram|reddit|youtube|\/report\b|\/abuse\b|\/privacy\b|\/terms\b/i.test(u)) return false;
                if (/^https?:\/\/(?:www\.)?fuckingfast\.[a-z.]+\/(?!dl\/)/i.test(u)) return false;
                if (/^https?:\/\/(?:www\.)?(?:buzzheavier|bzzhr)\.[a-z.]+\/[a-z0-9]+\/?(?:$|\?|#)/i.test(u)) return false;
                return /dl\.fuckingfast\.|\/dl\/|\/download\b|\.(mkv|mp4|avi|webm|m4v|ts)(\?|$|#)/i.test(u);
            }
            function findDirect(html, base) {
                var text = String(html || "");
                var patterns = [
                    /window\.open\s*\(\s*["']([^"']+)["']/gi,
                    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/gi,
                    /(https?:\/\/dl\.fuckingfast\.[a-z.]+\/dl\/[^\s"'<>)]+)/gi,
                    /(https?:\/\/(?:[a-z0-9-]+\.)*fuckingfast\.[a-z.]+\/dl\/[^\s"'<>)]+)/gi,
                    /["'](\/dl\/[^\s"'<>)]+)["']/gi
                ];
                for (var p = 0; p < patterns.length; p++) {
                    var re = patterns[p];
                    var m;
                    while ((m = re.exec(text)) !== null) {
                        var cand = absUrl(m[1], base);
                        if (isDirectUrl(cand)) return cand;
                    }
                }
                return "";
            }
            function readRedirect(res, base) {
                if (!res || !res.headers || !res.headers.get) return "";
                var raw = String(res.headers.get("hx-redirect") || res.headers.get("hx-location") || res.headers.get("location") || "").replace(/&amp;/g, "&").trim();
                if (!raw) return "";
                if (raw.charAt(0) === "{") {
                    try { var p = JSON.parse(raw); raw = (p && p.path) ? String(p.path).trim() : ""; } catch (e) { raw = ""; }
                }
                var abs = absUrl(raw, base);
                if (!/^https?:\/\//i.test(abs)) return "";
                if (/t\.me|telegram|discord|twitter|x\.com|facebook|instagram|reddit|youtube/i.test(abs)) return "";
                return abs;
            }
            var cleanHref = String(href || "").split("#")[0];
            var initialId = extractId(cleanHref);
            if (!initialId) return [];
            var orig = originOf(cleanHref);
            if (!orig) return [];
            var isFf = /fuckingfast\./i.test(cleanHref);
            var targetPage = isFf ? cleanHref : (orig + "/" + initialId);
            var ua = HEADERS["User-Agent"];
            function build(u, ref) {
                var qStr = fallbackQuality || resolutionLabel(parseResolutionValue(fallbackHeader || displayTitle));
                var meta = composeStreamMeta(displayTitle, qStr, fallbackHeader || "", "Buzz", sizeStr || "", sizeBytes || 0);
                return [{
                    url: u,
                    quality: meta.quality,
                    title: meta.title,
                    name: meta.title,
                    _bytes: sizeBytes || 0,
                    _resolution: qStr,
                    headers: { "User-Agent": ua, "Referer": ref || cleanHref }
                }];
            }
            function tryCandidates(candidates, idx, pageUrl, base, cookie) {
                if (idx >= candidates.length) return Promise.resolve([]);
                var cand = candidates[idx];
                var reqHdrs = {
                    "User-Agent": ua,
                    "HX-Request": "true",
                    "HX-Current-URL": pageUrl,
                    "Sec-Fetch-Dest": "empty",
                    "Sec-Fetch-Mode": "cors",
                    "Sec-Fetch-Site": "same-origin",
                    "Accept": "*/*",
                    "Referer": pageUrl
                };
                if (cand.method === "POST") reqHdrs.Origin = base;
                else reqHdrs.Range = "bytes=0-0";
                if (cookie) reqHdrs.Cookie = cookie;
                return request(cand.url, { method: cand.method, headers: reqHdrs, redirect: "manual", skipSizeCheck: true }).then(function (res) {
                    var direct = readRedirect(res, base);
                    if (direct && direct !== pageUrl && direct !== cand.url) return build(direct, pageUrl);
                    if (!res || !res.ok) return tryCandidates(candidates, idx + 1, pageUrl, base, cookie);
                    return res.text().then(function (txt) {
                        var hit = findDirect(txt, base);
                        if (hit) return build(hit, pageUrl);
                        var urls = (txt && txt.match(/https?:\/\/[^\s"'<>)]+/g)) || [];
                        for (var i = 0; i < urls.length; i++) {
                            if (isDirectUrl(urls[i])) return build(urls[i], pageUrl);
                        }
                        return tryCandidates(candidates, idx + 1, pageUrl, base, cookie);
                    });
                });
            }
            return request(targetPage, { headers: { "User-Agent": ua }, skipSizeCheck: true, redirect: "follow" }).then(function (landing) {
                if (!landing) {
                    if (isFf) return tryCandidates([{ url: orig + "/f/" + encodeURIComponent(initialId) + "/go", method: "POST" }], 0, cleanHref, orig, "");
                    return [];
                }
                var pageUrl = String(landing.url || targetPage).split("#")[0];
                var base = originOf(pageUrl) || orig;
                var pageId = extractId(pageUrl) || initialId;
                var isFfPage = isFf || /fuckingfast\./i.test(pageUrl);
                var cookie = readCookies(landing);
                if (!landing.ok) {
                    if (isFfPage && pageId) return tryCandidates([{ url: base + "/f/" + encodeURIComponent(pageId) + "/go", method: "POST" }], 0, pageUrl, base, cookie);
                    return [];
                }
                return landing.text().then(function (page) {
                    var directHtml = findDirect(page, base);
                    if (directHtml) return build(directHtml, pageUrl);
                    var candidates = [];
                    var seen = {};
                    function pushCand(raw, method) {
                        var abs = absUrl(raw, base);
                        if (!/^https?:\/\//i.test(abs)) return;
                        var key = method + " " + abs;
                        if (seen[key]) return;
                        seen[key] = true;
                        candidates.push({ url: abs, method: method });
                    }
                    var rePost = /<(?:a|button|form)[^>]*\bhx-post=["']([^"']+)["']/gi, mp;
                    while ((mp = rePost.exec(page)) !== null) pushCand(mp[1], "POST");
                    var reGet = /<(?:a|button)[^>]*\bhx-get=["']([^"']*(?:download|\/go)[^"']*)["']/gi, mg;
                    while ((mg = reGet.exec(page)) !== null) pushCand(mg[1], "GET");
                    var dlHref = /href=["']([^"']*\/download[^"']*)["']/i.exec(page);
                    if (dlHref && dlHref[1]) pushCand(dlHref[1], "GET");
                    if (isFfPage && pageId) pushCand("/f/" + encodeURIComponent(pageId) + "/go", "POST");
                    if (!isFfPage && pageId) pushCand("/" + encodeURIComponent(pageId) + "/download", "GET");
                    return tryCandidates(candidates, 0, pageUrl, base, cookie);
                });
            });
        });
    }

    function extractGofile(gofileUrl, displayTitle, fallbackQuality, fallbackHeader) {
        return attempt(function () {
            var m = String(gofileUrl || "").match(/gofile\.io\/d\/([A-Za-z0-9_-]+)/i);
            if (!m || !m[1]) return [];
            var contentId = m[1];
            var s = (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS && typeof SCRAPER_SETTINGS === "object") ? SCRAPER_SETTINGS : {};
            var token = String(s.gofileToken || "").trim();
            var wtSalt = String(s.gofileWtSalt || "").trim();
            var lang = "en-US";
            var ua = HEADERS["User-Agent"];
            var tokPromise = token ? Promise.resolve(token) : request("https://api.gofile.io/accounts", {
                method: "POST",
                headers: { "User-Agent": ua, "Accept": "application/json", "Origin": "https://gofile.io", "Referer": "https://gofile.io/" },
                skipSizeCheck: true
            }).then(function (r) {
                return (r && r.ok) ? r.json().then(function (j) { return (j && j.status === "ok" && j.data && j.data.token) ? String(j.data.token) : ""; }) : "";
            });
            return tokPromise.then(function (tok) {
                if (!tok) return [];
                var wt = "";
                if (wtSalt) {
                    try {
                        var nc = null;
                        try { nc = require("crypto"); } catch (_) { nc = null; }
                        if (nc && typeof nc.createHash === "function") {
                            var win = Math.floor(Date.now() / 1000 / 14400);
                            wt = nc.createHash("sha256").update(ua + "::" + lang + "::" + tok + "::" + win + "::" + wtSalt).digest("hex");
                        }
                    } catch (_) { }
                }
                var apiHeaders = { "User-Agent": ua, "Accept": "application/json", "Origin": "https://gofile.io", "Referer": "https://gofile.io/d/" + contentId, "Authorization": "Bearer " + tok, "X-BL": lang };
                if (wt) apiHeaders["X-Website-Token"] = wt;
                return request("https://api.gofile.io/contents/" + encodeURIComponent(contentId) + (wt ? "?wt=" + encodeURIComponent(wt) : ""), {
                    method: "GET",
                    headers: apiHeaders,
                    skipSizeCheck: true
                }).then(function (cRes) {
                    if (!cRes || !cRes.ok) return [];
                    return cRes.json().then(function (cJson) {
                        if (!cJson || cJson.status !== "ok" || !cJson.data) return [];
                        var children = cJson.data.children || {};
                        var items = Array.isArray(children) ? children : Object.keys(children).map(function (k) { return children[k]; });
                        var out = [];
                        for (var i = 0; i < items.length; i++) {
                            var ch = items[i];
                            if (!ch || ch.type !== "file" || !ch.link) continue;
                            var fname = String(ch.name || "");
                            if (fname && /\.(zip|rar|7z|tar|gz|srt|ass|vtt|sub|nfo|txt|jpe?g|png)$/i.test(fname)) continue;
                            var sizeBytes = Number(ch.size) || 0;
                            var sizeStr = formatFileSize(sizeBytes);
                            var qStr = fallbackQuality || resolutionLabel(parseResolutionValue(fname || fallbackHeader || displayTitle));
                            var meta = composeStreamMeta(displayTitle, qStr, fname || fallbackHeader || "", "Gofile", sizeStr, sizeBytes);
                            out.push({
                                url: String(ch.link),
                                quality: meta.quality,
                                title: meta.title,
                                name: meta.title,
                                _bytes: sizeBytes,
                                _resolution: qStr,
                                headers: { "Referer": "https://gofile.io/", "User-Agent": ua, "Cookie": "accountToken=" + tok }
                            });
                        }
                        return out;
                    });
                });
            });
        });
    }

    function extractTransferIt(shareUrl, displayTitle, fallbackQuality, fallbackHeader) {
        return attempt(function () {
            var m = String(shareUrl || "").match(/transfer\.it\/t\/([A-Za-z0-9_-]+)/i);
            if (!m || !m[1]) return [];
            var xh = m[1];
            var apiHeaders = {
                "Content-Type": "application/json",
                "Origin": "https://transfer.it",
                "Referer": "https://transfer.it/t/" + xh
            };
            var reqId = Math.floor(Math.random() * 1e9);
            return request("https://bt7.api.mega.co.nz/cs?id=" + reqId, {
                method: "POST",
                headers: apiHeaders,
                body: JSON.stringify([{ a: "xi", xh: xh }]),
                skipSizeCheck: true
            }).then(function (xiRes) {
                if (xiRes && xiRes.ok) {
                    return xiRes.json().then(function (xiJson) {
                        var xi = Array.isArray(xiJson) ? xiJson[0] : xiJson;
                        if (typeof xi === "number" && xi < 0) return false;
                        if (xi && (xi.pw === 1 || xi.pw === true)) return false;
                        return true;
                    }, function () { return true; });
                }
                return true;
            }, function () { return true; }).then(function (ok) {
                if (!ok) return [];
                return request("https://bt7.api.mega.co.nz/cs?id=" + (reqId + 1) + "&x=" + encodeURIComponent(xh), {
                    method: "POST",
                    headers: apiHeaders,
                    body: JSON.stringify([{ a: "f", c: 1, r: 1 }]),
                    skipSizeCheck: true
                });
            }).then(function (fRes) {
                if (!fRes || Array.isArray(fRes) || !fRes.ok) return [];
                return fRes.json().then(function (fJson) {
                    var root = Array.isArray(fJson) ? fJson[0] : fJson;
                    var nodes = (root && Array.isArray(root.f)) ? root.f : [];
                    var out = [];
                    for (var i = 0; i < nodes.length; i++) {
                        var n = nodes[i];
                        if (!n || n.t !== 0 || !n.h) continue;
                        var sizeBytes = Number(n.s) || 0;
                        var sizeStr = formatFileSize(sizeBytes);
                        var fname = tiDecryptName(n.a, n.k);
                        if (fname && /\.(zip|rar|7z|tar|gz|srt|ass|vtt|sub|nfo|txt|jpe?g|png)$/i.test(fname)) continue;
                        var directUrl = "https://bt7.api.mega.co.nz/cs/g?x=" + encodeURIComponent(xh) + "&n=" + encodeURIComponent(n.h);
                        if (fname) directUrl += "&fn=" + encodeURIComponent(fname);
                        var qStr = fallbackQuality || resolutionLabel(parseResolutionValue(fname || fallbackHeader || displayTitle));
                        var meta = composeStreamMeta(displayTitle, qStr, fname || fallbackHeader || "", "Transfer.it", sizeStr, sizeBytes);
                        out.push({
                            url: directUrl,
                            quality: meta.quality,
                            title: meta.title,
                            name: meta.title,
                            _bytes: sizeBytes,
                            _resolution: qStr,
                            headers: {
                                "Referer": "https://transfer.it/t/" + xh,
                                "Origin": "https://transfer.it",
                                "User-Agent": HEADERS["User-Agent"]
                            }
                        });
                    }
                    return out;
                });
            });
        });
    }

    function hubCloudStreams(doc, href, displayTitle) {
        var sizeEls = select(doc, function (el) {
            return el.tag === "i" && el.attrs.id === "size";
        });
        var headerEls = select(doc, function (el) {
            return el.tag === "div" && hasClass(el, "card-header");
        });
        var rawSize = sizeEls.length ? textOf(sizeEls[0]) : "";
        var headerTxt = headerEls.length ? textOf(headerEls[0]) : "";
        var qualityStr = resolutionLabel(parseResolutionValue(headerTxt));
        var sizeBytes = parseSizeToBytes(rawSize);
        var sizeStr = formatFileSize(sizeBytes);

        var buttons = select(doc, function (el) {
            return el.tag === "a" && (hasClass(el, "btn") || /https?:\/\//i.test(hrefOf(el)));
        });
        var out = [];
        for (var i = 0; i < buttons.length; i++) {
            var rawLink = hrefOf(buttons[i]);
            var label = textOf(buttons[i]).toLowerCase();
            if (!rawLink || !/^https?:\/\//i.test(rawLink)) continue;
            var link = normalizePixeldrain(rawLink);
            if (!isWorkingDirectUrl(link)) continue;
            var srvLabel = /pixeldrain/i.test(link) || label.indexOf("pixeldrain") >= 0 ? "PixelDrain"
                : label.indexOf("fslv2") >= 0 || /fslv2/i.test(link) ? "FSLv2"
                : label.indexOf("fsl") >= 0 || /fsl/i.test(link) ? "FSL"
                : /r2\.|workers\.dev/i.test(link) ? "HubCloud R2"
                : /googleusercontent/i.test(link) ? "G-Direct"
                : "HubCloud";
            var meta = composeStreamMeta(displayTitle, qualityStr, headerTxt, srvLabel, sizeStr, sizeBytes);
            out.push({
                url: link,
                quality: meta.quality,
                title: meta.title,
                name: meta.title,
                _bytes: sizeBytes,
                _resolution: qualityStr,
                headers: { "Referer": href, "User-Agent": HEADERS["User-Agent"] }
            });
        }
        return out;
    }

    function extractHubCloud(url, displayTitle) {
        return attempt(function () {
            var currentUrl = url.indexOf("hubcloud.ink") >= 0
                ? url.replace("hubcloud.ink", hostnameOf(HBC_BASE))
                : url;
            var baseUrl = originOf(currentUrl);
            if (!baseUrl) return [];

            return hubCloudHref(currentUrl, baseUrl).then(function (href) {
                if (!href || !href.trim()) return [];
                return getText(href, HEADERS).then(function (pageHtml) {
                    if (pageHtml === null) return [];
                    var doc = parseHtml(pageHtml);
                    var baseStreams = hubCloudStreams(doc, href, displayTitle);
                    var headerEls = select(doc, function (el) { return el.tag === "div" && hasClass(el, "card-header"); });
                    var sizeEls = select(doc, function (el) { return el.tag === "i" && el.attrs.id === "size"; });
                    var headerTxt = headerEls.length ? textOf(headerEls[0]) : "";
                    var qualityStr = resolutionLabel(parseResolutionValue(headerTxt));
                    var szBytes = parseSizeToBytes(sizeEls.length ? textOf(sizeEls[0]) : "");
                    var szStr = formatFileSize(szBytes);
                    var tiUrls = [];
                    var gfUrls = [];
                    var bzUrls = [];
                    var btns = select(doc, isTag("a"));
                    for (var i = 0; i < btns.length; i++) {
                        var h = hrefOf(btns[i]);
                        var t = textOf(btns[i]).toLowerCase();
                        if (!h) continue;
                        if (/transfer\.it\/t\/[A-Za-z0-9_-]+/i.test(h)) tiUrls.push(h);
                        else if (/gofile\.io\/d\/[A-Za-z0-9_-]+/i.test(h)) gfUrls.push(h);
                        else if (/buzzheavier|bzzhr\.co|fuckingfast\./i.test(h) || /\bbuzz\b/i.test(t)) bzUrls.push(h);
                    }
                    if (!tiUrls.length && !gfUrls.length && !bzUrls.length) return baseStreams;
                    var extraJobs = tiUrls.map(function (u) {
                        return extractTransferIt(u, displayTitle, qualityStr, headerTxt);
                    }).concat(gfUrls.map(function (u) {
                        return extractGofile(u, displayTitle, qualityStr, headerTxt);
                    })).concat(bzUrls.map(function (u) {
                        return extractBuzz(u, displayTitle, qualityStr, headerTxt, szStr, szBytes);
                    }));
                    return Promise.all(extraJobs).then(function (extra) {
                        return baseStreams.concat(flatten(extra));
                    });
                });
            });
        });
    }

    function extractHubDrive(url, displayTitle) {
        return attempt(function () {
            return getText(url, HEADERS).then(function (html) {
                if (html === null) return [];
                var anchors = select(parseHtml(html), function (el) {
                    return el.tag === "a" && /hubcloud|pixeldrain|transfer\.it\/t\/|r2\.dev|r2\.cloudflarestorage|workers\.dev/i.test(hrefOf(el));
                });
                if (!anchors.length) return [];
                return runAll(anchors, function (el) {
                    var href = hrefOf(el);
                    if (!href) return [];
                    if (/gofile\.io\/d\/[A-Za-z0-9_-]+/i.test(href)) return extractGofile(href, displayTitle, "", "");
                    if (/transfer\.it\/t\/[A-Za-z0-9_-]+/i.test(href)) return extractTransferIt(href, displayTitle, "", "");
                    if (/hubcloud/i.test(href)) return extractHubCloud(href, displayTitle);
                    return [{
                        url: href,
                        quality: displayTitle,
                        title: PROVIDER + " • Direct",
                        name: PROVIDER + " • Direct",
                        _bytes: 0,
                        _resolution: "1080p",
                        headers: { "Referer": url, "User-Agent": HEADERS["User-Agent"] }
                    }];
                }).then(flatten);
            });
        });
    }

    function extractHbLinks(url, displayTitle) {
        return attempt(function () {
            return getText(url, HEADERS).then(function (html) {
                if (html === null) return [];
                var doc = parseHtml(html);
                var anchors = anchorsUnder(doc, function (d) {
                    return d.tag === "div" && hasClass(d, "entry-content");
                });
                if (!anchors.length) anchors = select(doc, isTag("a"));
                return runAll(anchors, function (el) {
                    var href = hrefOf(el);
                    if (!href || !/^https?:\/\//i.test(href)) return [];
                    var lower = href.toLowerCase();
                    if (lower.indexOf("transfer.it/t/") >= 0) return extractTransferIt(href, displayTitle, "", "");
                    if (lower.indexOf("hubdrive") >= 0) return extractHubDrive(href, displayTitle);
                    if (lower.indexOf("hubcloud") >= 0) return extractHubCloud(href, displayTitle);
                    if (lower.indexOf("pixeldrain.") >= 0 && lower.indexOf("/u/") >= 0) {
                        var pdId = href.split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").pop();
                        if (pdId) {
                            return [{
                                url: "https://pixeldrain.com/api/file/" + pdId,
                                quality: displayTitle,
                                title: PROVIDER + " • PixelDrain",
                                name: PROVIDER + " • PixelDrain",
                                _bytes: 0,
                                _resolution: "1080p",
                                headers: { "Referer": url, "User-Agent": HEADERS["User-Agent"] }
                            }];
                        }
                    }
                    return [];
                }).then(flatten);
            });
        });
    }

    function dispatchExtractor(url, displayTitle) {
        if (!url || url.indexOf("http") !== 0) return Promise.resolve([]);
        var host = (originOf(url) || "").toLowerCase();
        if (url.toLowerCase().indexOf("gofile.io/d/") >= 0) return extractGofile(url, displayTitle, "", "");
        if (url.toLowerCase().indexOf("transfer.it/t/") >= 0) return extractTransferIt(url, displayTitle, "", "");
        if (host.indexOf("hubdrive") >= 0) return extractHubDrive(url, displayTitle);
        if (host.indexOf("hubcloud") >= 0) return extractHubCloud(url, displayTitle);
        if (host.indexOf("hblinks") >= 0) return extractHbLinks(url, displayTitle);
        return Promise.resolve([]);
    }

    function resolveAndDispatch(link, displayTitle) {
        return attempt(function () {
            var target = link.indexOf("?id=") >= 0 ? resolveRedirectTarget(link) : Promise.resolve(link);
            return target.then(function (finalLink) {
                if (!finalLink) return [];
                if (finalLink.toLowerCase().indexOf("hubdrive") >= 0) return extractHubDrive(finalLink, displayTitle);
                return dispatchExtractor(finalLink, displayTitle);
            });
        });
    }

    function fetchPostByImdbId(imdbId) {
        return request(BASE_URL + "/wp-json/wp/v2/posts?search=" + encodeURIComponent(imdbId) + (IS_TV ? "&per_page=1&_fields=link,title" : ""), {
            headers: HEADERS,
            skipSizeCheck: true,
            redirect: "follow"
        }).then(function (resp) {
            if (!resp || !resp.ok) return null;
            return resp.json().then(function (posts) {
                if (!Array.isArray(posts) || !posts.length) return null;
                var post = posts[0];
                var link = post.link || "";
                if (!link) return null;
                return { url: link, title: (post.title && post.title.rendered) || "" };
            });
        }).then(null, function () {
            return null;
        });
    }

    function normalizeSearchTitle(value) {
        return String(value || "")
            .toLowerCase()
            .replace(/\b(the|a|an)\b/g, " ")
            .replace(/[^a-z0-9]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function computeTitleScore(expected, candidate, expectedYear, candidateYear) {
        var expTokens = normalizeSearchTitle(expected).split(" ").filter(Boolean);
        var canTokens = normalizeSearchTitle(candidate).split(" ").filter(Boolean);
        if (!expTokens.length || !canTokens.length) return 0;

        var canSet = Object.create(null);
        canTokens.forEach(function (t) {
            canSet[t] = true;
        });
        var hits = expTokens.filter(function (t) {
            return canSet[t];
        }).length;
        var score = hits / expTokens.length;

        if (expTokens.every(function (t) {
            return canSet[t];
        })) score += 0.25;
        if (expectedYear && candidateYear === expectedYear) score += 0.25;
        else if (expectedYear && candidateYear && Math.abs(candidateYear - expectedYear) > 1) score -= 0.5;

        return score;
    }

    function selectBestMatch(expectedTitle, expectedYear, candidates, mediaType, season) {
        var best = null;
        var bestScore = 0;
        for (var i = 0; i < candidates.length; i++) {
            var candidate = candidates[i];
            var ym = /\b(19|20)\d{2}\b/.exec(candidate.title);
            var cYear = ym ? Number(ym[0]) : null;
            var score = computeTitleScore(expectedTitle, candidate.title, expectedYear, cYear);

            if (mediaType === "tv" && season) {
                var sm = candidate.title.match(/(?:season\s*|s)0?(\d+)/i);
                if (sm && Number(sm[1]) === Number(season)) score += 0.5;
                else if (sm) score -= 0.75;
            }

            if (!best || score > bestScore) {
                best = candidate;
                bestScore = score;
            }
        }
        return best && bestScore >= 0.6 ? best : null;
    }

    function searchPosts(title, year) {
        var url = SRCH_URL + "/collections/post/documents/search"
            + "?q=" + encodeURIComponent(title)
            + "&query_by=post_title,category&query_by_weights=4,2"
            + "&sort_by=sort_by_date:desc&limit=15&highlight_fields=none&use_cache=true&page=1";
        var headers = extend(extend({}, HEADERS), {
            "Accept": "application/json, text/plain, */*",
            "Referer": BASE_URL + "/",
            "Origin": BASE_URL
        });
        return request(url, { headers: headers, skipSizeCheck: true, redirect: "follow" }).then(function (res) {
            return res ? res.json() : null;
        }).then(function (searchJson) {
            var hits = (searchJson && searchJson.hits) ? searchJson.hits : [];
            if (!hits.length) return [];
            var results = hits.map(function (h) {
                return { title: h.document.post_title, url: h.document.permalink };
            });
            var matched = [];
            for (var i = 0; i < results.length; i++) {
                var c = results[i];
                var ym = /\b(19|20)\d{2}\b/.exec(c.title);
                var cYear = ym ? Number(ym[0]) : null;
                var score = computeTitleScore(title, c.title, year, cYear);
                if (mediaType === "tv" && season) {
                    var sm = c.title.match(/(?:season\s*|s)0?(\d+)/i);
                    if (sm && Number(sm[1]) === Number(season)) score += 0.5;
                    else if (sm) score -= 0.75;
                }
                if (score >= 0.6) matched.push(c);
            }
            if (matched.length) return matched;
            var best = selectBestMatch(title, year, results, mediaType, season);
            return best ? [best] : [results[0]];
        }).then(null, function () {
            return [];
        });
    }

    function findMatches(title, year, imdbId) {
        var jobs = [
            function () {
                return imdbId && mediaType === "movie" ? fetchPostByImdbId(imdbId).then(function (p) { return p ? [p] : []; }) : Promise.resolve([]);
            },
            function () {
                return searchPosts(title, year);
            }
        ];
        return runAll(jobs, function (job) { return job(); }).then(function (found) {
            return flatten(found).filter(Boolean);
        });
    }

    function textMatches(el, pattern) {
        return pattern.test(textOf(el));
    }

    function episodeLinks(doc) {
        var anchors = anchorsUnder(doc, function (p) {
            return p.tag === "h5";
        });
        var epPattern = new RegExp("Episode\\s*0?" + episode + "\\b", "i");
        var links = [];
        var i;
        for (i = 0; i < anchors.length; i++) {
            if (epPattern.test(textOf(anchors[i])) && hrefOf(anchors[i])) links.push(hrefOf(anchors[i]));
        }
        if (links.length) return links;

        for (i = 0; i < anchors.length; i++) {
            var m = /Episode\s*0?(\d+)/i.exec(textOf(anchors[i]));
            if (m && parseInt(m[1], 10) === parseInt(episode, 10) && hrefOf(anchors[i])) links.push(hrefOf(anchors[i]));
        }
        if (links.length) return links;

        var epNumPattern = new RegExp("^E0*" + episode + "\\b", "i");
        var headings = select(doc, isTag("h4"));
        for (i = 0; i < headings.length; i++) {
            if (!epNumPattern.test(textOf(headings[i]).trim())) continue;
            var inner = select(doc, function (el) {
                return el.tag === "a" && inside(el, function (p) {
                    return p === headings[i];
                });
            });
            for (var j = 0; j < inner.length; j++) {
                if (hrefOf(inner[j])) links.push(hrefOf(inner[j]));
            }
        }
        return links;
    }

    function movieLinks(doc) {
        var links = [];
        var seenNodes = [];
        var labelled = anchorsUnder(doc, function (p) {
            return p.tag === "h2" || p.tag === "h3" || p.tag === "h4" || p.tag === "h5";
        });
        var wanted = /480|720|1080|1440|2160|4K|download|hubcloud|hubdrive|hblinks|transfer\.it|gofile\.io|watch|server/i;
        for (var i = 0; i < labelled.length; i++) {
            var href = hrefOf(labelled[i]);
            if (href && (textMatches(labelled[i], wanted) || /hubcloud|hubdrive|hblinks|transfer\.it\/t\/|gofile\.io\/d\/|\?id=/i.test(href))) {
                links.push(href);
                seenNodes.push(labelled[i]);
            }
        }
        var streamAnchors = select(doc, isTag("a"));
        for (var j = 0; j < streamAnchors.length; j++) {
            if (seenNodes.indexOf(streamAnchors[j]) >= 0) continue;
            var sHref = hrefOf(streamAnchors[j]);
            if (/https?:\/\/.*?(hdstream4u|hubstream|hubcloud|hubdrive|hblinks|transfer\.it\/t\/|gofile\.io\/d\/)/i.test(sHref)) links.push(sHref);
        }
        return links;
    }

    function collectLinks(pageHtml) {
        var doc = parseHtml(pageHtml);
        return (mediaType === "tv" ? episodeLinks(doc) : movieLinks(doc)).filter(Boolean);
    }

    function pageUrlOf(match) {
        var matchPath = match.url.indexOf("http") === 0
            ? match.url.replace(/^https?:\/\/[^\/]+/, "")
            : match.url;
        return BASE_URL + (matchPath.charAt(0) === "/" ? "" : "/") + matchPath;
    }

    function streamsFromMatch(match, title) {
        return getText(pageUrlOf(match), HEADERS).then(function (pageHtml) {
            if (pageHtml === null) return [];
            var links = collectLinks(pageHtml);
            if (!links.length) return [];
            var displayTitle = mediaType === "tv" ? "S" + season + "E" + episode : title;
            return runAll(links, function (link) {
                return resolveAndDispatch(link, displayTitle);
            }).then(function (perLink) {
                var streams = flatten(perLink).filter(function (s) {
                    return s && s.url && passesMinSizeCheck(s._bytes);
                });
                return applySettings(streams, resolveSettings());
            });
        });
    }

    function fetchTmdbInfo() {
        var endpoint = mediaType === "tv" ? "tv" : "movie";
        return request(TMDB_API + "/" + endpoint + "/" + tmdbId + "?api_key=" + TMDB_KEY + "&append_to_response=external_ids", {
            skipSizeCheck: true,
            redirect: "follow"
        }).then(function (res) {
            return res ? res.json() : null;
        }).then(null, function () {
            return null;
        });
    }

    var query = buildQuery(tmdbId, mediaType, season, episode);
    if (!query) return Promise.resolve([]);

    return runAll(["base", "tmdb"], function (kind) {
        return kind === "base" ? fetchBaseUrl() : fetchTmdbInfo();
    }).then(function (pair) {
        if (pair[0]) BASE_URL = pair[0];
        var mediaInfo = pair[1];
        if (!mediaInfo) return [];
        var title = mediaInfo.title || mediaInfo.name;
        if (!title) return [];

        runtimeMinutes = mediaType === "tv"
            ? ((mediaInfo.episode_run_time && mediaInfo.episode_run_time[0]) ||
                (mediaInfo.last_episode_to_air && mediaInfo.last_episode_to_air.runtime) || null)
            : (mediaInfo.runtime || null);

        var imdbId = (mediaInfo.external_ids && mediaInfo.external_ids.imdb_id) || mediaInfo.imdb_id || null;
        var releaseDate = mediaType === "tv" ? mediaInfo.first_air_date : mediaInfo.release_date;
        var year = releaseDate ? Number(String(releaseDate).slice(0, 4)) : null;

        return findMatches(title, year, imdbId).then(function (matches) {
            if (!matches.length) return [];
            return runAll(matches, function (match) {
                return getText(pageUrlOf(match), HEADERS).then(function (pageHtml) {
                    if (pageHtml === null) return [];
                    var links = collectLinks(pageHtml);
                    if (!links.length) return [];
                    var displayTitle = mediaType === "tv" ? "S" + season + "E" + episode : title;
                    return runAll(links, function (link) {
                        return resolveAndDispatch(link, displayTitle);
                    }).then(flatten);
                });
            }).then(function (perMatch) {
                var streams = flatten(perMatch).filter(function (s) {
                    return s && s.url;
                });
                return applySettings(streams, resolveSettings());
            });
        });
    }).then(null, function () {
        return [];
    });
}

module.exports = {
    getStreams: getStreams,
    onSettings: function () {
        var COUNT_OPTIONS = [
            { value: "1", label: "1" },
            { value: "2", label: "2" },
            { value: "3", label: "3" },
            { value: "4", label: "4" },
            { value: "unlimited", label: "Unlimited" }
        ];
        return [
            { type: "header", label: "Sort Order" },
            {
                type: "toggle",
                key: "sortBySize",
                label: "Sort by Size",
                defaultValue: false,
                description: "ON \u2014 Largest Size first\nOFF \u2014 Highest Resolution first, then Largest Size"
            },
            { type: "header", label: "Resolution" },
            { type: "toggle", key: "enable4K", label: "4K / 2160p", defaultValue: true },
            { type: "toggle", key: "enable1080p", label: "FHD / 1080p", defaultValue: true },

            { type: "header", label: "Limit Streams by Resolution" },
            { type: "info", label: "Max streams shown per resolution\nDefault: Unlimited" },
            { type: "select", key: "max4K", label: "4K / 2160p", defaultValue: "unlimited", options: COUNT_OPTIONS },
            { type: "select", key: "max1080p", label: "FHD / 1080p", defaultValue: "unlimited", options: COUNT_OPTIONS }
        ];
    }
};
