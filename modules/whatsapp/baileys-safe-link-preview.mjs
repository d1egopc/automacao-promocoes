import { Boom } from '@hapi/boom';
import { promises as dns } from 'dns';
import http from 'http';
import https from 'https';
import { BlockList, isIP } from 'net';
import { parse as parseHtml5 } from 'parse5';
import zlib from 'zlib';
// SSRF backport from the Baileys 7.0.2 security fix, adapted to the pinned
// Baileys 6.7.22 helpers. Keep the connection/session implementation unchanged.
import { prepareWAMessageMedia } from '../../node_modules/@whiskeysockets/baileys/lib/Utils/messages.js';
import { extractImageThumb } from '../../node_modules/@whiskeysockets/baileys/lib/Utils/messages-media.js';
const THUMBNAIL_WIDTH_PX = 192;
const MAX_PREVIEW_REDIRECTS = 5;
/** only the <head> matters for a preview; stop reading pages after this many bytes */
const MAX_PREVIEW_HTML_BYTES = 2 * 1024 * 1024;
/** Addresses a link preview must never reach: loopback, private, link-local and other non-public ranges */
const NON_PUBLIC_ADDRESSES = new BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
    // unspecified, loopback and IPv4-compatible (::a.b.c.d)
    ['::', 96],
    // IPv4-translated (SIIT)
    ['::ffff:0:0:0', 96],
    // NAT64, well-known and local-use prefixes
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    // deprecated site-local
    ['fec0::', 10],
    ['ff00::', 8]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}
const isPublicAddress = (address) => {
    const family = isIP(address);
    if (!family)
        return false;
    // BlockList matches IPv4-mapped IPv6 addresses (::ffff:a.b.c.d) against the IPv4 rules
    return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4');
};
const nonPublicAddressError = () => new Boom('Link preview URL does not resolve to a public address', { statusCode: 403 });
export const resolvePublicAddresses = async (hostname, lookup = dns.lookup) => {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw nonPublicAddressError();
    }
    return addresses;
};
/**
 * Throws unless `url` is http(s) and every address its host resolves to is public.
 * Link previews fetch URLs taken from message text and from the fetched page,
 * so without this a preview can reach services on the local network.
 * @returns the first resolved address
 */
export const assertPublicHttpUrl = async (url, lookup = dns.lookup) => {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        throw new Boom('Invalid link preview URL', { statusCode: 400 });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Boom('Link preview URL must use http or https', { statusCode: 400 });
    }
    if (parsed.username || parsed.password) {
        throw new Boom('Credentials are not allowed in link preview URLs', { statusCode: 400 });
    }
    const addresses = await resolvePublicAddresses(parsed.hostname.replace(/^\[|\]$/g, ''), lookup);
    return addresses[0].address;
};
/**
 * DNS lookup for preview connections. Checking the address here, when the socket
 * connects, means a host cannot pass the check and then resolve somewhere else.
 */
export const createPublicOnlyLookup = (lookup = dns.lookup) => (hostname, options, callback) => {
    resolvePublicAddresses(hostname, lookup).then(addresses => {
        if (options.all) {
            callback(null, addresses);
        }
        else {
            callback(null, addresses[0].address, addresses[0].family);
        }
    }, error => callback(error, '', 0));
};
const publicOnlyLookup = createPublicOnlyLookup();
const toHeaderRecord = (headers) => {
    const record = {};
    new Headers(headers ?? {}).forEach((value, key) => {
        record[key] = value;
    });
    return record;
};
/**
 * Headers sent to an origin other than the one the preview was requested for.
 * Any other header (Authorization, Cookie, an API key) may be a credential
 * for the requested origin, so it is not sent elsewhere.
 */
const CROSS_ORIGIN_HEADERS = new Set([
    'accept',
    'accept-language',
    'accept-encoding',
    'user-agent',
    'cache-control',
    'pragma'
]);
const headersForOrigin = (headers, credentialOrigin, url) => {
    if (url.origin === credentialOrigin) {
        return headers;
    }
    return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)));
};
const createDecoder = (coding) => {
    switch (coding) {
        case 'gzip':
        case 'x-gzip':
            return zlib.createGunzip();
        case 'deflate':
            return zlib.createInflate();
        case 'br':
            return zlib.createBrotliDecompress();
        default:
            throw new Boom(`Unsupported content encoding for link preview: ${coding}`, { statusCode: 415 });
    }
};
/**
 * node http does not decode response bodies, unlike fetch. Codings are listed in
 * the order they were applied, so they are undone from last to first.
 */
