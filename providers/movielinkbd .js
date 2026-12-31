function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "MovieLinkBD";
    var CNFG_URL = "https://cdn.eclipsia.dpdns.org/config.json";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var QUALITY_RANK = { "2160p": 3, "1080p": 2, "720p": 1 };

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
        var isTv = mediaType === "tv";
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (!isTv && mediaType !== "movie") return null;
        if (isTv && (season == null || episode == null)) return null;
        var query = {
            type: mediaType,
            id: String(tmdbId),
            season: isTv ? parseInt(season, 10) : null,
            episode: isTv ? parseInt(episode, 10) : null
        };
        if (isTv && (isNaN(query.season) || isNaN(query.episode))) return null;
        return query;
    }

    function fetchJson(url) {
        return Promise.resolve().then(function () {
            return fetch(url, { headers: { "User-Agent": USER_AGENT, "Accept": "application/json" } });
        }).then(function (res) {
            return res && res.ok ? res.json() : null;
        }).then(null, function () {
            return null;
        });
    }

    function fetchText(path) {
        var base = BASE_URL;
        return Promise.resolve().then(function () {
            return fetch(base + path, {
                headers: {
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Referer": base + "/"
                }
            });
        }).then(function (res) {
            if (!res || !res.ok) return "";
            var origin = String(res.url || "").match(/^(https?:\/\/[^\/\s]+)/i);
            if (origin && /movielinkbd/i.test(origin[1])) BASE_URL = origin[1];
            return res.text();
        }).then(null, function () {
            return "";
        });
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
        return fetchJson(CNFG_URL).then(function (data) {
            if (!data || typeof data !== "object") return null;
            var keys = Object.keys(data);
            for (var i = 0; i < keys.length; i++) {
                if (keys[i].toLowerCase().replace(/[^a-z0-9]+/g, "").indexOf("movielinkbd") === -1) continue;
                var base = pickBaseUrl(data[keys[i]]);
                if (base) return base;
            }
            return null;
        });
    }

    function normalizeTitle(value) {
        return String(value == null ? "" : value)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, " ")
            .trim();
    }

    function stripTags(html) {
        return html
            .replace(/<[^>]+>/g, " ")
            .replace(/&amp;/g, "&")
            .replace(/&#0?39;/g, "'")
            .replace(/&quot;/g, "\"")
            .replace(/\s+/g, " ")
            .trim();
    }

    function getAttr(tag, name) {
        var match = tag.match(new RegExp("\\s" + name + "=\"([^\"]*)\""));
        return match ? match[1].replace(/&amp;/g, "&") : "";
    }

    function openTagOf(html) {
        return html.slice(0, html.indexOf(">") + 1);
    }

    function parseSearchResults(html, type) {
        var cards = [];
        var visited = Object.create(null);
        var start = html.indexOf("movie-cards-container");
        var scope = start >= 0 ? html.slice(start) : html;
        var linkPattern = /<a[^>]*href="(\/(?:movie|series|anime|drama)\/[^"]+)"[^>]*>([\s\S]{0,800}?)<\/a>/g;
        var match;
        while ((match = linkPattern.exec(scope)) !== null) {
            var path = match[1];
            if (visited[path] || (type === "movie" && path.indexOf("/movie/") !== 0)) continue;
            var text = stripTags(getAttr(openTagOf(match[0]), "title") || match[2]);
            if (!text) continue;
            visited[path] = true;
            var year = text.match(/\(((?:19|20)\d{2})\)/);
            var seasonMatch = text.match(/\bS(\d{1,2})\b/i) || text.match(/Season\s*(\d{1,2})/i);
            cards.push({
                path: path,
                title: normalizeTitle(text.replace(/\[[^\]]*\]|\(\d{4}\)|\bS\d{1,2}\b|Season\s*\d{1,2}|\bCompleted\b/gi, " ")),
                year: year ? parseInt(year[1], 10) : null,
                season: seasonMatch ? parseInt(seasonMatch[1], 10) : null
            });
        }
        if (type !== "movie") {
            cards.sort(function (a, b) {
                return (a.path.indexOf("/movie/") === 0 ? 1 : 0) - (b.path.indexOf("/movie/") === 0 ? 1 : 0);
            });
        }
        return cards;
    }

    function isYearMatch(cardYear, expectedYear) {
        return cardYear == null || expectedYear == null || Math.abs(cardYear - expectedYear) <= 1;
    }

    function multiply32(a, b) {
        var ah = (a >>> 16) & 65535;
        var al = a & 65535;
        var bh = (b >>> 16) & 65535;
        var bl = b & 65535;
        return (al * bl + (((ah * bl + al * bh) << 16) >>> 0)) | 0;
    }

    function decodeBase64(input) {
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var clean = input.replace(/\s+/g, "").replace(/=+$/, "");
        var bytes = [];
        var buffer = 0;
        var bits = 0;
        for (var i = 0; i < clean.length; i++) {
            var index = alphabet.indexOf(clean.charAt(i));
            if (index === -1) return [];
            buffer = (buffer << 6) | index;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                bytes.push((buffer >> bits) & 255);
                buffer &= (1 << bits) - 1;
            }
        }
        return bytes;
    }

    function decodeButtonPath(payload, seedHex, roundCount) {
        var state = parseInt(seedHex, 16) >>> 0;
        var encoded = "";

        function step() {
            state = (multiply32(state, 1103515245) + 12345) >>> 0;
            return state;
        }

        for (var round = parseInt(roundCount, 10) || 0; round > 0; round--) step();
        var binary = decodeBase64(payload);
        for (var i = 0; i < binary.length; i++) {
            var value = binary[i] ^ ((step() >>> 16) & 255);
            encoded += "%" + (value < 16 ? "0" : "") + value.toString(16);
        }
        try {
            var text = decodeURIComponent(encoded);
            return text.indexOf("/file/") === 0 ? text : null;
        } catch (error) {
            return null;
        }
    }

    function parseEpisodeCards(html) {
        var cardPattern = /<[a-z0-9]+\b[^>]*\bdata-episode-number="\d+"[^>]*>/g;
        var all = [];
        var match;
        while ((match = cardPattern.exec(html)) !== null) all.push({ position: match.index, tag: match[0] });
        var marked = all.filter(function (c) { return /class="[^"]*\bep-card\b/.test(c.tag); });
        return (marked.length ? marked : all).map(function (c) {
            var number = parseInt(getAttr(c.tag, "data-episode-number"), 10);
            var start = parseInt(getAttr(c.tag, "data-range-start"), 10);
            var end = parseInt(getAttr(c.tag, "data-range-end"), 10);
            var seasonNumber = parseInt(getAttr(c.tag, "data-season-number"), 10);
            return {
                position: c.position,
                start: isNaN(start) ? number : start,
                end: isNaN(end) ? number : end,
                season: isNaN(seasonNumber) ? null : seasonNumber
            };
        });
    }

    function parseButtons(html, query) {
        var episodeCards = query.type === "movie" ? [] : parseEpisodeCards(html);
        var anchorPattern = /<a\b[^>]*\bdata-dl="[^"]+"[^>]*>[\s\S]*?<\/a>/g;
        var buttons = [];
        var match;
        while ((match = anchorPattern.exec(html)) !== null) {
            var openTag = openTagOf(match[0]);
            var data = getAttr(openTag, "data-dl");
            var seed = getAttr(openTag, "data-ds");
            if (!data || !/^[0-9a-fA-F]+$/.test(seed)) continue;
            var text = stripTags(match[0]);
            var bracket = text.match(/\[([^\]]+)\]/);
            var label = bracket ? bracket[1] : text;
            var quality = label.match(/(2160p|1080p|720p|4k)/i);
            if (!quality) continue;
            if (query.type !== "movie") {
                var owner = null;
                for (var i = 0; i < episodeCards.length; i++) {
                    if (episodeCards[i].position >= match.index) break;
                    owner = episodeCards[i];
                }
                if (!owner) continue;
                if (owner.season != null && owner.season !== query.season) continue;
                if (query.episode < owner.start || query.episode > owner.end) continue;
            }
            var size = label.match(/([\d.]+\s*(?:gb|mb|kb))/i);
            buttons.push({
                quality: /4k/i.test(quality[1]) ? "2160p" : quality[1].toLowerCase(),
                size: size ? size[1].trim() : "",
                label: label,
                data: data,
                seed: seed,
                rounds: getAttr(openTag, "data-dr")
            });
        }
        return buttons;
    }

    function isDirectFileUrl(url) {
        if (!/^https?:\/\//i.test(url)) return false;
        var host = url.replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
        if (host.indexOf("fsl-cdn") !== -1) return true;
        return /\.(mp4|mkv|webm)$/i.test(url.split("?")[0].split("#")[0]);
    }

    function parseFileLinks(html) {
        var links = [];
        var seen = Object.create(null);
        var anchorPattern = /<a\b[^>]*>/g;
        var match;
        while ((match = anchorPattern.exec(html)) !== null) {
            var href = getAttr(match[0], "href");
            if (!isDirectFileUrl(href) || seen[href]) continue;
            seen[href] = true;
            links.push({ url: href, btn: getAttr(match[0], "data-btn").trim() });
        }
        var raw = html.match(/https:\/\/fsl-cdn[^"'<>\s\\]+/g) || [];
        for (var i = 0; i < raw.length; i++) {
            var url = raw[i].replace(/&amp;/g, "&");
            if (seen[url]) continue;
            seen[url] = true;
            links.push({ url: url, btn: "" });
        }
        return links;
    }

    function parseRows(html) {
        var rows = [];
        var rowPattern = /<a\b[^>]*class="[^"]*\bdlh-arow\b[^"]*"[^>]*>[\s\S]*?<\/a>/g;
        var match;
        while (rows.length < 6 && (match = rowPattern.exec(html)) !== null) {
            var openTag = openTagOf(match[0]);
            var href = getAttr(openTag, "href");
            if (href.indexOf("/file/") !== 0) continue;
            var host = getAttr(openTag, "data-host").toLowerCase();
            var text = stripTags(match[0]);
            if (host ? host.indexOf("gphotos") === 0 || host.indexOf("telegram") === 0 : /TELEGRAM|GOOGLE|GP /i.test(text)) continue;
            rows.push({ href: href, host: host, btn: getAttr(openTag, "data-btn").trim() || host || text.slice(0, 24) || "Download" });
        }
        return rows;
    }

    function sectionLabel(host, rowBtn, anchorBtn, index) {
        if (host.indexOf("fsl") !== -1) return "Fsl";
        if (host.indexOf("mp4") !== -1) return "MP4";
        if (host.indexOf("oneclick") !== -1) return index === 0 ? "Fast Cloud" : index === 1 ? "Super Fast" : "Fast Cloud " + (index + 1);
        if (host.indexOf("instantcloud") !== -1) return "Fast Cloud";
        if (host.indexOf("mirror-") === 0) {
            var name = host.replace(/^mirror-/, "").replace(/[-_]?entry$/, "");
            return name.charAt(0).toUpperCase() + name.slice(1);
        }
        if (host.indexOf("xcloud") !== -1) return "XCloud";
        if (anchorBtn) return anchorBtn.slice(0, 24);
        if (host) return host.charAt(0).toUpperCase() + host.slice(1);
        return String(rowBtn || "Download").slice(0, 24);
    }

    function nameFromUrl(url) {
        var segment = url.split("?")[0].split("/").pop();
        try {
            return decodeURIComponent(segment);
        } catch (error) {
            return segment;
        }
    }

    function flatten(lists) {
        var flat = [];
        lists.forEach(function (list) {
            if (list) flat = flat.concat(list);
        });
        return flat;
    }

    function resolveButton(button) {
        var filePath = decodeButtonPath(button.data, button.seed, button.rounds);
        if (!filePath) return Promise.resolve([]);

        function toSources(html, host, rowBtn) {
            return parseFileLinks(html).map(function (link, i) {
                return {
                    url: link.url,
                    quality: button.quality,
                    size: button.size,
                    fileName: nameFromUrl(link.url) + " " + button.label,
                    section: sectionLabel(host, rowBtn, link.btn, i)
                };
            });
        }

        function follow(row, depth) {
            return fetchText(row.href).then(function (html) {
                var own = toSources(html, row.host, row.btn);
                var rows = depth > 1 ? [] : parseRows(html);
                return runAll(rows, function (inner) {
                    return follow(inner, depth + 1);
                }).then(function (lists) {
                    return own.concat(flatten(lists));
                });
            });
        }

        return fetchText(filePath).then(function (hub) {
            var own = toSources(hub, "", "Download");
            var rows = parseRows(hub);
            return runAll(rows, function (row) {
                return follow(row, 1);
            }).then(function (lists) {
                return own.concat(flatten(lists));
            });
        });
    }

    function parseSizeToBytes(text) {
        var match = String(text).match(/([\d.]+)\s*(gb|mb|kb)/i);
        if (!match) return 0;
        var value = parseFloat(match[1]);
        if (isNaN(value)) return 0;
        var unit = match[2].toLowerCase();
        return Math.round(value * (unit === "gb" ? 1073741824 : unit === "mb" ? 1048576 : 1024));
    }

    function describe(entry) {
        var src = (entry.fileName + " " + entry.quality).toLowerCase();
        var bullet = " \u2022 ";
        var audioTable = [
            [/ddp.?5[.\s]?1.*truehd.*7[.\s]?1|truehd.*7[.\s]?1.*ddp.?5[.\s]?1/, "DDP 5.1 + TrueHD 7.1"],
            [/ddp.?5[.\s]?1.*ddp.?7[.\s]?1|ddp.?7[.\s]?1.*ddp.?5[.\s]?1/, "DDP 5.1 + DDP 7.1"],
            [/ddp.?5[.\s]?1.*aac.?7[.\s]?1|aac.?7[.\s]?1.*ddp.?5[.\s]?1/, "DDP 5.1 + AAC 7.1"],
            [/ddp.?5[.\s]?1/, "DDP 5.1"],
            [/truehd/, "TrueHD 7.1"],
            [/aac.*7[.\s]?1|7[.\s]?1.*aac/, "AAC 7.1"],
            [/aac/, "AAC 5.1"]
        ];
        var languages = [
            [/\b(?:english|eng)\b/, "English"],
            [/\bhindi\b/, "Hindi"],
            [/\btamil\b/, "Tamil"],
            [/\btelugu\b/, "Telugu"],
            [/\bmalayalam\b/, "Malayalam"],
            [/\bkannada\b/, "Kannada"],
            [/\b(?:bengali|bangla)\b/, "Bengali"],
            [/\bpunjabi\b/, "Punjabi"],
            [/\bmarathi\b/, "Marathi"]
        ];
        var found = languages.filter(function (row) { return row[0].test(src); }).map(function (row) { return row[1]; });
        var audio = "";
        for (var i = 0; i < audioTable.length && !audio; i++) {
            if (audioTable[i][0].test(src)) audio = audioTable[i][1];
        }
        if (/\batmos\b/.test(src)) audio = audio ? audio + " Atmos" : "Atmos";

        var isRemux = /\bremux\b/.test(src);
        var source = isRemux || /\bblu[-\s]?ray\b/.test(src) ? "Blu-ray" : /\b(?:webrip|hdrip)\b/.test(src) ? "WEB-Rip" : "WEB-DL";
        var hdr = /\bhdr10(?:\+|p\b)/.test(src) ? "HDR10+" : /\bhdr10\b/.test(src) ? "HDR10" : /\bhdr\b/.test(src) ? "HDR" : /\bsdr\b/.test(src) ? "SDR" : "";
        var bitrate = entry.bytes && entry.runtime ? ((entry.bytes * 8) / (entry.runtime * 60) / 1000000).toFixed(1) + " Mbps" : "";
        var langLine = found.length ? [entry.quality.toUpperCase()].concat(found).join(bullet) : "";
        var sourceLine = [source, isRemux && "REMUX", /\bimax\b/.test(src) && "IMAX", entry.section, bitrate].filter(Boolean).join(bullet);
        var techLine = [
            /\b10[\s-]?bit\b/.test(src) && "10Bit",
            /\b(?:dv|dolby[\s-]?vision)\b/.test(src) && "DV",
            hdr,
            /\b(?:hevc|x265|h\.?265)\b/.test(src) ? "H.265" : "H.264",
            audio,
            entry.size
        ].filter(Boolean).join(bullet);
        return [langLine, sourceLine, techLine].filter(Boolean).join("\n");
    }

    function buildSortTag(rank) {
        var bits = rank.toString(2);
        while (bits.length < 20) bits = "0" + bits;
        return bits.split("").map(function (bit) {
            return bit === "1" ? "\uFEFF" : "\u200B";
        }).join("");
    }

    function rank(sources, runtime) {
        var seen = Object.create(null);
        var kept = sources.filter(function (s) {
            if (seen[s.url]) return false;
            seen[s.url] = true;
            return true;
        });
        kept.forEach(function (s, i) {
            s.index = i;
            s.runtime = runtime;
            s.bytes = parseSizeToBytes(s.size);
        });
        return kept.sort(function (a, b) {
            return (QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality]) || (b.bytes - a.bytes) || (a.index - b.index);
        });
    }

    function toStream(entry, position) {
        var tag = IS_SMART || (IS_TV && mediaType === "tv") ? "" : buildSortTag(position);
        var label = tag + [PROVIDER, entry.quality, entry.size].filter(Boolean).join(" \u2022 ");
        return {
            name: label,
            title: label,
            url: entry.url,
            quality: describe(entry),
            type: "mkv",
            headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/" }
        };
    }

    var BASE_URL = "";

    try {
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        return runAll(["base", "tmdb"], function (kind) {
            return kind === "base" ? fetchBaseUrl() : fetchJson(TMDB_API + "/" + query.type + "/" + query.id + "?api_key=" + TMDB_KEY);
        }).then(function (pair) {
            var details = pair[1];
            var title = details && (details.title || details.name);
            if (!pair[0] || !title) return [];
            BASE_URL = pair[0];
            var runtime = query.type === "tv"
                ? ((details.episode_run_time && details.episode_run_time[0]) || (details.last_episode_to_air && details.last_episode_to_air.runtime) || null)
                : (details.runtime || null);
            var year = parseInt(String(details.release_date || details.first_air_date || "").slice(0, 4), 10) || null;
            var expected = normalizeTitle(title);
            return fetchText("/search?q=" + encodeURIComponent(title)).then(function (html) {
                var cards = parseSearchResults(html, query.type).filter(function (card) {
                    return card.title === expected &&
                        isYearMatch(card.year, year) &&
                        (query.type === "movie" || card.season == null || card.season === query.season);
                });
                return runAll(cards, function (card) {
                    function load() {
                        return fetchText(card.path).then(function (page) {
                            var buttons = parseButtons(page, query);
                            return runAll(buttons, resolveButton).then(flatten);
                        });
                    }
                    return load().then(function (sources) {
                        if (sources.length) return sources;
                        return load();
                    });
                }).then(function (found) {
                    for (var i = 0; i < found.length; i++) {
                        if (found[i] && found[i].length) {
                            return rank(found[i], runtime).map(toStream);
                        }
                    }
                    return [];
                });
            });
        }).then(null, function () {
            return [];
        });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
