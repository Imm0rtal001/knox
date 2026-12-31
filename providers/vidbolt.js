function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "VidBolt";
    var BASE_URL = "https://vidbolt.xyz";
    var API_BASE = BASE_URL + "/api/resolve";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var HEADERS = {
        "User-Agent": USER_AGENT,
        "Referer": BASE_URL + "/"
    };
    var PAGE_HEADERS = {
        "User-Agent": USER_AGENT,
        "Referer": BASE_URL + "/",
        "Accept": "text/html,*/*",
        "Sec-Fetch-Dest": "iframe",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin"
    };
    var SERVERS = ["dracula", "orion", "quantum", "stray"];
    var QUALITY_RANK = { "2160p": 5, "1080p": 3, "Auto": 2.5 };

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

    function runChain(list, fn) {
        if (!BLOCKING || !list.length) return runAll(list, fn);
        return Promise.resolve().then(function () { return fn(list[0]); }).then(function (first) {
            if (first === null) return [null];
            return runAll(list.slice(1), fn).then(function (rest) { return [first].concat(rest); });
        }, function () { return [null]; });
    }

    function buildQuery() {
        var isTv = mediaType === "tv";
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (!isTv && mediaType !== "movie") return null;
        if (isTv && (season == null || episode == null)) return null;
        var suffix = isTv ? "&season=" + season + "&episode=" + episode : "";
        return {
            path: isTv ? "/tv/" + tmdbId + "/" + season + "/" + episode : "/movie/" + tmdbId,
            search: "type=" + mediaType + "&id=" + tmdbId + suffix + "&hevc=0"
        };
    }

    function fetchText(url, headers) {
        return Promise.resolve()
            .then(function () { return fetch(url, { headers: headers }); })
            .then(function (res) { return res && res.ok ? res.text() : ""; })
            .then(null, function () { return ""; });
    }

    function fetchJson(url, headers) {
        return Promise.resolve()
            .then(function () { return fetch(url, { headers: headers }); })
            .then(function (res) { return res && res.ok ? res.json() : null; })
            .then(null, function () { return null; });
    }

    function readPageKey(pageUrl) {
        return fetchText(pageUrl, PAGE_HEADERS).then(function (html) {
            var found = /__vbTok\s*=\s*["']([^"']+)["']/.exec(html || "");
            return found ? found[1] : "";
        }).then(null, function () { return ""; });
    }

    function loadSessionKey(path) {
        return readPageKey(BASE_URL + path).then(function (key) {
            return key || readPageKey(BASE_URL + "/embed" + path);
        });
    }

    function heightFromText(value) {
        var text = String(value || "").toLowerCase();
        if (/2160|4k|uhd/.test(text)) return 2160;
        if (/1440|2k/.test(text)) return 1440;
        if (/1080|fhd/.test(text)) return 1080;
        if (/720/.test(text)) return 720;
        if (/480/.test(text)) return 480;
        if (/360/.test(text)) return 360;
        return 0;
    }

    function ceilingOf(source) {
        var pattern = /RESOLUTION=\d+x(\d+)/g;
        var master = String(source.master || "");
        var list = Array.isArray(source.qualities) ? source.qualities : [];
        var best = 0;
        var match;
        while ((match = pattern.exec(master)) !== null) best = Math.max(best, Number(match[1]));
        for (var i = 0; i < list.length; i++) best = Math.max(best, heightFromText(list[i]));
        return best;
    }

    function qualityOf(source) {
        var raw = String(source.quality || source.name || "").trim() || "Auto";
        var isAuto = raw.toLowerCase() === "auto";
        var height = isAuto ? ceilingOf(source) : heightFromText(raw);
        if (isAuto && !height) return "Auto";
        if (height >= 2000) return "2160p";
        if (height >= 1000) return "1080p";
        return null;
    }

    function displayLanguage(language) {
        var trimmed = String(language || "").trim();
        var names = trimmed.split(/[,\/|+&]/).filter(function (name) { return !!name.trim(); });
        if (names.length > 3 || trimmed.toLowerCase() === "multi") return "Multi-Dub";
        switch (trimmed.toLowerCase()) {
            case "arabic sub":
                return "Arabic [Sub]";
            case "latin american spanish":
                return "Espa\u00f1ol [Latino]";
            case "brazilian portuguese":
                return "Portugu\u00eas [Brasil]";
            default:
                return trimmed;
        }
    }

    function matchesEnglish(label) {
        return /english|original/i.test(String(label || ""));
    }

    function carriesEnglish(candidate) {
        if (matchesEnglish(candidate.group)) return true;
        if (candidate.group !== "Multi") return false;
        for (var i = 0; i < candidate.audioNames.length; i++) {
            if (matchesEnglish(candidate.audioNames[i])) return true;
        }
        return false;
    }

    function buildSortTag(position) {
        var bits = position.toString(2);
        while (bits.length < 20) bits = "0" + bits;
        return bits.split("").map(function (bit) {
            return bit === "1" ? "\uFEFF" : "\u200B";
        }).join("");
    }

    function capitalize(text) {
        return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
    }

    function audioTracksOf(masterPlaylist) {
        var names = [];
        if (!masterPlaylist || typeof masterPlaylist !== "string") return names;
        var mediaTagPattern = /#EXT-X-MEDIA:TYPE=AUDIO([^\n]*)/g;
        var match;
        while ((match = mediaTagPattern.exec(masterPlaylist)) !== null) {
            var nameMatch = match[1].match(/NAME="([^"]+)"/);
            if (nameMatch && names.indexOf(nameMatch[1]) === -1) names.push(nameMatch[1]);
        }
        return names;
    }

    function playableSources(payload) {
        var sources = payload && payload.stream && payload.stream.sources;
        if (!Array.isArray(sources)) return [];
        return sources.filter(function (source) {
            return source && typeof source.url === "string" && source.url;
        });
    }

    function queryServer(search, server, sessionKey) {
        var headers = {
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
            "Referer": BASE_URL + "/",
            "sec-fetch-site": "same-origin",
            "sec-fetch-mode": "cors",
            "sec-fetch-dest": "empty"
        };
        if (sessionKey) headers["x-vb-token"] = sessionKey;
        return fetchJson(API_BASE + "?" + search + (server ? "&prefer=" + server : ""), headers);
    }

    function gather(responses) {
        var seenUrls = Object.create(null);
        var candidates = [];

        for (var i = 0; i < responses.length; i++) {
            var payload = responses[i];
            if (!payload) continue;
            var server = payload.stream && payload.stream.server
                ? String(payload.stream.server).trim()
                : "";
            var sources = playableSources(payload);

            for (var j = 0; j < sources.length; j++) {
                var source = sources[j];
                if (seenUrls[source.url]) continue;
                var quality = qualityOf(source);
                if (!quality) continue;
                seenUrls[source.url] = true;

                var audioNames = audioTracksOf(source.master);
                var language = String(source.language || "").trim();
                if (!language && audioNames.length === 1) language = audioNames[0];
                if (!language && audioNames.length > 1) language = "Multi";

                candidates.push({
                    url: source.url,
                    quality: quality,
                    language: displayLanguage(language),
                    group: language,
                    audioNames: audioNames,
                    server: server,
                    isMp4: String(source.kind || "hls").toLowerCase() === "mp4",
                    order: candidates.length
                });
            }
        }

        return candidates;
    }

    function rank(candidates) {
        candidates.forEach(function (candidate) {
            var score = (carriesEnglish(candidate) ? 100 : 0) + Math.round(QUALITY_RANK[candidate.quality] * 2);
            candidate.rank = score * 100 + (99 - Math.min(candidate.order, 99));
        });
        return candidates.sort(function (a, b) { return b.rank - a.rank; });
    }

    function trimPerLanguage(candidates) {
        var countByLanguage = Object.create(null);
        return candidates.filter(function (candidate) {
            countByLanguage[candidate.group] = (countByLanguage[candidate.group] || 0) + 1;
            return countByLanguage[candidate.group] <= 2;
        });
    }

    function refillServers(replies, order, search, sessionKey, orionAsked) {
        var answered = replies.some(function (reply) { return !!reply; });
        var first = replies[0] && replies[0].stream;
        var missing = [];
        if (answered && !orionAsked && !(first && first.server === "orion")) missing.push("orion");
        if (answered && !replies[order.indexOf("stray")]) missing.push("stray");
        return runAll(missing, function (server) {
            return queryServer(search, server, sessionKey);
        }).then(function (extra) {
            missing.forEach(function (server, i) { replies[order.indexOf(server)] = extra[i]; });
            return replies;
        });
    }

    function firstUri(playlist) {
        var found = /^(?!#)\S+/m.exec(playlist);
        return found ? found[0] : "";
    }

    function isBlank(candidate) {
        var host = /^https:\/\/proxy\.vidbolt\.xyz(?=\/)/.exec(candidate.url);
        if (!host) return Promise.resolve(false);
        function full(ref) { return ref.charAt(0) === "/" ? host[0] + ref : ref; }
        return fetchText(candidate.url, HEADERS).then(function (master) {
            var variant = firstUri(master);
            return variant ? fetchText(full(variant), HEADERS) : "";
        }).then(function (media) {
            var segment = firstUri(media);
            if (!segment) return false;
            var headers = { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Range": "bytes=0-1023" };
            return fetchText(full(segment), headers).then(function (body) {
                return body.indexOf("RIFF") === 0 && body.length < 200;
            });
        });
    }

    function dropBlank(candidates) {
        return runAll(candidates, isBlank).then(function (blank) {
            return candidates.filter(function (candidate, i) { return !blank[i]; });
        });
    }

    function toStream(candidate, position) {
        var labelParts = [PROVIDER];
        if (candidate.server) labelParts.push(capitalize(candidate.server));
        if (candidate.language) labelParts.push(candidate.language);
        var label = (IS_SMART || (IS_TV && mediaType === "tv") ? "" : buildSortTag(position)) + labelParts.join(" \u2022 ");

        var stream = {
            name: label,
            title: label,
            url: candidate.url,
            quality: candidate.quality,
            headers: /^https?:\/\/([^\/?#]+\.)?hakunaymatata\.com[\/:]/i.test(candidate.url)
                ? { "User-Agent": USER_AGENT }
                : HEADERS
        };
        if (!candidate.isMp4) stream.type = "hls";
        return stream;
    }

    try {
        var orionAsked = false;
        var orionReply = null;
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        var order = [""].concat(SERVERS);

        return loadSessionKey(query.path)
            .then(function (sessionKey) {
                return runChain(order.filter(function (server) { return server !== "orion"; }), function (server) {
                    return queryServer(query.search, server, sessionKey).then(function (reply) {
                        if (server !== "" || !reply || (reply.stream && reply.stream.server === "orion")) return reply;
                        orionAsked = true;
                        return queryServer(query.search, "orion", sessionKey).then(function (extra) {
                            orionReply = extra;
                            return reply;
                        });
                    });
                }).then(function (replies) {
                    replies.splice(order.indexOf("orion"), 0, orionReply);
                    return refillServers(replies, order, query.search, sessionKey, orionAsked);
                });
            })
            .then(function (replies) {
                return dropBlank(rank(gather(replies)));
            })
            .then(function (candidates) {
                return trimPerLanguage(candidates).slice(0, 10).map(toStream);
            })
            .then(null, function () { return []; });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
