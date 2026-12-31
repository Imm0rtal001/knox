const cheerio = require('cheerio-without-node-native');
const PROVIDER = "Rogmovies";
const BASE_URL = "https://rogmovies.hair";
const TMDB_API = "https://api.themoviedb.org/3";
const TMDB_API_KEY = (typeof process !== 'undefined' && process.env && process.env.TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
const HC_URL = "https://hubcloud.mov";
const VC_URL = "https://vcloud.my";
const MAX_1080P = 4;
const ALLOWED_Q = ['2160p', '4k', '1440p', '1080p'];
const Q_WEIGHTS = { '2160p': 4, '4k': 4, '1440p': 3, '1080p': 2, '720p': 1, 'HD': 0 };
const EXCLUDED = ['filepress', 'gdtot', 'dropgalaxy', 'gdflix', 'gdlink'];
const MOBILE_UAS = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Mobile Safari/537.36'
];

const pickUA = () => MOBILE_UAS[Math.floor(Math.random() * MOBILE_UAS.length)];

const jsonHdrs = () => ({
    "User-Agent": pickUA(),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": BASE_URL + "/"
});

const htmlHdrs = (referer) => ({
    "User-Agent": pickUA(),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": referer || BASE_URL + "/"
});

const origin = url => { try { const p = url.split('//'); return p[0] + '//' + p[1].split('/')[0]; } catch (e) { return url; } };
const fixUrl = url => !url ? '' : url.startsWith('https://') ? url : url.startsWith('http://') ? 'https://' + url.slice(7) : url.startsWith('//') ? 'https:' + url : BASE_URL + (url.startsWith('/') ? '' : '/') + url;
const normalizeQ = q => { if (!q) return null; const l = q.toLowerCase(); return (l === '4k' || l === '4kp') ? '2160p' : ALLOWED_Q.includes(l) ? l : null; };
const parseQ = t => { const m = String(t || '').match(/(2160|1080|720|480|1440)\s*P/i); return m ? m[1].toLowerCase() + 'p' : /4K|UHD/i.test(t) ? '2160p' : /1440|2K/i.test(t) ? '1440p' : 'HD'; };
const parseQOrFallback = (t, fb) => { const q = parseQ(t); return q !== 'HD' ? q : (fb || 'HD'); };
const decodeEnt = s => (s || '').replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, '-').replace(/&#038;|&amp;/g, '&').replace(/&#8217;/g, "'").replace(/&quot;/g, '"');

function getSortTag(rank) {
    const inv = 4 - Math.max(0, Math.min(4, rank));
    let bin = inv.toString(2);
    while (bin.length < 20) bin = '0' + bin;
    return bin.split('').map(b => b === '1' ? '\uFEFF' : '\u200B').join('');
}

async function fetchSafe(url, opts = {}) {
    try {
        return await fetch(url, {
            ...opts,
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
                "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.5",
                ...(opts.headers || {})
            }
        });
    } catch (e) {
        console.error(`[${PROVIDER}] fetch failed for ${url}:`, e.message || e);
        return null;
    }
}

const fetchJson = async (url, opts = {}) => {
    try {
        const r = await fetchSafe(url, opts);
        if (!r || !r.ok) return null;
        return await r.json();
    } catch (e) {
        console.error(`[${PROVIDER}] JSON parse failed for ${url}:`, e.message || e);
        return null;
    }
};

const fetchHtml = async (url, opts = {}) => {
    try {
        const r = await fetchSafe(url, opts);
        if (!r || !r.ok) return null;
        return cheerio.load(await r.text());
    } catch (e) {
        console.error(`[${PROVIDER}] HTML fetch failed for ${url}:`, e.message || e);
        return null;
    }
};