const decodeBody = (res) => {
    const codings = (res.headers['content-encoding'] ?? '')
        .split(',')
        .map(coding => coding.trim().toLowerCase())
        .filter(coding => coding && coding !== 'identity')
        .reverse();
    let body = res;
    for (const coding of codings) {
        const decoder = createDecoder(coding);
        const source = body;
        source.on('error', err => decoder.destroy(err));
        decoder.on('close', () => source.destroy());
        body = source.pipe(decoder);
    }
    return body;
};
/** One request with node http(s), with the address checked at connect time */
const requestDirect = (url, headers, signal) => new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    let responded = false;
    const req = client.request(url, { method: 'GET', headers, lookup: publicOnlyLookup, agent: false, signal }, res => {
        responded = true;
        const responseHeaders = {};
        for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value !== 'undefined') {
                responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
            }
        }
        const status = res.statusCode ?? 0;
        let body = res;
        try {
            // only a 2xx body is read; redirect and error bodies are discarded undecoded
            if (status >= 200 && status < 300) {
                body = decodeBody(res);
            }
        }
        catch (error) {
            res.destroy();
            reject(error);
            return;
        }
        resolve({ url: url.toString(), status, headers: responseHeaders, body });
    });
    req.on('error', reject);
    // some responses (an upgrade, for one) close the request without a response or an error
    req.on('close', () => {
        if (!responded) {
            reject(new Boom('Link preview request closed without a response', { statusCode: 502 }));
        }
    });
    req.end();
});
/** Ends the wait for `promise` when `signal` aborts; a late result is ignored */
const untilAborted = (promise, signal) => {
    if (!signal) {
        return promise;
    }
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
};
/** URL.parse, which Node 20.0 lacks */
const parseUrl = (url, base) => {
    try {
        return new URL(url, base);
    }
    catch {
        return undefined;
    }
};
/**
 * Resolves a redirect. With a prefix proxy, a Location that points back through
 * the proxy at a full URL is unwrapped to that URL. Any other Location is taken
 * as passed through from the target, so it resolves against the target.
 */
const resolveRedirect = (location, current, proxyUrl) => {
    if (proxyUrl) {
        const viaProxy = parseUrl(location, proxyUrl + current.toString())?.toString();
        const target = viaProxy?.startsWith(proxyUrl) ? parseUrl(viaProxy.slice(proxyUrl.length)) : undefined;
        if (target?.protocol === 'http:' || target?.protocol === 'https:') {
            return target;
        }
    }
    return new URL(location, current);
};
/**
 * Fetches a URL for a link preview. Every hop, redirects included, must be
 * http(s) and resolve to public addresses only. Headers other than
 * CROSS_ORIGIN_HEADERS are only sent to `credentialOrigin`, which defaults to
 * the origin of `url`.
 */
