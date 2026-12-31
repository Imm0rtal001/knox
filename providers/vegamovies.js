function getStreams(tmdbId, mediaType, season, episode) {
    var PROVIDER = "VegaMovies";
    var CNFG_URL = "https://cdn.eclipsia.dpdns.org/config.json";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var IS_SMART = String(fetch).indexOf("__nuvioNativeFetch") !== -1;
    var BLOCKING = IS_TV && !IS_SMART;
    var SITES = [
        { key: "vegamovies", base: "https://vegamoviez.cv" }
    ];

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

    var pages = Object.create(null);
    var shared = Object.create(null);
    function once(key, task) {
        if (!shared[key]) shared[key] = task();
        return shared[key];
    }

    function buildQuery() {
        var isTv = mediaType === "tv";
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (!isTv && mediaType !== "movie") return null;
        if (isTv && (season == null || episode == null)) return null;
        return {
            type: mediaType,
            id: String(tmdbId),
            season: isTv ? parseInt(season, 10) : null,
            episode: isTv ? parseInt(episode, 10) : null
        };
    }

    function headersFor(referer, extra) {
        var headers = {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9"
        };
        if (referer) headers["Referer"] = referer;
        Object.keys(extra || {}).forEach(function (key) { headers[key] = extra[key]; });
        return headers;
    }

    function request(url, options) {
        return Promise.resolve().then(function () {
            return fetch(url, options);
        }).then(null, function () {
            return null;
        });
    }

    function fetchPage(url, headers, retries) {
        var key = url + "|" + (headers["Cookie"] || "");
        if (!pages[key]) pages[key] = loadPage(url, headers, retries);
        return pages[key];
    }

    function loadPage(url, headers, retries) {
        return request(url, { headers: headers }).then(function (res) {
            if (!res || !res.ok) return null;
            return res.text().then(function (text) {
                return { text: text, url: res.url || url };
            });
        }).then(null, function () {
            return null;
        }).then(function (page) {
            return page || !retries ? page : loadPage(url, headers, retries - 1);
        });
    }

    function fetchJson(url, options) {
        return request(url, options || { headers: headersFor() }).then(function (res) {
            return res && res.ok ? res.json() : null;
        }).then(null, function () {
            return null;
        });
    }

    function flatten(lists) {
        var out = [];
        for (var i = 0; i < lists.length; i++) out = out.concat(lists[i] || []);
        return out;
    }

    function originOf(url) {
        var m = /^https?:\/\/[^\/?#]+/i.exec(url || "");
        return m ? m[0] : "";
    }

    function hostOf(url) {
        return originOf(url).replace(/^https?:\/\//i, "").toLowerCase();
    }

    function toAbsoluteUrl(url, base) {
        if (/^https?:/i.test(url)) return url;
        return originOf(base) + (url.charAt(0) === "/" ? "" : "/") + url;
    }

    function decodeUrl(value) {
        try {
            return decodeURIComponent(value);
        } catch (e) {
            return value;
        }
    }

    function decodeBase64(value) {
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var input = String(value || "").replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+\/]/g, "");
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

    function decodeEntities(text) {
        var names = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
        return String(text || "").replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, function (all, name) {
            if (name.charAt(0) !== "#") return names[name.toLowerCase()];
            var code = name.charAt(1).toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
            return code === 8211 || code === 8212 ? "-" : code === 8217 ? "'" : String.fromCharCode(code);
        });
    }

    function parseAttributes(source) {
        var attrs = Object.create(null);
        var re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
        var m;
        while ((m = re.exec(source)) !== null) {
            attrs[m[1].toLowerCase()] = decodeEntities(m[2] || m[3] || m[4] || "");
        }
        return attrs;
    }

    function parseHtml(html) {
        var source = String(html || "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");
        var root = { tag: "#root", attrs: Object.create(null), parent: null, parts: [] };
        var all = [];
        var stack = [root];
        var voids = " area base br col embed hr img input link meta param source track wbr ";
        var re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|<[^>]*>|[^<]+|</g;
        var m;
        while ((m = re.exec(source)) !== null) {
            var top = stack[stack.length - 1];
            if (m[2] === undefined) {
                if (m[0].charAt(0) !== "<") top.parts.push(decodeEntities(m[0]));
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
            if (voids.indexOf(" " + tag + " ") === -1) stack.push(el);
        }
        return { root: root, all: all };
    }

    function textOf(node) {
        var out = "";
        for (var i = 0; i < node.parts.length; i++) {
            out += typeof node.parts[i] === "string" ? node.parts[i] : textOf(node.parts[i]);
        }
        return out;
    }

    function cleanText(node) {
        return textOf(node).replace(/\s+/g, " ").trim();
    }

    function hasClass(el, name) {
        return (" " + (el.attrs["class"] || "") + " ").indexOf(" " + name + " ") !== -1;
    }

    function descendants(node) {
        var out = [];
        node.parts.forEach(function (part) {
            if (typeof part !== "string") out = out.concat(part, descendants(part));
        });
        return out;
    }

    function scopeOf(doc, classes) {
        for (var i = 0; i < classes.length; i++) {
            var found = doc.all.filter(function (el) { return hasClass(el, classes[i]); });
            if (found.length) return found[0];
        }
        return doc.all.filter(function (el) { return el.tag === "article"; })[0] || doc.root;
    }

    function linkOf(anchor) {
        var buttons = descendants(anchor).filter(function (el) { return el.tag === "button"; });
        var href = (anchor.attrs.href || "").trim();
        return {
            label: cleanText(buttons.length ? buttons[0] : anchor),
            href: href,
            junk: /vglist|t\.me|telegram|imdb\.com|google\.com\/search|whatsapp|share|facebook|twitter|pinterest|report|hubcloud\.(foo|cx)|\/admin|login|signup|\bidm\b|\bida\b|category|\/tag\/|\/author\/|\/page\//i.test(href)
        };
    }

    function serverLinks(nodes) {
        var anchors = [];
        nodes.forEach(function (node) {
            anchors = anchors.concat((node.tag === "a" ? [node] : []), descendants(node).filter(function (el) { return el.tag === "a"; }));
        });
        return anchors.map(linkOf).filter(function (link) {
            return link.label && /^https?:/i.test(link.href) && /nexdrive|vcloud|vegadrive|fastdl|hubcloud|pixeldrain|gpdl|\.r2\.dev|\.r2\.cloudflarestorage\.com|buzzserver|10gbps/i.test(link.href) && !/megaup|viking|vik1ng|telegram|t\.me/i.test(link.href)
                && !link.junk && !/batch|zip\b|\.rar|\.7z/i.test(link.label);
        });
    }

    function normalizeTitle(value) {
        return String(value || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
    }

    function postName(title) {
        var name = decodeEntities(title)
            .replace(/^\s*download\s+/i, "")
            .replace(/^\s*\[[^\]]*\]\s*/, "")
            .replace(/[(\[{]\s*(season|s\d{1,2}(?:e\d{1,3})?|\d{4}|hindi|dual|multi|english|korean|chinese|tamil|telugu|org)\b.*$/i, "")
            .replace(/\(?\b(19|20)\d{2}\b.*$/, "")
            .replace(/\b(season\s*\d|s\d{1,2}(?:e\d{1,3})?\b|\[|\{|480p|720p|1080p|2160p|hindi|english|dual audio|web-?dl|bluray).*$/i, "");
        return normalizeTitle(name) || normalizeTitle(decodeEntities(title).replace(/^\s*download\s+/i, "").split("(")[0]);
    }

    function isWanted(title, info, query) {
        title = decodeEntities(title);
        var name = postName(title);
        if (info.names.indexOf(name) === -1) return false;
        if (query.type === "movie") {
            var year = /\((19|20)\d{2}\)/.exec(title);
            if (/season\s*\d/i.test(title)) return false;
            return !year || !info.year || Math.abs(parseInt(year[0].slice(1), 10) - info.year) <= 1;
        }
        var range = /season\s*(\d{1,2})\s*(?:-|\u2013|to)\s*(\d{1,2})/i.exec(title);
        if (range) return query.season >= Number(range[1]) && query.season <= Number(range[2]);
        var mark = /season\s*(\d{1,2})|\bs(\d{1,2})(?!\d)/i.exec(title);
        return !mark || Number(mark[1] || mark[2]) === query.season;
    }

    function fetchTmdbInfo(query) {
        var url = TMDB_API + "/" + query.type + "/" + query.id + "?api_key=" + TMDB_KEY + "&append_to_response=external_ids";
        return fetchJson(url).then(function (data) {
            if (!data) return null;
            var titles = [data.title || data.name, data.original_title || data.original_name].filter(Boolean);
            if (!titles.length) return null;
            return {
                titles: titles,
                names: titles.map(normalizeTitle).filter(Boolean),
                year: parseInt(String(data.release_date || data.first_air_date || "").slice(0, 4), 10) || null,
                imdb: (data.external_ids && data.external_ids.imdb_id) || data.imdb_id || null
            };
        });
    }

    function searchSite(site, info, query) {
        var term = info.titles[0];

        function attempt(endpoint, left) {
            var suffix = endpoint === "search.php" ? "&page=1&per_page=15" : "&page=1";
            var url = site.base + "/" + endpoint + "?q=" + encodeURIComponent(term) + suffix;
            var headers = headersFor(site.base + "/search.html?q=" + encodeURIComponent(term));
            return fetchJson(url, { headers: headers }).then(function (data) {
                if (data && data.hits) return data.hits;
                return left ? attempt(endpoint, left - 1) : null;
            });
        }

        function searchCurrentBase() {
            return attempt("ts-search.php", IS_TV ? 0 : 2).then(function (hits) {
                return hits || attempt("search.php", IS_TV ? 0 : 1);
            });
        }

        function fallback() {
            return once("config", function () { return fetchJson(CNFG_URL); }).then(function (data) {
                var entry = data && data[site.key];
                var base = String((entry && entry.base_url) || "").trim().replace(/\/+$/, "");
                if (!/^https?:\/\//i.test(base) || base === site.base) return [];
                site.base = base;
                return searchCurrentBase();
            });
        }

        return searchCurrentBase().then(function (hits) {
            return hits || fallback();
        }).then(function (hits) {
            hits = hits || [];
            return hits.map(function (hit) { return (hit && hit.document) || {}; }).filter(function (doc) {
                return doc.permalink && isWanted(String(doc.post_title || ""), info, query);
            }).slice(0, 3).map(function (doc) {
                return { url: toAbsoluteUrl(doc.permalink, site.base), base: site.base, key: site.key };
            });
        });
    }

    function parseDetail(html, url, query) {
        var content = scopeOf(parseHtml(html), ["page-body", "entry-content", "post-content"]);
        var groups = [];
        var group = null;
        var open = null;

        descendants(content).forEach(function (el) {
            if (/^h[1-5]$/.test(el.tag)) {
                var label = cleanText(el);
                var mark = /season\s*(\d{1,2})|\bS(\d{1,2})(?!\d)/i.exec(label);
                var num = mark ? Number(mark[1] || mark[2]) : null;
                group = null;
                if (num !== null && !/\b(360p|480p|720p|1080p|1440p|2160p|4K|60FPS)\b/i.test(label)) open = num;
                group = { label: label, season: num !== null ? num : open, urls: [] };
                groups.push(group);
                return;
            }
            if (!group || el.tag !== "a") return;
            serverLinks([el]).forEach(function (link) { group.urls.push(link.href); });
        });

        groups = groups.filter(function (item) { return item.urls.length; });
        if (query.type === "movie") return groups;
        var urlSeason = /(?:season-?|[-\/]s(?=\d))0*(\d{1,2})/i.exec(url);
        var marked = groups.some(function (item) { return item.season !== null; });
        var fallback = !marked && urlSeason ? Number(urlSeason[1]) : 1;
        return groups.filter(function (item) {
            return (item.season !== null ? item.season : fallback) === query.season;
        });
    }

    function loadPost(post, info, query) {
        return fetchPage(post.url, headersFor(post.base + "/"), 1).then(function (page) {
            if (!page) return [];
            var imdb = /imdb\.com\/title\/(tt\d+)/.exec(page.text);
            if (query.type === "movie" && imdb && info.imdb && imdb[1] !== info.imdb) return [];
            return parseDetail(page.text, post.url, query);
        });
    }

    function fetchDrivePage(url) {
        return fetchPage(url, headersFor("https://nexdrive.beer/"), 1).then(function (page) {
            if (!page || /file (is )?deleted|file not found/i.test(page.text)) return null;
            var scope = scopeOf(parseHtml(page.text), ["entry-inner", "entry", "post-inner"]);
            var episodes = Object.create(null);
            var servers = [];
            var current = null;
            var zip = false;
            var count = 0;
            descendants(scope).forEach(function (el) {
                if (/^h[345]$/.test(el.tag)) {
                    var text = textOf(el);
                    var mark = /episodes?\s*:?\s*0*(\d{1,3})/i.exec(text);
                    if (!mark) return;
                    current = Number(mark[1]);
                    zip = /episodes?\s*:?\s*\d+\s*(?:to|-|\u2013|&)\s*\d+/i.test(text);
                    return;
                }
                if (el.tag !== "a" || zip) return;
                serverLinks([el]).forEach(function (link) {
                    servers.push(link);
                    if (current === null) return;
                    if (!episodes[current]) {
                        episodes[current] = [];
                        count++;
                    }
                    episodes[current].push(link);
                });
            });
            return { servers: servers, episodes: episodes, count: count };
        });
    }

    function targetsOf(page, query, nested) {
        if (query.type === "movie") return page.servers;
        if (page.count) return page.episodes[query.episode] || [];
        return nested || query.episode === 1 ? page.servers : [];
    }

    function serverNameOf(label, href) {
        var text = label.toLowerCase();
        var link = href.toLowerCase();
        var rules = [
            [/fslv2|fsl v2|fsl2/, "FSLv2"],
            [/fsl/, "FSL"],
            [/pixel ?server|pixeldrain/, "PixelDrain"],
            [/10gbps/, "10Gbps"],
            [/buzzserver/, "BuzzServer"],
            [/instant (download|dl)/, "Instant Download"],
            [/vegadrive|v-drive|skydrop/, "V-Drive"],
            [/v-?cloud/, "V-Cloud"]
        ];
        for (var i = 0; i < rules.length; i++) {
            if (rules[i][0].test(text)) return rules[i][1];
        }
        if (link.indexOf(".r2.cloudflarestorage.com") !== -1) return "FSLv2";
        if (link.indexOf(".r2.dev") !== -1) return "FSL";
        if (link.indexOf("pixeldrain") !== -1) return "PixelDrain";
        return link.indexOf("gpdl") !== -1 ? "10Gbps" : null;
    }

    function server(name, url) {
        return url && /^https?:\/\//i.test(url) ? [{ name: name, url: url }] : [];
    }

    function pixelUrl(href) {
        return originOf(href) + "/api/file/" + href.split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").pop();
    }

    function gpdlServers(url) {
        return once("gpdl " + url, function () {
            return request(url, { headers: headersFor() });
        }).then(function (res) {
            var m = res && /[?&]link=([^&]+)/.exec(res.url || "");
            if (!m) return [];
            return server("10Gbps", m[1].indexOf("%") !== -1 ? decodeUrl(m[1]) : m[1]);
        });
    }

    function buttonServers(html) {
        var links = parseHtml(html).all.filter(function (el) { return el.tag === "a"; }).map(linkOf);
        var hidden = /var\s+pxl\s*=\s*["']([^"']+)["']/.exec(html);
        if (hidden && hidden[1].indexOf("pixeldrain") !== -1) links.push({ label: "PixelDrain", href: hidden[1] });
        return runAll(links.filter(function (link) {
            return link.label && /^https?:/i.test(link.href) && !link.junk;
        }), function (link) {
            var name = serverNameOf(link.label, link.href);
            if (!/^(FSLv2|FSL|10Gbps|PixelDrain)$/.test(name || "")) return [];
            if (name === "FSL" && /\.r2\.dev$/i.test(hostOf(link.href))) return [];
            if (name === "10Gbps") return gpdlServers(link.href);
            return server(name, name === "PixelDrain" ? pixelUrl(link.href) : link.href);
        }).then(flatten);
    }

    function tokenTarget(html) {
        var token = /var\s+url\s*=\s*atob\s*\(\s*atob\s*\(\s*['"]([^'"]+)['"]/.exec(html);
        if (token) return decodeBase64(decodeBase64(token[1])).trim();
        var plain = /var\s+url\s*=\s*['"](http[^'"]+)['"]/.exec(html);
        return plain ? plain[1] : "";
    }

    function vcloudServers(url) {
        var cookie = { "Cookie": "xla=s4t" };

        function open(target) {
            if (!/^https?:\/\//i.test(target)) return [];
            return fetchPage(target, headersFor(originOf(target), cookie), 1).then(function (page) {
                return page ? buttonServers(page.text) : [];
            });
        }

        return fetchPage(url, headersFor(null, cookie), 1).then(function (first) {
            if (!first) return [];
            var target = tokenTarget(first.text);
            if (target) return open(target);
            var hop = /<div[^>]*class=["'][^"']*\bmain\b[\s\S]*?<h4[^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i.exec(first.text);
            if (!hop) return [];
            var base = originOf(first.url);
            return fetchPage(toAbsoluteUrl(decodeEntities(hop[1]), base), headersFor(base, cookie), 1).then(function (next) {
                return next ? open(tokenTarget(next.text)) : [];
            });
        });
    }

    function hubcloudServers(url) {
        return fetchPage(url, headersFor(), 1).then(function (page) {
            if (!page) return [];
            var doc = parseHtml(page.text);
            var header = doc.all.filter(function (el) { return hasClass(el, "card-header"); })[0];
            if (header && /\.(zip|rar|7z)\s*$/i.test(cleanText(header))) return [];
            var anchors = doc.all.filter(function (el) { return el.tag === "a" && /^https?:/i.test(el.attrs.href || ""); });
            var button = anchors.filter(function (el) { return el.attrs.id === "download"; })[0];
            var script = /var url = '([^']+)'/.exec(page.text);
            var other = anchors.filter(function (el) { return el.attrs.href.indexOf("hubcloud.php") !== -1; })[0];
            var target = button ? button.attrs.href : script ? script[1] : other ? other.attrs.href : "";
            if (!target) return [];
            return fetchPage(toAbsoluteUrl(target.trim(), page.url), headersFor(page.url), 1).then(function (next) {
                return next ? buttonServers(next.text) : [];
            });
        });
    }

    function sleep(ms) {
        if (typeof setTimeout !== "function") return Promise.resolve();
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function vdriveServers(url) {
        var token = url.split("?")[0].split("#")[0].split(/\/(?:s|d)\//).pop().split("/")[0];
        var jar = Object.create(null);
        if (!token || token === url) return Promise.resolve([]);

        function call(target, referer, accept) {
            var headers = headersFor(referer);
            var cookie = Object.keys(jar).map(function (key) { return key + "=" + jar[key]; }).join("; ");
            if (accept) headers["Accept"] = accept;
            if (cookie) headers["Cookie"] = cookie;
            return request(target, { headers: headers }).then(function (res) {
                if (!res) return null;
                var raw = (res.headers && res.headers.get("set-cookie")) || "";
                var re = /(?:^|,\s*)([^=;,\s]+)=([^;,]*)/g;
                var m;
                while ((m = re.exec(raw)) !== null) jar[m[1]] = m[2];
                return res.text().then(function (text) {
                    var data = null;
                    try {
                        data = JSON.parse(text);
                    } catch (e) {
                        data = null;
                    }
                    return { status: res.status, text: text, data: data, url: res.url || target };
                });
            });
        }

        function waitFor(data) {
            return sleep(Math.min((data && data.retry_after_ms) || 600, 600));
        }

        return call(url, "https://nexdrive.beer/").then(function (page) {
            if (!page || page.status === 403) return [];
            var base = originOf(page.url);
            var referer = base + "/d/" + token + "/skydrop";

            function prepare(target, left) {
                return call(target, referer, "application/json").then(function (res) {
                    if (!res || res.status < 200 || res.status > 299) return false;
                    if ((res.data && res.data.ready === true) || !left) return true;
                    return waitFor(res.data).then(function () { return prepare(target, left - 1); });
                });
            }

            function download(left) {
                return call(base + "/download-link/" + token + "/skydrop", referer, "application/json").then(function (res) {
                    if (!res) return [];
                    var link = (res.data && res.data.download_url) || "";
                    if (res.status === 200 && /^http/i.test(link)) return server("V-Drive", link);
                    if (res.status !== 202 || !left) return [];
                    return waitFor(res.data).then(function () { return download(left - 1); });
                });
            }

            return call(referer, base + "/s/" + token).then(function (gate) {
                if (!gate || gate.status !== 200) return [];
                var found = /["']([^"']*__vega_bridge(?:\\?\/)prepare(?:\\?\/)[^"']+)["']/.exec(gate.text);
                if (!found) return [];
                var prepareUrl = toAbsoluteUrl(found[1].replace(/\\\//g, "/"), base);
                return prepare(prepareUrl, 2).then(function (ok) {
                    return ok ? download(2) : [];
                });
            });
        });
    }

    function resolveServers(href) {
        var host = hostOf(href);
        var link = href.toLowerCase();
        if (host.indexOf("vcloud") !== -1) return vcloudServers(href);
        if (host.indexOf("vegadrive") !== -1) return IS_TV ? [] : vdriveServers(href);
        if (host.indexOf("gpdl") !== -1) return gpdlServers(href);
        if (host.indexOf("hubcloud") !== -1) return hubcloudServers(href);
        if (link.indexOf(".r2.cloudflarestorage.com") !== -1) return server("FSLv2", href);
        return link.indexOf("pixeldrain") !== -1 ? server("PixelDrain", pixelUrl(href)) : [];
    }

    function qualityOf(text) {
        var m = /\b(2160|1440|1080|720|480|360)p/i.exec(text);
        if (m) return m[1] + "p";
        return /\b(4k|uhd)\b/i.test(text) ? "2160p" : "Auto";
    }

    function resolveJobs(groups, query) {
        function resolveOnce(url) {
            return once("link " + url, function () {
                return Promise.resolve().then(function () { return resolveServers(url); });
            });
        }

        function follow(job, depth) {
            var isDrive = /nexdrive/i.test(job.url);
            if (depth > 0 && !isDrive) return resolveOnce(job.url);
            if (depth > 1) return [];
            return fetchDrivePage(job.url).then(function (page) {
                if (!page) return [];
                return runAll(targetsOf(page, query, depth > 0), function (link) {
                    return follow({ url: link.href }, depth + 1);
                }).then(flatten);
            });
        }

        var jobs = flatten(groups.map(function (group) {
            return group.urls.map(function (url) { return { url: url, group: group }; });
        }));

        function resolveJob(job) {
            return Promise.resolve(follow(job, 0)).then(function (servers) {
                var label = job.group.label;
                var extras = [];
                if (/english with subtitles/i.test(label)) extras.push("English");
                if (/\bDV\b|dolby|hybrid/i.test(label)) extras.push("DV");
                return servers.map(function (item) {
                    return { server: item.name, url: item.url, quality: qualityOf(label), extras: extras, label: label };
                });
            });
        }

        function gather(list) {
            return runAll(list, resolveJob).then(flatten);
        }

        function isLow(job) {
            var quality = qualityOf(job.group.label);
            return quality !== "Auto" && parseInt(quality, 10) < (query.type === "movie" ? 1080 : 720);
        }

        return gather(jobs.filter(function (job) { return !isLow(job); })).then(function (rows) {
            if (rows.some(function (row) { return row.quality !== "Auto"; })) return rows;
            return gather(jobs.filter(isLow)).then(function (lower) {
                return rows.concat(lower);
            });
        }).then(function (rows) {
            return rankRows(rows).map(toStream);
        });
    }

    function rankRows(rows) {
        var order = ["2160p", "1440p", "1080p", "720p", "480p", "360p", "Auto"];
        var urls = Object.create(null);
        var slots = Object.create(null);
        return rows.filter(function (row) {
            var slot = row.server + "|" + row.quality + "|" + row.extras.join("|");
            if (urls[row.url] || slots[slot]) return false;
            urls[row.url] = true;
            slots[slot] = true;
            return true;
        }).map(function (row, index) {
            return { row: row, index: index };
        }).sort(function (a, b) {
            return order.indexOf(a.row.quality) - order.indexOf(b.row.quality) || a.index - b.index;
        }).map(function (item) {
            return item.row;
        });
    }

    function buildSortTag(rank) {
        var bits = (rank + 1).toString(2);
        while (bits.length < 20) bits = "0" + bits;
        return bits.split("").map(function (bit) {
            return bit === "1" ? "\uFEFF" : "\u200B";
        }).join("");
    }

    function languageOf(t) {
        if (/dual|hindi\-eng|eng\-hin/i.test(t)) return "English \u2022 Hindi";
        var parts = [];
        if (/english|eng/i.test(t)) parts.push("English");
        if (/hindi|hin/i.test(t)) parts.push("Hindi");
        return parts.join(" \u2022 ") || "English";
    }

    function audioOf(t) {
        var audio = "AAC";
        var am = t.match(/(TrueHD\s*7\.1|DDP\s*7\.1|DDP\s*5\.1|DD\s*5\.1|5\.1|AAC)/i);
        if (am) {
            audio = am[1].toUpperCase().replace(/\s+/g, "");
            if (audio === "5.1") audio = "DDP5.1";
            if (audio.indexOf("TRUEHD") !== -1) audio = "TrueHD 7.1";
        } else if (/dolby\s*digital|dd/i.test(t)) {
            audio = "Dolby Digital";
        }
        if (/atmos/i.test(t)) audio += " \u2022 Atmos";
        return audio;
    }

    function toStream(row, rank) {
        var tag = IS_SMART || (IS_TV && mediaType === "tv") ? "" : buildSortTag(rank);
        var t = row.label.replace(/[\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
        var sizeM = t.match(/\[\s*(\d+(?:\.\d+)?\s*[MG]B)(?:\/E)?\s*\]/i);
        var source = /bluray|blu\-ray|bdrip/i.test(t) ? "Blu-ray" : /hdrip|webrip/i.test(t) ? "WEBRip" : "WEB-DL";
        var imax = /imax/i.test(t) ? " \u2022 IMAX" : "";
        var range = /dolby\s*vision|dovi|\bDV\b/i.test(t) ? "Dolby Vision" : /hdr10\+/i.test(t) ? "HDR10+" : /hdr10/i.test(t) ? "HDR10" : /hdr/i.test(t) ? "HDR" : /10\s*\-?bit/i.test(t) ? "10-Bit" : /sdr/i.test(t) ? "SDR" : "";
        var codec = /hevc|x265|h\.?265/i.test(t) ? "H.265" : /av1/i.test(t) ? "AV1" : "H.264";
        var name = tag + PROVIDER + " \u2022 " + row.quality + imax + " \u2022 " + row.server;
        var line1 = languageOf(t) + (sizeM ? " \u2022 " + sizeM[1].trim() : "");
        var line2 = source + " \u2022 " + audioOf(t) + (range ? " \u2022 " + range : "") + " \u2022 " + codec;
        return {
            name: name,
            title: name,
            url: row.url,
            quality: row.quality + " \u2022 " + line1 + "\n" + line2,
            headers: { "User-Agent": USER_AGENT }
        };
    }

    try {
        var query = buildQuery();
        if (!query) return Promise.resolve([]);

        return fetchTmdbInfo(query).then(function (info) {
            if (!info) return [];
            return runAll(SITES, function (site) {
                return searchSite(site, info, query).then(function (posts) {
                    return runAll(posts, function (post) { return loadPost(post, info, query); }).then(flatten);
                });
            }).then(function (lists) {
                return resolveJobs(flatten(lists), query);
            });
        }).then(null, function () {
            return [];
        });
    } catch (e) {
        return Promise.resolve([]);
    }
}

module.exports = { getStreams: getStreams };