function makeStream(ctx, hostHint, title, url, quality, headers, mediaInfo, fallbackQ = 'HD') {
    if (!url || !url.startsWith('https://')) return null;
    const nq = normalizeQ(quality) || normalizeQ(fallbackQ);
    if (!nq || (nq === '1080p' && ctx.count1080p >= MAX_1080P)) return null;

    const t = decodeEnt(title || '').replace(/[\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const sizeM = t.match(/\[\s*(\d+(?:\.\d+)?\s*[MG]B)\s*\]/i);
    const sizeStr = sizeM ? sizeM[1].trim() : null;
    const src = /bluray|blu\-ray|bdrip/i.test(t) ? 'Blu-ray' : /hdrip|webrip/i.test(t) ? 'WEBRip' : 'WEB-DL';
    const imax = /imax/i.test(t) ? ' • IMAX' : '';
    const range = /dolby\s*vision|dovi/i.test(t) ? 'Dolby Vision' : /hdr10/i.test(t) ? 'HDR10' : /hdr/i.test(t) ? 'HDR' : /10bit|10\-bit/i.test(t) ? '10-Bit' : /sdr/i.test(t.toLowerCase()) ? 'SDR' : '';
    const codec = /hevc|x265|h265/i.test(t) ? 'H.265' : 'H.264';

    let audio = 'AAC';
    const am = t.match(/(TrueHD\s*7\.1|DDP\s*7\.1|DDP\s*5\.1|DD\s*5\.1|5\.1|AAC)/i);
    if (am) {
        audio = am[1].toUpperCase().replace(/\s+/g, '');
        if (audio === '5.1') audio = 'DDP5.1';
        if (audio.includes('TRUEHD')) audio = 'TrueHD 7.1';
    } else if (/dolby\s*digital|dd/i.test(t)) audio = 'Dolby Digital';
    if (/atmos/i.test(t)) audio += ' • Atmos';

    const langs = /dual|hindi\-eng|eng\-hin/i.test(t) ? 'English • Hindi' : ([/english|eng/i.test(t) && 'English', /hindi|hin/i.test(t) && 'Hindi'].filter(Boolean).join(' • ') || 'English');
    const lUrl = url.toLowerCase();
    const host = (lUrl.includes('hubcloud') || lUrl.includes('/hub2/') || lUrl.includes('homelander.buzz') || lUrl.includes('whistle.lat') || lUrl.includes('mandalorian.buzz'))
        ? 'HubCloud'
        : (lUrl.includes('.r2.dev') || lUrl.includes('vcloud'))
            ? 'vCloud'
            : lUrl.includes('.workers.dev')
                ? 'Worker'
                : (hostHint || '');

    if (nq === '1080p') ctx.count1080p++;

    const sortTag = getSortTag(Q_WEIGHTS[nq] || 0);
    const shortLabel = `${PROVIDER} • ${nq.toUpperCase()}${imax}${host ? ' • ' + host : ''}`;
    const detailLine1 = `${langs}${sizeStr ? ' • ' + sizeStr : ''}`;
    const detailLine2 = `${src} • ${audio}${range ? ' • ' + range : ''} • ${codec}`;

    return {
        name: sortTag + shortLabel,
        title: sortTag + shortLabel,
        quality: nq + ' \u2022 ' + detailLine1 + '\n' + detailLine2,
        language: langs,
        url,
        headers: headers || { "Referer": BASE_URL + "/" }
    };
}

const dedupe = streams => { const s = new Set(); return (streams || []).filter(x => x && x.url && !s.has(x.url) && s.add(x.url)); };
const isHubVc = s => {
    if (!s || !s.url) return false;
    const l = s.url.toLowerCase();
    return l.includes('hubcloud') || l.includes('vcloud') || l.includes('/hub2/') ||
        l.includes('homelander.buzz') || l.includes('whistle.lat') || l.includes('mandalorian.buzz') ||
        l.includes('.r2.dev') || l.includes('.workers.dev') ||
        (s.name && (s.name.includes('HubCloud') || s.name.includes('vCloud') || s.name.includes('Worker')));
};

function isStrictMatch(reqTitle, reqYear, scrTitle, scrYear, alts = []) {
    if (!scrTitle) return false;
    const sc = scrTitle.toLowerCase().replace(/download\s*/gi, '').replace(/[^a-z0-9\s]/g, ' ').trim().replace(/\s+/g, ' ');
    if (![reqTitle, ...alts].filter(Boolean).some(t => { const c = t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().replace(/\s+/g, ' '); return c && (sc.includes(c) || sc.startsWith(c)); })) return false;
    if (reqYear && scrYear && !isNaN(parseInt(reqYear)) && !isNaN(parseInt(scrYear)) && Math.abs(parseInt(reqYear) - parseInt(scrYear)) > 1) return false;
    return true;
}

async function getTMDBInfo(tmdbId, mediaType) {
    const t = mediaType === 'tv' ? 'tv' : 'movie';
    if (!TMDB_API_KEY || TMDB_API_KEY === 'YOUR_TMDB_API_KEY') {
        console.error(`[${PROVIDER}] TMDB_API_KEY is not configured.`);
        return { title: String(tmdbId), year: null, imdbId: null, altTitles: [] };
    }
    try {
        const d = await fetchJson(`${TMDB_API}/${t}/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=external_ids,alternative_titles`);
        if (d) {
            const alts = ((d.alternative_titles && (d.alternative_titles.titles || d.alternative_titles.results)) || []).map(x => String(x.title || ''));
            return {
                title: t === 'tv' ? d.name : d.title,
                year: (d.first_air_date || d.release_date || '').split('-')[0],
                imdbId: d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || null,
                altTitles: alts
            };
        }
    } catch (e) {
        console.error(`[${PROVIDER}] getTMDBInfo failed:`, e.message || e);
    }
    return { title: String(tmdbId), year: null, imdbId: null, altTitles: [] };
}

async function searchByTitle(query, year) {
    if (!query) return [];
    const fullQuery = year ? `${query} ${year}` : query;
    const d = await fetchJson(`${BASE_URL}/search.php?q=${encodeURIComponent(fullQuery)}&page=1&per_page=15`, { headers: jsonHdrs() });
    if (!d || !d.hits || !d.hits.length) return [];
    return d.hits.map(h => {
        const doc = h.document || {}, title = (doc.post_title || '').replace(/Download\s*/gi, '').trim();
        return {
            postId: String(doc.id || ''),
            title,
            permalink: doc.permalink || '',
            imdbId: doc.imdb_id || '',
            year: (Array.isArray(doc.category) ? doc.category.find(c => /^(19|20)\d{2}$/.test(String(c).trim())) : null) || (title.match(/\b(19|20)\d{2}\b/) || [null])[0]
        };
    });
}

async function fetchPostContent(postId, link) {
    if (!postId) return null;
    try {
        const r = await fetchSafe(`${BASE_URL}/wp-json/wp/v2/posts/${postId}`, { headers: jsonHdrs() });
        if (r && r.ok) {
            const json = await r.json();
            if (json && json.content && json.content.rendered && /nexdrive|vcloud|hubcloud|fastdl|genxfm/i.test(json.content.rendered))
                return { title: (json.title && json.title.rendered || '').replace(/Download\s*/gi, '').trim(), html: json.content.rendered };
        }
    } catch (e) { }
    try {
        const $ = await fetchHtml(link ? fixUrl(link) : `${BASE_URL}/?p=${postId}`, { headers: htmlHdrs() });
        if ($) {
            const html = $('.entry-content').html() || $('.post-content').html();
            if (html) return { title: $('title').text().replace(/Download\s*/gi, '').trim(), html };
        }
    } catch (e) { }
    return null;
}

function extractNexdriveLinks(html) {
    if (!html) return [];
    const $ = cheerio.load(html), seen = new Set(), links = [];
    $('a[href*="nexdrive"], a[href*="genxfm"], a[href*="fastdl"], a[href*="vcloud"], a[href*="hubcloud"]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href || !href.startsWith('https://') || seen.has(href)) return;
        const text = ($(el).text() || '').trim();
        if (EXCLUDED.some(e => text.toLowerCase().includes(e))) return;
        seen.add(href);
        let quality = 'HD', label = text || 'Download';
        const pos = html.indexOf(href);
        if (pos > 0) {
            const before = html.substring(Math.max(0, pos - 3000), pos);
            const hms = before.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi);
            if (hms && hms.length) { const hctx = hms[hms.length - 1].replace(/<[^>]*>/g, '').trim().replace(/Download/ig, ''); if (hctx.length > 5) label = hctx; }
            let last = null, li = -1, m, qp = /(?:^|>|\s)(\d{3,4}p|4K|UHD|HDR)(?:<|\s|$)/gi;
            while ((m = qp.exec(before)) !== null) { if (m.index > li) { li = m.index; last = m[1]; } }
            if (last) quality = parseQ(last);
            if (!quality || quality === 'HD') { const hq = before.match(/<(?:h[1-6]|strong|b)[^>]*>[^<]*?(\d{3,4}p|4K|UHD)[^<]*?<\//i); if (hq) quality = parseQ(hq[1]); }
        }
        const nq = normalizeQ(quality);
        if (nq) links.push({ href, quality: nq, label });
    });
    return links;
}

function extractSeasonFromContent(html, season) {
    if (!html || season == null) return html;
    let clean = html.split('id="comments"')[0];
    if (clean.length === html.length) clean = html.split('class="comments-area"')[0];
    const re = /(?:Season|Saison|Staffel)\s+0*(\d+)\b(?!\s*(?:-|–|to|and|&|&#))/gi;
    let m, blocks = [];
    while ((m = re.exec(clean)) !== null) {
        const ts = Math.max(clean.lastIndexOf('<h', m.index), clean.lastIndexOf('<strong', m.index));
        const start = (ts < 0 || m.index - ts > 500) ? m.index : ts;
        const ctx = clean.substring(start, m.index + 50).toLowerCase();
        if (!ctx.includes('download') && !ctx.includes('episode')) blocks.push({ season: parseInt(m[1]), index: start });
    }
    if (!blocks.length) return clean;
    const tb = blocks.find(b => b.season === season);
    if (!tb) return clean;
    const nb = blocks.find(b => b.index > tb.index && b.season !== season);
    return clean.substring(tb.index, nb ? nb.index : clean.length);
}

async function extractSingleVc(ctx, vcUrl, referer, targetSeason, targetEp, label, fallbackQ, mediaInfo) {
    const streams = [], lower = vcUrl.toLowerCase();
    if (!vcUrl.startsWith('https://') || (!lower.includes('vcloud') && !lower.includes('hubcloud') && !lower.includes('nexdrive') && !lower.includes('fastdl'))) return streams;

    // Try the original URL first; fall back to HC_URL/VC_URL if unreachable
    let $ = await fetchHtml(vcUrl, { headers: { ...htmlHdrs(referer), 'Cookie': 'xla=s4t' } });
    let newUrl = vcUrl;
    if (!$) {
        const isHub = lower.includes('hubcloud'), latestBase = isHub ? HC_URL : VC_URL, cur = origin(vcUrl);
        if (cur !== latestBase && (lower.includes('vcloud') || lower.includes('hubcloud'))) {
            newUrl = vcUrl.replace(cur, latestBase);
            $ = await fetchHtml(newUrl, { headers: { ...htmlHdrs(referer), 'Cookie': 'xla=s4t' } });
        }
    }
    if (!$) return streams;

    const raw = $.html(), pageTitle = $('title').text() || '';
    if (targetSeason != null || targetEp != null) {
        const sem = pageTitle.match(/[.\s_\-](?:S|Season)\s*0*(\d{1,2})[.\s_\-]*(?:E|Ep|Episode)\s*0*(\d{1,2})[.\s_\-]/i);
        if (sem) { if (targetSeason != null && parseInt(sem[1]) !== targetSeason) return streams; if (targetEp != null && parseInt(sem[2]) !== targetEp) return streams; }
        else { const sm = pageTitle.match(/[.\s_\-](?:S|Season)\s*0*(\d{1,2})[.\s_\-]/i); if (sm && targetSeason != null && parseInt(sm[1]) !== targetSeason) return streams; }
    }

    const headerText = $('div.card-header').text() || '';
    const quality = parseQOrFallback(headerText, fallbackQ);
    const pushStream = s => { if (s && s.url) streams.push(s); };
    const tasks = [];
    const synced = href => href.includes('?') ? href + '&s=' + (1 + new Date().getMinutes()) : href + '?s=' + (1 + new Date().getMinutes());

    const varAtob = raw.match(/var\s+url\s*=\s*atob\(atob\('([^']+)'\)\)/);
    const varUrl = raw.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    let bridgeUrl = varAtob ? (function () { try { return atob(atob(varAtob[1])); } catch (e) { return varAtob[1]; } })() : varUrl ? varUrl[1] : '';

    if (bridgeUrl && bridgeUrl.includes('.workers.dev') && bridgeUrl.startsWith('https://')) {
        tasks.push(() => pushStream(makeStream(ctx, 'Worker', (label || 'Worker') + ' [' + headerText + ']', synced(bridgeUrl), quality, { 'Referer': newUrl }, mediaInfo, fallbackQ)));
        bridgeUrl = '';
    }

    const skipBtn = lt => lt.includes('10gbps') || lt.includes('gdflix') || lt.includes('dropgalaxy') || lt.includes('telegram');
    $('a.btn, a').each((_, el) => {
        const href = $(el).attr('href') || '', text = ($(el).text() || '').trim(), lt = text.toLowerCase();
        if (!href || href === '#' || !href.startsWith('https://') || href.toLowerCase().includes('.zip') || skipBtn(lt)) return;
        if (lt.includes('fslv2')) tasks.push(() => pushStream(makeStream(ctx, 'FSLv2', (label || text) + ' [' + headerText + ']', href, quality, { 'Referer': newUrl }, mediaInfo, fallbackQ)));
        else if (lt.includes('fsl')) tasks.push(() => pushStream(makeStream(ctx, 'FSL', (label || text) + ' [' + headerText + ']', synced(href), quality, { 'Referer': newUrl }, mediaInfo, fallbackQ)));
        else if (lt.includes('worker')) tasks.push(() => pushStream(makeStream(ctx, 'Worker', (label || text) + ' [' + headerText + ']', synced(href), quality, { 'Referer': newUrl }, mediaInfo, fallbackQ)));
    });

    if (tasks.length) { tasks.forEach(fn => fn()); return streams; }

    if (!bridgeUrl) {
        const dlHref = $('#download').attr('href') || $('a').filter((_, el) => { const h = $(el).attr('href') || ''; return h.includes('hubcloud.php') || h.includes('token') || h.includes('dl'); }).first().attr('href');
        if (dlHref && dlHref.startsWith('http')) bridgeUrl = dlHref;
    }
    if (!bridgeUrl) {
        const redir = $('a[href*="vcloud.zip"]').filter((_, el) => { const h = $(el).attr('href') || ''; return !h.includes('/api/') && h !== newUrl && h.startsWith('https://'); }).first().attr('href');
        if (redir) return extractSingleVc(ctx, redir, referer, targetSeason, targetEp, label, fallbackQ, mediaInfo);
    }
    if (!bridgeUrl) return streams;
    if (!bridgeUrl.startsWith('http')) bridgeUrl = origin(newUrl) + (bridgeUrl.startsWith('/') ? '' : '/') + bridgeUrl;
    if (!bridgeUrl.startsWith('https://')) return streams;

    const $b = await fetchHtml(bridgeUrl, { headers: { ...htmlHdrs(newUrl), 'Cookie': 'xla=s4t' } });
    if (!$b) return streams;
    const bHeader = $b('div.card-header').text() || '', bQ = parseQOrFallback(bHeader, quality);
    const bVar = $b.html().match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
    if (bVar && bVar[1] && bVar[1].includes('.workers.dev') && bVar[1].startsWith('https://'))
        tasks.push(() => pushStream(makeStream(ctx, 'Worker', (label || 'Worker') + ' [' + bHeader + ']', synced(bVar[1]), bQ, { 'Referer': bridgeUrl }, mediaInfo, fallbackQ)));

    $b('a.btn, a').each((_, el) => {
        const href = $b(el).attr('href') || '', text = ($b(el).text() || '').trim(), lt = text.toLowerCase();
        if (!href || href === '#' || !href.startsWith('https://') || href.toLowerCase().includes('.zip') || skipBtn(lt)) return;
        if (lt.includes('fslv2')) tasks.push(() => pushStream(makeStream(ctx, 'FSLv2', (label || text) + ' [' + bHeader + ']', href, bQ, { 'Referer': bridgeUrl }, mediaInfo, fallbackQ)));
        else if (lt.includes('fsl')) tasks.push(() => pushStream(makeStream(ctx, 'FSL', (label || text) + ' [' + bHeader + ']', synced(href), bQ, { 'Referer': bridgeUrl }, mediaInfo, fallbackQ)));
    });

    if (!tasks.length) {
        const fsl = $b('#fsl').attr('href');
        if (fsl && fsl.startsWith('https://')) tasks.push(() => pushStream(makeStream(ctx, 'FSL', (label || 'FSL') + ' [' + bHeader + ']', synced(fsl), bQ, { 'Referer': bridgeUrl }, mediaInfo, fallbackQ)));
    }
    tasks.forEach(fn => fn());
    return streams;
}

async function loadStreamsFromUrl(ctx, url, label, quality, referer, targetSeason, targetEp, mediaInfo) {
    if (!url || !url.startsWith('https://')) return [];
    const lower = url.toLowerCase();
    if (lower.includes('vcloud') || lower.includes('hubcloud')) return extractSingleVc(ctx, url, referer || url, targetSeason, targetEp, label, quality, mediaInfo);
    if (!lower.includes('nexdrive') && !lower.includes('genxfm') && !lower.includes('fastdl')) return [];

    const $ = await fetchHtml(url, { headers: htmlHdrs(referer) });
    if (!$) return [];
    const streams = [], tasks = [];

    $('a[href*="vcloud"], a[href*="hubcloud"]').each((_, el) => {
        let href = $(el).attr('href');
        if (!href) return;
        if (href.startsWith('/')) href = origin(url) + href;
        if (!href.startsWith('https://')) return;
        if (href.includes('/api/index.php?link=')) {
            tasks.push(async () => {
                const $a = await fetchHtml(href, { headers: htmlHdrs(url) });
                if (!$a) return [];
                const rv = $a('a.btn-success, a.btn').attr('href');
                return (rv && (rv.startsWith('https://') || rv.startsWith('/')))
                    ? extractSingleVc(ctx, rv.startsWith('/') ? origin(href) + rv : rv, href, targetSeason, targetEp, label, quality, mediaInfo)
                    : [];
            });
        } else tasks.push(() => extractSingleVc(ctx, href, url, targetSeason, targetEp, label, quality, mediaInfo));
    });

    if (targetEp != null) {
        const pi = targetEp - 1;
        if (pi >= 0 && pi < tasks.length) {
            try {
                const valid = (await tasks[pi]()).filter(s => s && s.url);
                if (valid.length) { streams.push(...valid); return streams; }
            } catch (e) { }
        }
        for (let i = 0; i < tasks.length; i += 5) {
            if (pi >= 0 && i === Math.floor(pi / 5) * 5) continue;
            const res = await Promise.all(tasks.slice(i, i + 5).map(fn => fn().catch(() => [])));
            let found = false;
            res.forEach(r => {
                const valid = Array.isArray(r) ? r.filter(s => s && s.url) : [];
                if (valid.length) { streams.push(...valid); found = true; }
            });
            if (found) break;
        }
    } else {
        for (let i = 0; i < tasks.length; i += 5) {
            const res = await Promise.all(tasks.slice(i, i + 5).map(fn => fn().catch(() => [])));
            res.forEach(r => Array.isArray(r) && r.forEach(s => s && s.url && streams.push(s)));
        }
    }
    return streams;
}

async function extractFromPost(ctx, post, label, isTv, targetSeason, targetEp, mediaYear) {
    try {
        let html = post.html, seasonLabel = '';
        if (isTv && targetSeason != null) { html = extractSeasonFromContent(html, targetSeason) || html; seasonLabel = ' S' + targetSeason + (targetEp ? 'E' + targetEp : ''); }
        const mediaInfo = (seasonLabel.trim() || mediaYear || '').trim();
        const links = extractNexdriveLinks(html).slice(0, 15);
        if (!links.length) return [];
        const results = await Promise.all(links.map(l => loadStreamsFromUrl(ctx, l.href, l.label || (seasonLabel + '[' + l.quality + ']'), l.quality, BASE_URL + '/', targetSeason, targetEp, mediaInfo).catch(() => [])));
        return results.flat();
    } catch (e) {
        console.error(`[${PROVIDER}] extractFromPost failed:`, e.message || e);
        return [];
    }
}

async function getStreams(tmdbId, mediaType, season, episode) {
    try {
        if (mediaType === 'tv' && (season == null || episode == null)) return [];
        const ctx = { count1080p: 0 };
        const isTv = mediaType === 'tv';
        const media = await getTMDBInfo(tmdbId, mediaType);
        const { title: mediaTitle, year: mediaYear, imdbId, altTitles = [] } = media;

        let results = [];
        if (imdbId && imdbId.startsWith('tt')) results = await searchByTitle(imdbId, null);
        if (!results.length || !results.some(r => r.imdbId === imdbId)) {
            const q = mediaTitle + (isTv && season != null ? ' season ' + Number(season) : '');
            results = await searchByTitle(q, isTv ? null : mediaYear);
            if (!results.length && isTv && season != null) results = await searchByTitle(mediaTitle, null);
        }
        if (!results.length) return [];

        let best = null;
        const targetImdb = imdbId && imdbId.startsWith('tt') ? imdbId : null;
        for (const r of results) {
            if (targetImdb && r.imdbId === targetImdb) {
                if (!isTv || season == null) { best = r; break; }
                const range = /(?:s|season|staffel|saison)\s*0*(\d+)\s*(?:-|–|to|and|&|&#)\s*0*(\d+)\b/i.exec(r.title);
                const inRange = range && parseInt(season) >= parseInt(range[1]) && parseInt(season) <= parseInt(range[2]);
                if (inRange || new RegExp('(?:s|season|staffel|saison)\\s*0*' + Number(season) + '\\b', 'i').test(r.title)) { best = r; break; }
            }
            if (!best && isStrictMatch(mediaTitle, mediaYear, r.title, r.year, altTitles)) best = r;
        }
        if (!best || !best.postId) return [];

        const post = await fetchPostContent(best.postId, best.permalink);
        if (!post) return [];

        const streams = await extractFromPost(ctx, post, post.title || best.title, isTv, season != null ? Number(season) : null, episode != null ? Number(episode) : null, mediaYear);
        return dedupe(streams).filter(isHubVc);
    } catch (e) {
        console.error(`[${PROVIDER}] getStreams failed:`, e.message || e);
        return [];
    }
}

module.exports = { getStreams };