export const fetchPreviewResource = async (url, fetchOpts = {}, credentialOrigin, dependencies = {}) => {
    // A proxy/dispatcher owns the connection and would bypass connect-time DNS pinning.
    // The production socket has no proxy configured; fail closed if one is added later.
    if (fetchOpts.dispatcher || fetchOpts.proxyUrl) {
        throw new Boom('Custom proxy is not allowed for link previews', { statusCode: 403 });
    }
    const headers = toHeaderRecord(fetchOpts.headers);
    const signal = fetchOpts.timeout ? AbortSignal.timeout(fetchOpts.timeout) : undefined;
    const validateUrl = dependencies.assertPublicHttpUrl ?? assertPublicHttpUrl;
    const request = dependencies.requestDirect ?? requestDirect;
    let current = new URL(url);
    credentialOrigin ?? (credentialOrigin = current.origin);
    for (let redirects = 0;; redirects++) {
        // also covers IP literals, which skip the connect-time lookup
        await untilAborted(validateUrl(current.toString(), dependencies.lookup), signal);
        const hopHeaders = headersForOrigin(headers, credentialOrigin, current);
        const response = await request(current, hopHeaders, signal);
        const location = response.headers['location'];
        if (response.status >= 300 && response.status < 400 && location) {
            response.body.destroy();
            if (redirects >= MAX_PREVIEW_REDIRECTS) {
                throw new Boom('Too many redirects for link preview', { statusCode: 400 });
            }
            current = resolveRedirect(location, current, fetchOpts.proxyUrl);
            continue;
        }
        if (response.status < 200 || response.status >= 300) {
            response.body.destroy();
            throw new Boom('Failed to fetch link preview resource', { statusCode: response.status || 500 });
        }
        return response;
    }
};
const readPreviewHtml = async ({ body, headers }) => {
    const chunks = [];
    let length = 0;
    for await (const chunk of body) {
        chunks.push(chunk);
        length += chunk.length;
        if (length >= MAX_PREVIEW_HTML_BYTES) {
            // leaving the loop destroys the stream
            break;
        }
    }
    const charset = /charset=([^;]+)/i.exec(headers['content-type'] ?? '')?.[1]?.trim();
    let decoder;
    try {
        decoder = new TextDecoder(charset || 'utf-8');
    }
    catch {
        decoder = new TextDecoder('utf-8');
    }
    return decoder.decode(Buffer.concat(chunks).subarray(0, MAX_PREVIEW_HTML_BYTES));
};
const nodeAttribute = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const textContent = node => {
    const values = [];
    const stack = [node];
    let visited = 0;
    while (stack.length && visited < 20000) {
        const current = stack.pop();
        visited++;
        if (current.nodeName === '#text') values.push(current.value);
        const children = current.childNodes ?? [];
        for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
    return values.join('').trim();
};
/** Parse only the bounded, already-fetched HTML. No network access happens here. */
export const parsePreviewHtml = (html, url, headers = {}) => {
    const document = parseHtml5(String(html), { scriptingEnabled: false });
    const stack = [document];
    const meta = [];
    let titleText = '';
    let visited = 0;
    while (stack.length && visited < 30000) {
        const node = stack.pop();
        visited++;
        if (node.tagName === 'meta') meta.push(node);
        else if (node.tagName === 'title' && !titleText) titleText = textContent(node);
        const children = node.childNodes ?? [];
        for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
    const content = (selector, value) => {
        const normalizedValue = value.toLowerCase();
        const node = meta.find(item => (nodeAttribute(item, selector) ?? '').toLowerCase() === normalizedValue);
        return node ? nodeAttribute(node, 'content')?.trim() : undefined;
    };
    const title = content('property', 'og:title') || content('name', 'og:title') || titleText;
    const description = content('name', 'description') || content('property', 'og:description');
    const siteName = content('property', 'og:site_name') || content('name', 'og:site_name');
    const imageValues = meta
        .filter(item => ['og:image', 'og:image:url'].includes((nodeAttribute(item, 'property') ?? '').toLowerCase()))
        .map(item => nodeAttribute(item, 'content'))
        .filter(Boolean);
    const images = [];
    for (const value of imageValues) {
        try {
            const imageUrl = new URL(value, url);
            if ((imageUrl.protocol === 'http:' || imageUrl.protocol === 'https:') && !imageUrl.username && !imageUrl.password) {
                images.push(imageUrl.toString());
            }
        }
        catch { /* malformed image metadata is not a preview failure */ }
    }
    return {
        url,
        title,
        description,
        siteName,
        images: [...new Set(images)],
        mediaType: content('property', 'og:type'),
        contentType: headers['content-type'] ?? headers['Content-Type']
    };
};
/** Fetches an image and generates a thumbnail for it */
const getCompressedJpegThumbnail = async (url, { thumbnailWidth, fetchOpts }, credentialOrigin) => {
    const { body } = await fetchPreviewResource(url, fetchOpts, credentialOrigin);
    const result = await extractImageThumb(body, thumbnailWidth);
    return result;
};
/**
 * Given a piece of text, checks for any URL present, generates link preview for the same and returns it
 * Return undefined if the fetch failed or no URL was found
 * @param text first matched URL in text
 * @returns the URL info required to generate link preview
 */
export const getUrlInfo = async (text, opts = {
    thumbnailWidth: THUMBNAIL_WIDTH_PX,
    fetchOpts: { timeout: 3000 }
}) => {
    try {
        let previewLink = text;
        if (!text.startsWith('https://') && !text.startsWith('http://')) {
            previewLink = 'https://' + previewLink;
        }
        if (!URL.canParse(previewLink)) {
            return undefined;
        }
        // fetched here rather than by link-preview-js, so that every hop goes through the address check
        const response = await fetchPreviewResource(previewLink, opts.fetchOpts);
        const info = parsePreviewHtml(await readPreviewHtml(response), response.url, response.headers);
        if (info && 'title' in info && info.title) {
            const [image] = info.images;
            const urlInfo = {
                'canonical-url': info.url,
                'matched-text': text,
                title: info.title,
                description: info.description,
                originalThumbnailUrl: image
            };
            // the image URL comes from the fetched page, so it goes through the same address check,
            // and gets the caller's headers only if it is on the origin the preview was requested for
            // (not the origin a redirect ended on). A failed image keeps the text preview.
            const pageOrigin = new URL(previewLink).origin;
            try {
                if (image && opts.uploadImage) {
                    const { body } = await fetchPreviewResource(image, opts.fetchOpts, pageOrigin);
                    const { imageMessage } = await prepareWAMessageMedia({ image: { stream: body } }, {
                        upload: opts.uploadImage,
                        mediaTypeOverride: 'thumbnail-link',
                        options: opts.fetchOpts
                    });
                    urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
                    urlInfo.highQualityThumbnail = imageMessage || undefined;
                }
                else if (image) {
                    urlInfo.jpegThumbnail = (await getCompressedJpegThumbnail(image, opts, pageOrigin)).buffer;
                }
            }
            catch (error) {
                opts.logger?.debug({ err: error.stack, url: previewLink }, 'error in generating thumbnail');
            }
            return urlInfo;
        }
    }
    catch (error) {
        if (!error.message.includes('receive a valid')) {
            throw error;
        }
    }
};
//# sourceMappingURL=link-preview.js.map
