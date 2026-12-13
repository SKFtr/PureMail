// PureMail v45 — Universal Copy-Paste, Table Border Engine, HTML Sanitizer & MIME Builder
import { DEFAULT_FIREBASE_CONFIG, KEYS, GMAIL_BASE, SCOPES, SYSTEM_FOLDERS, CATEGORIES, FOLDER_COLORS, PALETTE, FastDB, esc, decodeHtmlEntities, MONTHS_SHORT, formatInboxDateTime, sleep, batchRun, b64DecodeUtf8, b64EncodeUtf8, encodeMimeSubject, normalizeHref, extractEmailsFromHeader, extractCleanEmailList, formatEmailsOnly, loadedAvatarUrls, failedAvatarUrls, renderAvatar, md5Hex, normalizePhotoUrl, unlockAudioContext, playChime, inferImageMime, compressImg } from './config-utils.js?v=58';

export function sanitizeHtml(raw) {
    const docP = new DOMParser().parseFromString(raw || '', 'text/html');
    docP.querySelectorAll('script,iframe,object,embed,meta,base').forEach(e => e.remove());
    docP.querySelectorAll('style').forEach(st => {
        if (st.textContent) {
            st.textContent = st.textContent
                .replace(/white-space\s*:\s*nowrap(\s*!important)?/gi, 'white-space: normal')
                .replace(/min-width\s*:\s*[^;}]+/gi, 'min-width: 0')
                .replace(/windowtext/gi, '#334155')
                .replace(/(^|[\s:(])0?\.\d+\s*pt\b/gi, '$11px');
        }
    });
    docP.querySelectorAll('table').forEach(tbl => {
        const cls = tbl.className || '';
        const rawSt = tbl.getAttribute('style') || '';
        if (/MsoTableGrid|MsoNormalTable|dataframe/i.test(cls) || /mso-border-alt/i.test(rawSt)) {
            tbl.setAttribute('data-pm-grid', '1');
        }
    });
    const fluidLayoutTags = new Set([
        'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'TD', 'TH', 'COL', 'COLGROUP',
        'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'CENTER', 'BLOCKQUOTE'
    ]);
    docP.querySelectorAll('*').forEach(el => {
        [...el.attributes].forEach(a => {
            if (a.name.toLowerCase().startsWith('on')) el.removeAttribute(a.name);
        });
        el.removeAttribute('nowrap');
        if (el.tagName === 'A') { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
        if (isThinDividerElement(el)) el.setAttribute('data-pm-divider', '1');

        if (el.style) {
            const ws = (el.style.whiteSpace || '').trim().toLowerCase();
            if (ws === 'nowrap') el.style.whiteSpace = 'normal';
            else if (ws === 'pre') el.style.whiteSpace = 'pre-wrap';

            if (el.tagName !== 'IMG' && el.style.minWidth) {
                el.style.minWidth = '0';
            }
            if (parseFloat(el.style.marginLeft) < 0) el.style.marginLeft = '0px';
            if (parseFloat(el.style.marginRight) < 0) el.style.marginRight = '0px';
        }

        // Inline chip & small fixed-height box normalization runs via normalizeInlineBodyAttachmentChips below

        if (fluidLayoutTags.has(el.tagName) && !el.hasAttribute('data-pm-divider') && !el.classList.contains('pm-inline-body-chip')) {
            const wAttrRaw = (el.getAttribute('width') || '').trim();
            const wStyleRaw = (el.style?.width || '').trim();
            const parseFixedPx = (v) => {
                if (!v || v.endsWith('%')) return 0;
                const n = parseFloat(v);
                if (isNaN(n)) return 0;
                return v.toLowerCase().endsWith('pt') ? n * (4 / 3) : n;
            };
            const fixedPx = Math.max(parseFixedPx(wAttrRaw), parseFixedPx(wStyleRaw));
            if (fixedPx > 260) {
                el.removeAttribute('width');
                if (el.style) {
                    el.style.width = (el.tagName === 'TD' || el.tagName === 'TH' || el.tagName === 'COL') ? 'auto' : '100%';
                    el.style.maxWidth = '100%';
                }
            }
        }

        // Rescue incoming emails that arrived with white/near-white text & no dark background (prevents invisible text in White Page Mode)
        if (el.style?.color || el.hasAttribute('color')) {
            const fgRgba = parseCssColorToRgba(el.style?.color || el.getAttribute('color'));
            if (fgRgba && fgRgba.a > 0) {
                const er = Math.round(fgRgba.r * fgRgba.a + 255 * (1 - fgRgba.a));
                const eg = Math.round(fgRgba.g * fgRgba.a + 255 * (1 - fgRgba.a));
                const eb = Math.round(fgRgba.b * fgRgba.a + 255 * (1 - fgRgba.a));
                const fgLum = relativeLuminanceRgb(er, eg, eb);
                if (fgLum > 0.72) {
                    let hasDarkAncBg = false;
                    let cur = el;
                    while (cur && cur !== docP.body) {
                        const bgRgba = parseCssColorToRgba(extractBackgroundColorToken(cur));
                        if (bgRgba && bgRgba.a >= 0.25 && relativeLuminanceRgb(bgRgba.r, bgRgba.g, bgRgba.b) < 0.48) {
                            hasDarkAncBg = true;
                            break;
                        }
                        cur = cur.parentElement;
                    }
                    if (!hasDarkAncBg) {
                        if (el.style) el.style.color = '#202124';
                        el.removeAttribute('color');
                    }
                }
            }
        }
        if (el.tagName === 'SOURCE' && el.hasAttribute('srcset')) {
            const ss = (el.getAttribute('srcset') || '').trim();
            if (/^cid:/i.test(ss)) el.removeAttribute('srcset');
            else if (ss.includes('//')) el.setAttribute('srcset', ss.replace(/(^|,\s*)\/\//g, '$1https://'));
        }
        if (el.tagName === 'IMG') {
            let src = (el.getAttribute('src') || '').replace(/[\r\n\t]+/g, '').trim();
            if (!src || src === 'about:blank') {
                const lazySrc = el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src') || el.getAttribute('data-url') || '';
                if (lazySrc) src = lazySrc.trim();
            }
            if (src.startsWith('//')) src = 'https:' + src;
            if (/^https?:\/\//i.test(src)) {
                el.setAttribute('data-pm-orig-src', src);
                if (window.location?.protocol === 'https:' && src.startsWith('http://')) {
                    src = src.replace(/^http:\/\//i, 'https://');
                }
                el.setAttribute('src', src);
            } else if (src) {
                el.setAttribute('src', src);
            }
            if (el.hasAttribute('srcset')) {
                const ss = (el.getAttribute('srcset') || '').trim();
                if (/cid:/i.test(ss)) el.removeAttribute('srcset');
                else el.setAttribute('srcset', ss.replace(/(^|,\s*)\/\//g, '$1https://'));
            }
            el.removeAttribute('loading');
            el.setAttribute('decoding', 'async');
            el.setAttribute('referrerpolicy', 'no-referrer');
            // Only lock minWidth for tiny icons (<= 48px) so banner/grid images shrink freely
            const wAttr = parseInt(el.getAttribute('width') || '', 10);
            if (wAttr >= 2 && wAttr <= 48 && el.closest('table') && el.style.display !== 'none' && !el.style.minWidth) {
                el.style.minWidth = `${wAttr}px`;
            }
        }
    });
    normalizeInlineBodyAttachmentChips(docP.body, { applyLightPaperInline: false });
    return docP.body.innerHTML;
}

export function normalizeInlineBodyAttachmentChips(rootEl, { applyLightPaperInline = false } = {}) {
    if (!rootEl || !rootEl.querySelectorAll) return;

    const parseCssPx = (val) => {
        if (!val) return 0;
        const s = String(val).trim().toLowerCase();
        if (!s || s.endsWith('%') || s === 'auto' || s === 'none') return 0;
        const n = parseFloat(s);
        if (isNaN(n)) return 0;
        return s.endsWith('pt') ? n * (4 / 3) : n;
    };

    const fileExtRx = /\.(pdf|docx?|xlsx?|csv|tsv|pptx?|zip|rar|7z|eml|txt|rtf|odt|ods|odp|png|jpe?g|gif|webp)(\b|\)|\]|\s|$)/i;
    const cloudHrefRx = /(drive\.google\.com|docs\.google\.com|sheets\.google\.com|slides\.google\.com|onedrive\.live\.com|1drv\.ms|sharepoint\.com|dropbox\.com)/i;
    const iconSrcRx = /(doclist\/images\/icon_|drive-thirdparty\.googleusercontent|gstatic\.com\/docs|ssl\.gstatic\.com\/ui\/v1\/icons)/i;

    rootEl.querySelectorAll('div, span, td, p').forEach(el => {
        if (el.closest('.pm-inline-body-chip')) return;
        const clsLow = (typeof el.className === 'string' ? el.className : '').toLowerCase();
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt) return;

        const anchors = el.querySelectorAll('a[href]');
        const firstA = anchors[0] || null;
        const href = firstA ? (firstA.getAttribute('href') || '') : '';
        const imgs = el.querySelectorAll('img');
        const hasCloudIcon = [...imgs].some(im => {
            const src = im.getAttribute('src') || im.getAttribute('data-pm-orig-src') || '';
            const w = parseCssPx(im.getAttribute('width') || im.style?.width);
            const h = parseCssPx(im.getAttribute('height') || im.style?.height);
            return iconSrcRx.test(src) || ((w > 0 && w <= 28) || (h > 0 && h <= 28));
        });

        const st = el.style || {};
        const hPx = Math.max(parseCssPx(el.getAttribute('height')), parseCssPx(st.height));
        const mhPx = parseCssPx(st.maxHeight);
        const hasBoxFrame = Boolean(
            st.border || st.borderTop || st.borderBottom ||
            st.backgroundColor || el.getAttribute('bgcolor') ||
            (hPx > 0 && hPx <= 48) || (mhPx > 0 && mhPx <= 48)
        );

        const isChipByClass = /\bgmail_chip\b|\bgmail_drive_chip\b|\bpm-inline-body-chip\b/.test(clsLow);
        const isChipByStructure = !isChipByClass &&
            ['DIV', 'SPAN'].includes(el.tagName) &&
            anchors.length >= 1 &&
            anchors.length <= 2 &&
            txt.length <= 240 &&
            !el.querySelector('table, p, ul, ol, blockquote') &&
            (
                (cloudHrefRx.test(href) && (hasCloudIcon || hasBoxFrame || fileExtRx.test(txt))) ||
                (hasCloudIcon && hasBoxFrame && fileExtRx.test(txt)) ||
                (hasBoxFrame && (hPx > 0 && hPx <= 36) && fileExtRx.test(txt))
            );

        if (isChipByClass || isChipByStructure) {
            el.classList.add('pm-inline-body-chip');
            el.setAttribute('data-pm-divider', '1');
            el.removeAttribute('width');
            el.removeAttribute('height');
            if (el.style) {
                el.style.display = 'inline-flex';
                el.style.alignItems = 'center';
                el.style.gap = '8px';
                el.style.width = 'auto';
                el.style.maxWidth = '100%';
                el.style.height = 'auto';
                el.style.minHeight = '36px';
                el.style.maxHeight = 'none';
                el.style.padding = '7px 13px';
                el.style.margin = '5px 6px 6px 0';
                el.style.borderRadius = '10px';
                el.style.lineHeight = '1.4';
                el.style.overflow = 'visible';
                el.style.verticalAlign = 'middle';
                el.style.boxSizing = 'border-box';
                if (applyLightPaperInline) {
                    el.style.backgroundColor = '#f1f5f9';
                    el.style.border = '1px solid #cbd5e1';
                    el.style.color = '#0f172a';
                }
            }
            el.querySelectorAll('a, span, div, font').forEach(ch => {
                ch.removeAttribute('width');
                ch.removeAttribute('height');
                if (ch.style) {
                    if (ch.tagName === 'A') {
                        ch.style.display = 'inline-flex';
                        ch.style.alignItems = 'center';
                        ch.style.gap = '8px';
                        ch.style.textDecoration = 'none';
                        ch.style.fontWeight = '600';
                        ch.style.fontSize = '12.5px';
                    }
                    ch.style.width = 'auto';
                    ch.style.maxWidth = '100%';
                    ch.style.height = 'auto';
                    ch.style.maxHeight = 'none';
                    ch.style.lineHeight = '1.4';
                    ch.style.overflow = 'visible';
                    ch.style.whiteSpace = 'normal';
                    if (applyLightPaperInline) {
                        ch.style.color = '#1e293b';
                    }
                }
            });
            el.querySelectorAll('img').forEach(im => {
                if (im.style) {
                    im.style.width = '16px';
                    im.style.height = '16px';
                    im.style.minWidth = '16px';
                    im.style.maxHeight = '16px';
                    im.style.margin = '0';
                    im.style.border = '0';
                    im.style.flexShrink = '0';
                    im.style.verticalAlign = 'middle';
                }
            });
            return;
        }

        // Prevent any fixed small content-box height (e.g. height:18px) from slicing borders through text under border-box
        if (!['TD', 'TH'].includes(el.tagName) && ((hPx > 0 && hPx <= 48) || (mhPx > 0 && mhPx <= 48))) {
            el.removeAttribute('height');
            if (el.style) {
                if (hPx > 0 && hPx <= 48) el.style.height = 'auto';
                if (mhPx > 0 && mhPx <= 48) el.style.maxHeight = 'none';
                if (el.style.overflow === 'hidden') el.style.overflow = 'visible';
                if (parseFloat(el.style.lineHeight) > 0 && parseFloat(el.style.lineHeight) <= 1.15 && !String(el.style.lineHeight).endsWith('px')) {
                    el.style.lineHeight = '1.4';
                }
            }
        }
    });
}

export function isInlineSignatureOrEmbeddedImagePart(part, inRelated = false) {
    if (!part) return false;
    const mime = String(part.mimeType || '').toLowerCase();
    const getHdr = (name) => (part.headers || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';
    const cidRaw = getHdr('content-id').replace(/^<|>$/g, '').trim();
    const xAttId = getHdr('x-attachment-id').replace(/^<|>$/g, '').trim();
    const contentLoc = getHdr('content-location').trim();
    const disp = getHdr('content-disposition').toLowerCase();
    const fname = String(part.filename || '').trim();
    const fnameLow = fname.toLowerCase();
    const imgMime = inferImageMime(mime, fname || cidRaw || contentLoc);
    if (!imgMime) return false;

    // 1. Explicit inline disposition (never an explicit 'attachment' file)
    if (disp.startsWith('inline')) return true;
    // 2. Gmail synthetic filename 'noname' assigned to nameless CID/inline signature images
    if (/^noname(\..*)?$/i.test(fnameLow)) return true;
    // 3. Part inside multipart/related with a Content-ID or no filename (RFC 2387 related embedded resource)
    if (inRelated && !disp.startsWith('attachment') && (cidRaw || !fname)) return true;
    // 4. Image part with Content-ID and no explicit attachment disposition
    if (cidRaw && !disp.startsWith('attachment')) return true;
    // 5. Nameless image part without attachment disposition
    if (!fname && !disp.startsWith('attachment') && (cidRaw || xAttId || inRelated)) return true;

    return false;
}

export function serializeGmailMimePartToEml(part) {
    if (!part) return '';
    const skipEnvelopeHdrRx = /^(content-transfer-encoding|content-type|content-disposition)$/i;
    const msgHdrRx = /^(from|to|cc|bcc|subject|date|message-id|in-reply-to|references|reply-to)$/i;

    const collectEnvelopeHdrs = (p) => (p?.headers || [])
        .filter(h => h?.name && !skipEnvelopeHdrRx.test(h.name))
        .map(h => `${h.name}: ${h.value || ''}`);

    function buildNode(p) {
        const mime = (p.mimeType || 'text/plain').toLowerCase();
        if (p.parts?.length) {
            const subType = mime.startsWith('multipart/') ? mime : 'multipart/mixed';
            const bnd = `pm_eml_${Math.random().toString(36).slice(2, 10)}`;
            const segs = p.parts.map(ch => `--${bnd}\r\n${buildNode(ch)}`).join('\r\n');
            return `Content-Type: ${subType}; boundary="${bnd}"\r\n\r\n${segs}\r\n--${bnd}--`;
        }
        const disp = (p.headers || []).find(h => h.name.toLowerCase() === 'content-disposition')?.value || '';
        const cid = (p.headers || []).find(h => h.name.toLowerCase() === 'content-id')?.value || '';
        const rawB64 = (p.body?.data || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
        const wrapped = rawB64.match(/.{1,76}/g)?.join('\r\n') || '';
        const ctCharset = (mime === 'text/html' || mime === 'text/plain') ? '; charset="UTF-8"' : '';
        const lines = [`Content-Type: ${p.mimeType || 'application/octet-stream'}${ctCharset}${p.filename ? `; name="${p.filename}"` : ''}`];
        if (disp) lines.push(`Content-Disposition: ${disp}`);
        else if (p.filename) lines.push(`Content-Disposition: attachment; filename="${p.filename}"`);
        if (cid) lines.push(`Content-ID: ${cid}`);
        lines.push('Content-Transfer-Encoding: base64', '', wrapped);
        return lines.join('\r\n');
    }

    const innerPart = (part.mimeType || '').toLowerCase() === 'message/rfc822' && part.parts?.length === 1
        ? part.parts[0]
        : part;
    let envHdrs = collectEnvelopeHdrs(innerPart);
    if (!envHdrs.some(h => msgHdrRx.test(h.split(':')[0].trim()))) {
        const fallbackHdrs = collectEnvelopeHdrs(part);
        if (fallbackHdrs.some(h => msgHdrRx.test(h.split(':')[0].trim()))) envHdrs = fallbackHdrs;
        else if (part.parts?.[0]?.headers?.length) {
            const firstChildMsgHdrs = part.parts[0].headers
                .filter(h => h?.name && msgHdrRx.test(h.name))
                .map(h => `${h.name}: ${h.value || ''}`);
            envHdrs.push(...firstChildMsgHdrs);
        }
    }
    if (!envHdrs.some(h => /^mime-version:/i.test(h))) envHdrs.push('MIME-Version: 1.0');
    return `${envHdrs.join('\r\n')}\r\n${buildNode(innerPart)}`;
}

export function parseGmailBody(payload, msgId, attOut) {
    const cidMap = {};
    const cidAttIndicesMap = {};
    const unreferencedInlineHtml = [];

    const getHdr = (p, name) => (p.headers || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';

    function partHasUnhydratedSubAttachment(node) {
        if (!node) return false;
        if (node.body?.attachmentId && !node.body?.data) return true;
        return Boolean(node.parts?.some(partHasUnhydratedSubAttachment));
    }

    function collectMedia(p, inRelated = false, isRoot = false) {
        if (!p) return;
        const mime = (p.mimeType || '').toLowerCase();
        // Standalone attached .eml (message/rfc822): record as one clean .eml attachment and keep rfc822Part whenever subparts need hydration!
        if (!isRoot && mime === 'message/rfc822') {
            const subPart = p.parts?.[0] || p;
            const subSubj = (
                (subPart.headers || []).find(h => h.name?.toLowerCase() === 'subject')?.value ||
                (p.headers || []).find(h => h.name?.toLowerCase() === 'subject')?.value ||
                p.filename ||
                'Attached_Email'
            ).trim();
            let emlName = (p.filename || subSubj || 'Attached_Email').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Attached_Email.eml';
            if (!/\.eml$/i.test(emlName)) emlName += '.eml';
            const needsSubHydration = !p.body?.attachmentId && !p.body?.data && partHasUnhydratedSubAttachment(p);
            const synthesizedEml = (!p.body?.attachmentId && !p.body?.data && p.parts?.length && !needsSubHydration)
                ? serializeGmailMimePartToEml(p)
                : '';
            const inlineB64 = p.body?.data || (synthesizedEml ? b64EncodeUtf8(synthesizedEml) : null);
            const rawSize = Number(p.body?.size || synthesizedEml.length || 4096);
            const kb = Math.max(1, Math.round(rawSize / 1024));
            attOut.push({
                messageId: msgId,
                attachmentId: p.body?.attachmentId || null,
                inlineData: inlineB64,
                rfc822Part: (!p.body?.attachmentId && !inlineB64) ? p : null,
                name: emlName,
                mimeType: 'message/rfc822',
                size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                previewUrl: '',
                usedInline: false
            });
            return;
        }
        const nextInRelated = inRelated || mime === 'multipart/related';
        const cidRaw = getHdr(p, 'content-id').replace(/^<|>$/g, '').trim();
        const xAttId = getHdr(p, 'x-attachment-id').replace(/^<|>$/g, '').trim();
        const contentLoc = getHdr(p, 'content-location').trim();
        const disp = getHdr(p, 'content-disposition').toLowerCase();
        const fname = String(p.filename || '').trim();
        const isSyntheticNoname = /^noname(\..*)?$/i.test(fname);
        const imgMime = inferImageMime(mime, (!isSyntheticNoname ? fname : '') || cidRaw || contentLoc);
        const isEmbeddedInlineImg = isInlineSignatureOrEmbeddedImagePart(p, inRelated);

        let dataUri = '';
        if (p.body?.data && (imgMime || cidRaw || xAttId)) {
            const cleanB64 = p.body.data.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
            dataUri = `data:${imgMime || 'image/png'};base64,${cleanB64}`;
        }

        const cidKeys = [
            cidRaw, cidRaw.toLowerCase(),
            cidRaw.split('@')[0], cidRaw.split('@')[0]?.toLowerCase(),
            xAttId, xAttId.toLowerCase(),
            (!contentLoc.includes('/') && !contentLoc.includes(':')) ? contentLoc : ''
        ].filter(Boolean);

        // Only push real user file attachments into attOut — skip embedded/signature CID & 'noname' inline images!
        let pushedAttIdx = -1;
        const hasRealFilename = Boolean(fname && !isSyntheticNoname);
        const shouldRecordAsAttachment = !isEmbeddedInlineImg && (hasRealFilename || (imgMime && !cidRaw && disp.startsWith('attachment'))) && p.body && (p.body.attachmentId || p.body.data);

        if (shouldRecordAsAttachment) {
            const kb = Math.max(1, Math.round((p.body.size || 0) / 1024));
            pushedAttIdx = attOut.length;
            attOut.push({
                messageId: msgId,
                attachmentId: p.body.attachmentId || null,
                inlineData: p.body.data || null,
                name: hasRealFilename ? fname : `image_${pushedAttIdx + 1}.${(imgMime.split('/')[1] || 'png').replace('+xml', '')}`,
                mimeType: imgMime || p.mimeType || 'application/octet-stream',
                size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                previewUrl: imgMime && dataUri ? dataUri : '',
                usedInline: false
            });
        }

        // Map CID keys even BEFORE Stage-2 deferred base64 data arrives so any CID-referenced image is ALWAYS marked usedInline
        if (cidKeys.length) {
            cidKeys.forEach(k => {
                if (dataUri && !cidMap[k]) cidMap[k] = dataUri;
                if (pushedAttIdx >= 0) {
                    if (!cidAttIndicesMap[k]) cidAttIndicesMap[k] = [];
                    cidAttIndicesMap[k].push(pushedAttIdx);
                }
            });
        }

        if (dataUri && cidRaw && disp.startsWith('inline') && !inRelated) {
            unreferencedInlineHtml.push({ cidKeys, dataUri, name: hasRealFilename ? fname : 'Inline image', attIdx: pushedAttIdx });
        }

        if (p.parts?.length) p.parts.forEach(ch => collectMedia(ch, nextInRelated, false));
    }

    function extractBodySegments(p, isRoot = false) {
        if (!p) return { htmlSegs: [], plainSegs: [] };
        const mime = (p.mimeType || '').toLowerCase();
        const disp = getHdr(p, 'content-disposition').toLowerCase();
        const fname = String(p.filename || '').trim();
        const isSyntheticNoname = /^noname(\..*)?$/i.test(fname);
        // Never merge attached .eml (message/rfc822) or explicit file attachments (.html transcripts, .txt files) into the email body!
        if (!isRoot && (mime === 'message/rfc822' || disp.startsWith('attachment'))) {
            return { htmlSegs: [], plainSegs: [] };
        }
        const cidRaw = getHdr(p, 'content-id').replace(/^<|>$/g, '').trim();
        const xAttId = getHdr(p, 'x-attachment-id').replace(/^<|>$/g, '').trim();
        const imgMime = inferImageMime(mime, (!isSyntheticNoname ? fname : '') || cidRaw);

        if (mime === 'multipart/alternative' && p.parts?.length) {
            let altHtml = [], altPlain = [];
            p.parts.forEach(ch => {
                const res = extractBodySegments(ch);
                if (res.htmlSegs.length) altHtml.push(...res.htmlSegs);
                if (res.plainSegs.length) altPlain.push(...res.plainSegs);
            });
            if (altHtml.length) return { htmlSegs: altHtml, plainSegs: [] };
            return { htmlSegs: [], plainSegs: altPlain };
        }

        if (p.parts?.length) {
            const htmlSegs = [], plainSegs = [];
            p.parts.forEach(ch => {
                const res = extractBodySegments(ch);
                htmlSegs.push(...res.htmlSegs);
                plainSegs.push(...res.plainSegs);
            });
            return { htmlSegs, plainSegs };
        }

        if (mime === 'text/html' && p.body?.data && !disp.startsWith('attachment') && !fname) {
            return { htmlSegs: [b64DecodeUtf8(p.body.data)], plainSegs: [] };
        }
        if (mime === 'text/plain' && p.body?.data && !disp.startsWith('attachment') && !fname) {
            return { htmlSegs: [], plainSegs: [b64DecodeUtf8(p.body.data)] };
        }
        // Inline image part without Content-ID (e.g. Apple Mail / mobile inline image)
        if (imgMime && p.body?.data && !cidRaw && !xAttId && (disp.startsWith('inline') || !fname || isSyntheticNoname)) {
            const cleanB64 = p.body.data.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
            const uri = `data:${imgMime};base64,${cleanB64}`;
            const matchAtt = attOut.find(a => a.inlineData === p.body.data);
            if (matchAtt) matchAtt.usedInline = true;
            const imgTag = `<div style="margin:10px 0;"><img src="${uri}" alt="${esc((!isSyntheticNoname && fname) || 'Inline image')}" style="max-width:100%;height:auto;border-radius:6px;"></div>`;
            return { htmlSegs: [imgTag], plainSegs: [] };
        }
        return { htmlSegs: [], plainSegs: [] };
    }

    collectMedia(payload, false, true);
    const { htmlSegs, plainSegs } = extractBodySegments(payload, true);

    let html = '';
    if (htmlSegs.length) {
        html = htmlSegs.join('\n');
        if (plainSegs.length && htmlSegs.every(s => s.startsWith('<div style="margin:10px 0;"><img '))) {
            html = `<div class="whitespace-pre-wrap break-words">${esc(plainSegs.join('\n\n'))}</div>` + html;
        }
    } else if (plainSegs.length) {
        html = `<div class="whitespace-pre-wrap break-words">${esc(plainSegs.join('\n\n'))}</div>`;
    }

    const matchedCids = new Set();
    if (html) {
        html = html.replace(/cid:([^"'\s)>]+)/gi, (fullMatch, rawKey) => {
            const cleanKey = rawKey.replace(/^<|>$/g, '').trim();
            let decodedKey = cleanKey;
            try { decodedKey = decodeURIComponent(cleanKey); } catch (_) {}
            const candidates = [
                cleanKey, decodedKey,
                cleanKey.toLowerCase(), decodedKey.toLowerCase(),
                cleanKey.split('@')[0], decodedKey.split('@')[0],
                cleanKey.split('@')[0]?.toLowerCase(), decodedKey.split('@')[0]?.toLowerCase()
            ].filter(Boolean);

            // Even if dataUri hasn't arrived yet (Stage 1 deferred media), mark any matching attOut entries as usedInline immediately!
            candidates.forEach(k => {
                if (cidAttIndicesMap[k]?.length) {
                    matchedCids.add(k);
                    cidAttIndicesMap[k].forEach(idx => {
                        if (attOut[idx]) attOut[idx].usedInline = true;
                    });
                }
            });

            for (const k of candidates) {
                if (cidMap[k]) {
                    matchedCids.add(k);
                    return cidMap[k];
                }
            }
            // Hide unresolved cid: placeholder cleanly until Stage-2 deferred hydration swaps in the data URI
            return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        });
    }

    unreferencedInlineHtml.forEach(item => {
        const wasUsed = item.cidKeys.some(k => matchedCids.has(k));
        if (!wasUsed) {
            if (item.attIdx >= 0 && attOut[item.attIdx]) attOut[item.attIdx].usedInline = true;
            html += `<div style="margin:10px 0;"><img src="${item.dataUri}" alt="${esc(item.name)}" style="max-width:100%;height:auto;border-radius:6px;"></div>`;
        }
    });

    // Remove any attOut entries that were discovered to be inline CID images so m.attachments ONLY contains genuine attachments!
    for (let i = attOut.length - 1; i >= 0; i--) {
        if (attOut[i].usedInline) {
            attOut.splice(i, 1);
        }
    }

    if (html) {
        return `<div class="gmail-html-body">${sanitizeHtml(html)}</div>`;
    }
    return '<p class="italic text-slate-400">(No content)</p>';
}

// =====================================================================
// GLOBAL STANDARD GMAIL-GRADE CLIPBOARD PASTE & EMAIL CONTRAST ENGINE
// =====================================================================
const cssColorParseCache = new Map();
let sharedColorCanvasCtx = null;

export function parseCssColorToRgba(rawVal) {
    if (!rawVal) return null;
    const s = String(rawVal).replace(/!important/gi, '').trim().toLowerCase();
    if (!s || s === 'transparent' || s === 'none' || s === 'inherit' || s === 'initial' || s === 'unset' || s === 'currentcolor' || s === 'auto') {
        return s === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : null;
    }
    if (s === 'windowtext') return { r: 32, g: 33, b: 36, a: 1 };
    if (cssColorParseCache.has(s)) return cssColorParseCache.get(s);

    let out = null;
    const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hexMatch) {
        const h = hexMatch[1];
        if (h.length === 3 || h.length === 4) {
            out = {
                r: parseInt(h[0] + h[0], 16),
                g: parseInt(h[1] + h[1], 16),
                b: parseInt(h[2] + h[2], 16),
                a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1
            };
        } else {
            out = {
                r: parseInt(h.slice(0, 2), 16),
                g: parseInt(h.slice(2, 4), 16),
                b: parseInt(h.slice(4, 6), 16),
                a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
            };
        }
    } else {
        const rgbMatch = s.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.%]+))?\s*\)$/);
        if (rgbMatch) {
            let alpha = 1;
            if (rgbMatch[4] !== undefined) {
                alpha = rgbMatch[4].endsWith('%') ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
            }
            out = {
                r: Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[1])))),
                g: Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[2])))),
                b: Math.max(0, Math.min(255, Math.round(parseFloat(rgbMatch[3])))),
                a: Math.max(0, Math.min(1, isNaN(alpha) ? 1 : alpha))
            };
        }
    }

    if (!out) {
        try {
            if (!sharedColorCanvasCtx) {
                const c = document.createElement('canvas');
                c.width = 1;
                c.height = 1;
                sharedColorCanvasCtx = c.getContext('2d', { willReadFrequently: true });
            }
            const ctx = sharedColorCanvasCtx;
            ctx.fillStyle = '#010203';
            ctx.fillStyle = s;
            const norm = ctx.fillStyle;
            if (norm !== '#010203' || s === '#010203' || s === 'rgb(1, 2, 3)') {
                if (norm.startsWith('#') && norm.length === 7) {
                    out = {
                        r: parseInt(norm.slice(1, 3), 16),
                        g: parseInt(norm.slice(3, 5), 16),
                        b: parseInt(norm.slice(5, 7), 16),
                        a: 1
                    };
                } else {
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.fillRect(0, 0, 1, 1);
                    const px = ctx.getImageData(0, 0, 1, 1).data;
                    out = { r: px[0], g: px[1], b: px[2], a: +(px[3] / 255).toFixed(3) };
                }
            }
        } catch (_) {}
    }

    if (cssColorParseCache.size > 1500) cssColorParseCache.clear();
    cssColorParseCache.set(s, out);
    return out;
}

export function srgbChannelToLin(c) {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function relativeLuminanceRgb(r, g, b) {
    return 0.2126 * srgbChannelToLin(r) + 0.7152 * srgbChannelToLin(g) + 0.0722 * srgbChannelToLin(b);
}

export function wcagContrastRatio(lum1, lum2) {
    const hi = Math.max(lum1, lum2);
    const lo = Math.min(lum1, lum2);
    return (hi + 0.05) / (lo + 0.05);
}

export function rgbToHslObj(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const mx = Math.max(rn, gn, bn), mn = Math.min(rn, gn, bn);
    const l = (mx + mn) / 2;
    const d = mx - mn;
    if (d === 0) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (mx === rn) h = ((gn - bn) / d) % 6;
    else if (mx === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = (h * 60 + 360) % 360;
    return { h, s, l };
}

export function hslToRgbObj(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let rp = 0, gp = 0, bp = 0;
    if (h < 60) { rp = c; gp = x; }
    else if (h < 120) { rp = x; gp = c; }
    else if (h < 180) { gp = c; bp = x; }
    else if (h < 240) { gp = x; bp = c; }
    else if (h < 300) { rp = x; bp = c; }
    else { rp = c; bp = x; }
    return {
        r: Math.max(0, Math.min(255, Math.round((rp + m) * 255))),
        g: Math.max(0, Math.min(255, Math.round((gp + m) * 255))),
        b: Math.max(0, Math.min(255, Math.round((bp + m) * 255)))
    };
}

export function rgbToHexStr(r, g, b) {
    return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function extractBackgroundColorToken(el) {
    const bgCol = el.style?.backgroundColor || '';
    if (bgCol && bgCol !== 'initial' && bgCol !== 'inherit') return bgCol;
    const bgAttr = el.getAttribute?.('bgcolor') || '';
    if (bgAttr) return bgAttr;
    const bgShort = el.style?.background || '';
    if (bgShort && !/url\(|gradient\(/i.test(bgShort)) {
        const tokens = bgShort.trim().split(/\s+/);
        for (const tok of tokens) {
            const parsed = parseCssColorToRgba(tok);
            if (parsed) return tok;
        }
    }
    return '';
}

export function isThinDividerElement(el) {
    if (!el || !['TD', 'TH', 'DIV', 'HR', 'SPAN', 'P'].includes(el.tagName)) return false;
    if (el.tagName === 'HR') return true;
    const txt = (el.textContent || '').replace(/\u00a0/g, '').trim();
    if (txt.length > 0 || el.querySelector?.('img')) return false;
    const st = el.style || {};
    const hVal = parseFloat(el.getAttribute?.('height') || st.height || st.minHeight || st.maxHeight || '');
    const wVal = parseFloat(el.getAttribute?.('width') || st.width || st.minWidth || st.maxWidth || '');
    const fsVal = parseFloat(st.fontSize || '');
    const lhVal = parseFloat(st.lineHeight || '');
    return (hVal > 0 && hVal <= 4) || (wVal > 0 && wVal <= 4) || (fsVal > 0 && fsVal <= 3) || (lhVal > 0 && lhVal <= 4);
}

export function restoreDarkModeOriginalAttrs(el) {
    // Restore original light-mode colors saved by Gmail / Outlook / Office dark-mode wrappers (data-ogsc, data-ogsb, etc.)
    if (!el?.getAttribute) return;
    const ogsc = el.getAttribute('data-ogsc');
    const ogac = el.getAttribute('data-ogac');
    const ogsb = el.getAttribute('data-ogsb');
    const ogab = el.getAttribute('data-ogab');
    if (ogsc && el.style) el.style.color = ogsc;
    else if (ogac) el.setAttribute('color', ogac);
    if (ogsb && el.style) el.style.backgroundColor = ogsb;
    else if (ogab) el.setAttribute('bgcolor', ogab);
}

export function recoverLightModeColorFromDarkCopy(rgba, isLink = false) {
    // Reconstructs crisp light-mode brand/gray ink when clipboard HTML was copied from a Dark Mode surface
    const hsl = rgbToHslObj(rgba.r, rgba.g, rgba.b);
    const lum = relativeLuminanceRgb(rgba.r, rgba.g, rgba.b);
    const spread = Math.max(rgba.r, rgba.g, rgba.b) - Math.min(rgba.r, rgba.g, rgba.b);

    if (hsl.s < 0.14 && spread < 26) {
        // Near-white dark-mode body text (#e8eaed / #ededed / #f5f5f5) -> clean dark ink
        if (lum > 0.72) return isLink ? '#1155cc' : '#222222';
        // Intentional medium-gray signature metadata (#939598 / #9aa0a6 / #7f7f7f) -> keep clean gray
        if (lum >= 0.16 && lum <= 0.72) {
            const targetL = Math.min(0.58, Math.max(0.38, hsl.l));
            const gRgb = hslToRgbObj(hsl.h, hsl.s, targetL);
            return rgbToHexStr(gRgb.r, gRgb.g, gRgb.b);
        }
        return rgbToHexStr(rgba.r, rgba.g, rgba.b);
    }

    // Chromatic brand color lightened by Dark Mode (e.g. Gmail Dark Theme turning #154984 navy into #8ab4f8)
    let targetL = hsl.l;
    let targetS = hsl.s;
    if (lum > 0.36) {
        targetL = Math.max(0.24, Math.min(0.34, 1 - hsl.l * 0.68));
        targetS = Math.min(0.85, Math.max(hsl.s, 0.62));
    }
    let adj = hslToRgbObj(hsl.h, targetS, targetL);
    let cr = wcagContrastRatio(relativeLuminanceRgb(adj.r, adj.g, adj.b), 1.0);
    while (cr < 4.5 && targetL > 0.12) {
        targetL = Math.max(0.10, targetL - 0.03);
        adj = hslToRgbObj(hsl.h, targetS, targetL);
        cr = wcagContrastRatio(relativeLuminanceRgb(adj.r, adj.g, adj.b), 1.0);
    }
    return rgbToHexStr(adj.r, adj.g, adj.b);
}

export function ensureVisibleBorderColor(colorToken, hadDarkBg = false) {
    const rgba = parseCssColorToRgba(colorToken);
    if (!rgba || rgba.a < 0.12) return '#64748b';
    if (hadDarkBg) return recoverLightModeColorFromDarkCopy(rgba, false);
    const er = Math.round(rgba.r * rgba.a + 255 * (1 - rgba.a));
    const eg = Math.round(rgba.g * rgba.a + 255 * (1 - rgba.a));
    const eb = Math.round(rgba.b * rgba.a + 255 * (1 - rgba.a));
    const lum = relativeLuminanceRgb(er, eg, eb);
    const { s } = rgbToHslObj(er, eg, eb);
    // Darken ultra-faint near-white gray borders (#f1f5f9, #e5e7eb) so table borders are unmistakably visible
    if (lum > 0.78 && s < 0.20) return '#64748b';
    return rgbToHexStr(er, eg, eb);
}

export function normalizeBorderValueCss(rawVal, hadDarkBg = false, darkenFaintGray = false) {
    if (!rawVal) return '';
    let val = String(rawVal)
        .replace(/!important/gi, '')
        .replace(/windowtext/gi, '#334155')
        .replace(/\b(initial|inherit|currentcolor|auto)\b/gi, '')
        .replace(/(^|[\s:(])0?\.\d+\s*pt\b/gi, '$11px')
        .replace(/\b(\d+(?:\.\d+)?)\s*pt\b/gi, (_, n) => `${Math.max(1, Math.round(parseFloat(n) * (4 / 3)))}px`)
        .replace(/\s+/g, ' ')
        .trim();
    if (!val || val === 'none' || val === 'hidden' || /^0([a-z%]+)?(\s|$)/i.test(val) || /\b(none|hidden)\b/i.test(val)) {
        return '';
    }
    const widthMatch = val.match(/\b(\d+(?:\.\d+)?)\s*(px|em|rem)\b/i);
    if (widthMatch && parseFloat(widthMatch[1]) <= 0) return '';

    const styleMatch = val.match(/\b(solid|dashed|dotted|double|groove|ridge|inset|outset)\b/i);
    const styleStr = styleMatch ? styleMatch[1].toLowerCase() : 'solid';
    const widthStr = widthMatch
        ? `${Math.max(1, Math.round(parseFloat(widthMatch[1])))}${widthMatch[2].toLowerCase()}`
        : (/\bthick\b/i.test(val) ? '3px' : (/\bmedium\b/i.test(val) ? '2px' : '1px'));

    let colorStr = '#64748b';
    const colMatch = val.match(/(#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))/i);
    if (colMatch) {
        colorStr = darkenFaintGray
            ? ensureVisibleBorderColor(colMatch[1], hadDarkBg)
            : (hadDarkBg ? ensureVisibleBorderColor(colMatch[1], true) : colMatch[1]);
    } else {
        const stripped = val
            .replace(/\b\d+(?:\.\d+)?\s*(px|em|rem)\b/gi, '')
            .replace(/\b(thin|medium|thick|solid|dashed|dotted|double|groove|ridge|inset|outset)\b/gi, '')
            .trim();
        if (stripped && parseCssColorToRgba(stripped)) {
            colorStr = darkenFaintGray ? ensureVisibleBorderColor(stripped, hadDarkBg) : stripped;
        }
    }
    return `${widthStr} ${styleStr} ${colorStr}`;
}

export function isZeroCssWidth(rawWidth) {
    if (!rawWidth) return false;
    const s = String(rawWidth).trim();
    if (!s) return false;
    const tokens = s.split(/\s+/);
    return tokens.every(t => /^0([a-z%]+)?$/i.test(t) || parseFloat(t) === 0);
}

export function collectElementBorderDeclarations(el, hadDarkBg = false) {
    const st = el.style || {};
    const out = [];
    const isTblNode = ['TABLE', 'TR', 'TH', 'TD'].includes(el.tagName);

    if (st.border && !isZeroCssWidth(st.borderWidth)) {
        const fullBorder = normalizeBorderValueCss(st.border, hadDarkBg, isTblNode);
        if (fullBorder) {
            out.push(`border: ${fullBorder}`);
            return out;
        }
    }
    // Synthesize full shorthand ONLY when a non-zero single width and valid single style exist across all 4 sides
    if (st.borderStyle && !/\s/.test(st.borderStyle.trim()) && !/^(none|hidden|initial|inherit)$/i.test(st.borderStyle.trim())) {
        if (!isZeroCssWidth(st.borderWidth)) {
            const hasMultiWidth = st.borderWidth && /\s/.test(st.borderWidth.trim());
            const hasMultiColor = st.borderColor && /\)\s+|#[0-9a-f]+\s+/i.test(st.borderColor.trim());
            if (!hasMultiWidth && !hasMultiColor) {
                const wRaw = (st.borderWidth && st.borderWidth !== 'initial') ? st.borderWidth.trim() : '1px';
                const cRaw = (st.borderColor && st.borderColor !== 'initial') ? st.borderColor.trim() : '#64748b';
                const synth = normalizeBorderValueCss(`${wRaw} ${st.borderStyle.trim()} ${cRaw}`, hadDarkBg, isTblNode);
                if (synth) {
                    out.push(`border: ${synth}`);
                    return out;
                }
            }
        }
    }

    const sides = [
        { prop: 'borderTop', css: 'border-top', w: 'borderTopWidth', s: 'borderTopStyle', c: 'borderTopColor' },
        { prop: 'borderRight', css: 'border-right', w: 'borderRightWidth', s: 'borderRightStyle', c: 'borderRightColor' },
        { prop: 'borderBottom', css: 'border-bottom', cssW: 'border-bottom-width', w: 'borderBottomWidth', s: 'borderBottomStyle', c: 'borderBottomColor' },
        { prop: 'borderLeft', css: 'border-left', w: 'borderLeftWidth', s: 'borderLeftStyle', c: 'borderLeftColor' }
    ];
    sides.forEach(({ prop, css, w, s, c }) => {
        if (st[w] && isZeroCssWidth(st[w])) return;
        let rawSide = (st[prop] || '').trim();
        if (!rawSide && st[s] && !/^(none|hidden|initial|inherit)$/i.test(st[s].trim())) {
            const widthPart = (st[w] && st[w] !== 'initial') ? st[w].trim() : '1px';
            const colPart = (st[c] && st[c] !== 'initial') ? st[c].trim() : '#64748b';
            rawSide = `${widthPart} ${st[s].trim()} ${colPart}`;
        }
        const cleanSide = normalizeBorderValueCss(rawSide, hadDarkBg, isTblNode);
        if (cleanSide) out.push(`${css}: ${cleanSide}`);
    });
    return out;
}

export function isLayoutOrSignatureTable(tbl) {
    if (!tbl || tbl.tagName !== 'TABLE') return true;
    if (tbl.closest('[data-pm-sig], .gmail_signature, [data-smartmail="gmail_signature"]')) return true;
    if (tbl.getAttribute('data-pm-layout') === '1') return true;
    if (tbl.getAttribute('data-pm-grid') === '1') return false;
    const role = (tbl.getAttribute('role') || '').trim().toLowerCase();
    if (role === 'presentation' || role === 'none') return true;

    const cls = `${tbl.className || ''} ${tbl.getAttribute('id') || ''}`;
    if (/MsoTableGrid|MsoNormalTable|dataframe|sheets|grid|wikitable|table/i.test(cls) ||
        tbl.closest('google-sheets-html-origin') ||
        tbl.hasAttribute('data-sheets-root') ||
        tbl.querySelector('th, thead, colgroup, col, [data-sheets-value]')) {
        return false;
    }

    const hasAnyInlineBorder = collectElementBorderDeclarations(tbl, false).length > 0 ||
        [...tbl.querySelectorAll('tr, th, td')].some(c => collectElementBorderDeclarations(c, false).length > 0);
    if (hasAnyInlineBorder) return false;

    const bAttr = (tbl.getAttribute('border') || '').trim();
    if (bAttr === '0') {
        const rows = tbl.querySelectorAll('tr');
        if (rows.length <= 2 && tbl.querySelector('img')) {
            return true;
        }
    }
    return false;
}

export function enforceDataTableBordersAndPadding(tbl, fallbackBorder = '1px solid #64748b') {
    if (!tbl || isLayoutOrSignatureTable(tbl)) {
        if (tbl && !tbl.closest('[data-pm-sig], .gmail_signature') && (tbl.getAttribute('border') === '0' || (tbl.getAttribute('role') || '').toLowerCase() === 'presentation')) {
            tbl.setAttribute('data-pm-layout', '1');
        }
        return;
    }
    const st = tbl.style;
    st.borderCollapse = 'collapse';
    st.borderSpacing = '0';
    if (!st.maxWidth) st.maxWidth = '100%';

    const tblBorders = collectElementBorderDeclarations(tbl, false);
    const tableBorderVal = tblBorders.find(d => d.startsWith('border:'))?.slice(7).trim() || fallbackBorder;
    st.border = tableBorderVal;
    tbl.setAttribute('border', '1');
    tbl.setAttribute('data-pm-grid', '1');
    if (!tbl.hasAttribute('cellspacing')) tbl.setAttribute('cellspacing', '0');
    if (!tbl.hasAttribute('cellpadding')) tbl.setAttribute('cellpadding', '6');

    const cellPadAttr = tbl.getAttribute('cellpadding');
    tbl.querySelectorAll('th, td').forEach(cell => {
        if (isThinDividerElement(cell)) return;
        const cSt = cell.style;
        const cellDecls = collectElementBorderDeclarations(cell, false);
        const fullDecl = cellDecls.find(d => d.startsWith('border:'));
        if (fullDecl) {
            cSt.border = fullDecl.slice(7).trim();
        } else {
            const sideMap = { 'border-top': '', 'border-right': '', 'border-bottom': '', 'border-left': '' };
            cellDecls.forEach(d => {
                const idx = d.indexOf(':');
                if (idx > 0) {
                    const k = d.slice(0, idx).trim().toLowerCase();
                    if (k in sideMap) sideMap[k] = d.slice(idx + 1).trim();
                }
            });
            if (!sideMap['border-top'] && !sideMap['border-right'] && !sideMap['border-bottom'] && !sideMap['border-left']) {
                cSt.border = tableBorderVal;
            } else {
                cSt.borderTop = sideMap['border-top'] || tableBorderVal;
                cSt.borderRight = sideMap['border-right'] || tableBorderVal;
                cSt.borderBottom = sideMap['border-bottom'] || tableBorderVal;
                cSt.borderLeft = sideMap['border-left'] || tableBorderVal;
            }
        }
        if (!cSt.padding && !cSt.paddingTop && !cSt.paddingBottom && !cSt.paddingLeft && !cSt.paddingRight) {
            const padNum = parseInt(cellPadAttr || '', 10);
            cSt.padding = (!isNaN(padNum) && padNum > 0 && padNum !== 6) ? `${padNum}px` : '6px 10px';
        }
        if (cell.tagName === 'TH' && !cSt.fontWeight) {
            cSt.fontWeight = '700';
        }
    });
}

export function detectDarkClipboardRoot(bodyEl) {
    if (!bodyEl) return false;
    const isDarkContainer = (el) => {
        if (!el || isThinDividerElement(el) || ['TABLE', 'THEAD', 'TR', 'TH', 'TD'].includes(el.tagName)) return false;
        const rgba = parseCssColorToRgba(extractBackgroundColorToken(el));
        return Boolean(rgba && rgba.a >= 0.2 && relativeLuminanceRgb(rgba.r, rgba.g, rgba.b) < 0.40);
    };
    if (isDarkContainer(bodyEl)) return true;
    return [...bodyEl.children].some(ch => isDarkContainer(ch) || [...(ch.children || [])].some(isDarkContainer));
}

export function resolveCleanEmailBackground(el, rawBgStr, allowHighlightAndCellFill = true, hadDarkRoot = false) {
    const rgba = parseCssColorToRgba(rawBgStr);
    if (!rgba || rgba.a < 0.08) return { keepHex: null, hadDarkBg: false, effectiveBg: null };

    let er = Math.round(rgba.r * rgba.a + 255 * (1 - rgba.a));
    let eg = Math.round(rgba.g * rgba.a + 255 * (1 - rgba.a));
    let eb = Math.round(rgba.b * rgba.a + 255 * (1 - rgba.a));

    if (isThinDividerElement(el)) {
        const hex = hadDarkRoot ? recoverLightModeColorFromDarkCopy({ r: er, g: eg, b: eb, a: 1 }, false) : rgbToHexStr(er, eg, eb);
        return { keepHex: hex, hadDarkBg: false, effectiveBg: { r: er, g: eg, b: eb } };
    }

    const lum = relativeLuminanceRgb(er, eg, eb);
    const { s } = rgbToHslObj(er, eg, eb);
    const tag = el.tagName;
    const isTableCellOrRow = ['TH', 'TD', 'TR', 'THEAD', 'TFOOT'].includes(tag);

    // Preserve table cell/header fills (subtle light gray #f8fafc/#f3f4f6, pastel tints, AND intentional dark corporate table headers!)
    if (isTableCellOrRow && allowHighlightAndCellFill) {
        if (lum > 0.99) {
            return { keepHex: null, hadDarkBg: false, effectiveBg: null };
        }
        if (lum < 0.42 && hadDarkRoot && s < 0.14) {
            return { keepHex: null, hadDarkBg: true, effectiveBg: null };
        }
        return {
            keepHex: rgbToHexStr(er, eg, eb),
            hadDarkBg: false,
            effectiveBg: { r: er, g: eg, b: eb }
        };
    }

    if (lum < 0.42) {
        return { keepHex: null, hadDarkBg: true, effectiveBg: null };
    }
    if (lum > 0.96 || !allowHighlightAndCellFill) {
        return { keepHex: null, hadDarkBg: false, effectiveBg: null };
    }

    const isHighlightInline = tag === 'MARK' || ((tag === 'SPAN' || tag === 'FONT') && s >= 0.14 && lum >= 0.45);
    const isCodeInline = tag === 'CODE' || tag === 'KBD';

    if (isHighlightInline || isCodeInline) {
        return {
            keepHex: rgbToHexStr(er, eg, eb),
            hadDarkBg: false,
            effectiveBg: { r: er, g: eg, b: eb }
        };
    }
    return { keepHex: null, hadDarkBg: false, effectiveBg: null };
}

export function resolveCleanEmailTextColor(tagName, rawFgStr, effectiveBgRgb, hadDarkBg = false, isExplicitUserColor = false) {
    const rgba = parseCssColorToRgba(rawFgStr);
    if (!rgba || rgba.a < 0.08) return null;

    const bg = effectiveBgRgb || { r: 255, g: 255, b: 255 };
    const bgLum = relativeLuminanceRgb(bg.r, bg.g, bg.b);

    // Preserve light/white text when placed inside an intentional dark table header/cell
    if (bgLum < 0.42 && !hadDarkBg) {
        const er = Math.round(rgba.r * rgba.a + bg.r * (1 - rgba.a));
        const eg = Math.round(rgba.g * rgba.a + bg.g * (1 - rgba.a));
        const eb = Math.round(rgba.b * rgba.a + bg.b * (1 - rgba.a));
        const fgLum = relativeLuminanceRgb(er, eg, eb);
        if (wcagContrastRatio(fgLum, bgLum) >= 3.5) {
            return rgbToHexStr(er, eg, eb);
        }
        return '#ffffff';
    }

    if (hadDarkBg) {
        const recovered = recoverLightModeColorFromDarkCopy(rgba, tagName === 'A');
        return recovered === '#222222' ? null : recovered;
    }

    let er = Math.round(rgba.r * rgba.a + bg.r * (1 - rgba.a));
    let eg = Math.round(rgba.g * rgba.a + bg.g * (1 - rgba.a));
    let eb = Math.round(rgba.b * rgba.a + bg.b * (1 - rgba.a));

    let fgLum = relativeLuminanceRgb(er, eg, eb);
    let cr = wcagContrastRatio(fgLum, bgLum);
    const hsl = rgbToHslObj(er, eg, eb);
    const rgbSpread = Math.max(er, eg, eb) - Math.min(er, eg, eb);

    if (tagName === 'A') {
        if (fgLum > 0.72) return '#1155cc';
        let l = hsl.l;
        while (cr < 4.2 && l > 0.12) {
            l = Math.max(0.10, l - 0.03);
            const adj = hslToRgbObj(hsl.h, Math.max(hsl.s, 0.55), l);
            er = adj.r; eg = adj.g; eb = adj.b;
            cr = wcagContrastRatio(relativeLuminanceRgb(er, eg, eb), bgLum);
        }
        return rgbToHexStr(er, eg, eb);
    }

    if (isExplicitUserColor) {
        if (fgLum <= 0.65) return rgbToHexStr(er, eg, eb);
        let l = hsl.l;
        while (cr < 3.5 && l > 0.10) {
            l = Math.max(0.08, l - 0.04);
            const adj = hslToRgbObj(hsl.h, hsl.s, l);
            er = adj.r; eg = adj.g; eb = adj.b;
            cr = wcagContrastRatio(relativeLuminanceRgb(er, eg, eb), bgLum);
        }
        return rgbToHexStr(er, eg, eb);
    }

    if (hsl.s < 0.18 && rgbSpread < 30) {
        if (fgLum >= 0.14 && fgLum <= 0.50) {
            return rgbToHexStr(er, eg, eb);
        }
        return null;
    }

    let l = hsl.l;
    while (cr < 4.5 && l > 0.12) {
        l = Math.max(0.10, l - 0.03);
        const adj = hslToRgbObj(hsl.h, hsl.s, l);
        er = adj.r; eg = adj.g; eb = adj.b;
        cr = wcagContrastRatio(relativeLuminanceRgb(er, eg, eb), bgLum);
    }
    return rgbToHexStr(er, eg, eb);
}

export function normalizeMsoAndColorTokens(cssStr) {
    if (!cssStr) return '';
    let out = cssStr
        .replace(/windowtext/gi, '#202124')
        .replace(/mso-highlight:\s*([^;]+)/gi, 'background-color: $1')
        .replace(/mso-border-alt:\s*([^;]+)/gi, (_, val) => {
            const cleanVal = val.replace(/windowtext/gi, '#64748b').trim();
            return `border: ${cleanVal}`;
        })
        .replace(/mso-border-(top|right|bottom|left)-alt:\s*([^;]+)/gi, (_, side, val) => {
            const cleanVal = val.replace(/windowtext/gi, '#64748b').trim();
            return `border-${side.toLowerCase()}: ${cleanVal}`;
        });
    out = out.replace(/(^|[\s:(])0?\.\d+\s*pt\b/gi, '$11px');
    return out;
}

export function parseCssFontSizeToPx(rawSize) {
    if (!rawSize) return null;
    const s = String(rawSize).trim().toLowerCase();
    const num = parseFloat(s);
    if (isNaN(num) || num <= 0) {
        const kw = { 'xx-small': 10, 'x-small': 11, 'small': 12, 'medium': 14, 'large': 18, 'x-large': 22, 'xx-large': 28 };
        return kw[s] || null;
    }
    if (s.endsWith('pt')) return Math.round(num * (4 / 3));
    if (s.endsWith('rem') || s.endsWith('em')) return Math.round(num * 14);
    if (s.endsWith('%')) return Math.round((num / 100) * 14);
    if (s.endsWith('px') || /^[0-9.]+$/.test(s)) return Math.round(num);
    return null;
}

export function cleanPastedInlineStyle(el, { keepBgHex = null, keepFgHex = null, hadDarkBg = false } = {}) {
    const tag = el.tagName;
    const isTablePart = ['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'COL', 'COLGROUP'].includes(tag);
    const isImg = tag === 'IMG';
    const isPreOrCode = tag === 'PRE' || tag === 'CODE';
    const thinDivider = isThinDividerElement(el);
    const st = el.style;
    const kept = [];

    if (keepFgHex) kept.push(`color: ${keepFgHex}`);
    if (keepBgHex) {
        kept.push(`background-color: ${keepBgHex}`);
        if ((tag === 'SPAN' || tag === 'MARK') && !thinDivider) {
            kept.push('padding: 0 2px', 'border-radius: 2px');
        }
    }

    if (thinDivider) {
        if (st.height) kept.push(`height: ${st.height}`);
        if (st.width) kept.push(`width: ${st.width}`);
        if (st.lineHeight) kept.push(`line-height: ${st.lineHeight}`);
        if (st.fontSize) kept.push(`font-size: ${st.fontSize}`);
    }

    const ff = (st.fontFamily || '').replace(/"/g, "'").trim();
    if (isPreOrCode) {
        kept.push('font-family: Consolas, Menlo, Monaco, monospace');
    } else if (ff && !/^(inherit|initial|unset|-apple-system|BlinkMacSystemFont)/i.test(ff)) {
        kept.push(`font-family: ${ff}`);
    }

    const fw = (st.fontWeight || '').trim().toLowerCase();
    if (fw && fw !== 'normal' && fw !== '400' && tag !== 'STRONG' && tag !== 'B' && !/^H[1-6]$/.test(tag)) {
        const fwNum = parseInt(fw, 10);
        if (fw === 'bold' || fw === 'bolder' || (!isNaN(fwNum) && fwNum >= 500)) {
            kept.push('font-weight: 700');
        }
    } else if (tag === 'TH') {
        kept.push('font-weight: 700');
    }
    const fs = (st.fontStyle || '').trim().toLowerCase();
    if (fs === 'italic' && tag !== 'EM' && tag !== 'I') kept.push('font-style: italic');

    const td = (st.textDecoration || st.textDecorationLine || '').trim().toLowerCase();
    if (td.includes('underline') && tag !== 'U' && tag !== 'A') kept.push('text-decoration: underline');
    else if (td.includes('line-through') && tag !== 'S' && tag !== 'STRIKE' && tag !== 'DEL') kept.push('text-decoration: line-through');
    else if (td === 'none' && tag === 'A') kept.push('text-decoration: none');

    const pxSize = parseCssFontSizeToPx(st.fontSize);
    if (pxSize && !/^H[1-6]$/.test(tag) && !thinDivider) {
        kept.push(`font-size: ${Math.max(9, Math.min(36, pxSize))}px`);
    }
    if (st.lineHeight && !thinDivider && st.lineHeight !== 'normal') {
        kept.push(`line-height: ${st.lineHeight}`);
    }

    const ta = (st.textAlign || '').trim().toLowerCase();
    if (['left', 'center', 'right', 'justify'].includes(ta)) kept.push(`text-align: ${ta}`);

    const borderDecls = collectElementBorderDeclarations(el, hadDarkBg);

    if (isTablePart) {
        if (tag === 'TABLE') {
            kept.push('border-collapse: collapse', 'border-spacing: 0', 'max-width: 100%');
            kept.push(...borderDecls);
            if (st.width && !st.width.endsWith('px')) kept.push(`width: ${st.width}`);
        } else if (tag === 'TR') {
            kept.push(...borderDecls);
        } else if (tag === 'TH' || tag === 'TD') {
            kept.push(...borderDecls);
            const va = (st.verticalAlign || '').trim().toLowerCase();
            if (['top', 'middle', 'bottom', 'baseline'].includes(va)) kept.push(`vertical-align: ${va}`);
            if (st.padding || st.paddingLeft || st.paddingRight || st.paddingTop || st.paddingBottom) {
                if (st.padding) kept.push(`padding: ${st.padding}`);
                else {
                    ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(pp => {
                        if (st[pp]) kept.push(`${pp.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}: ${st[pp]}`);
                    });
                }
            } else if (!thinDivider) {
                const parentTbl = el.closest('table');
                const hasGridBorder = Boolean(parentTbl && (parentTbl.getAttribute('data-pm-grid') === '1' || (parentTbl.getAttribute('border') && parentTbl.getAttribute('border') !== '0')));
                if (hasGridBorder) kept.push('padding: 6px 10px');
            }
        }
    } else if (isImg) {
        kept.push('max-width: 100%', 'height: auto');
        const wPx = parseFloat(st.width || el.getAttribute('width') || '');
        if (!isNaN(wPx) && wPx > 0 && wPx <= 640) kept.push(`width: ${Math.round(wPx)}px`);
        if (st.verticalAlign) kept.push(`vertical-align: ${st.verticalAlign}`);
        if (el.closest('a')) kept.push('border: 0');
    } else if (tag === 'BLOCKQUOTE') {
        kept.push('border-left: 3px solid #cbd5e1', 'padding-left: 12px', 'margin: 8px 0', 'color: #334155');
    } else if (tag === 'PRE') {
        kept.push('background-color: #f8fafc', 'border: 1px solid #e2e8f0', 'border-radius: 6px', 'padding: 10px 12px', 'white-space: pre-wrap', 'word-break: break-word', 'color: #0f172a', 'margin: 8px 0');
    } else if (tag === 'HR') {
        if (borderDecls.length) kept.push(...borderDecls);
        else if (keepBgHex) kept.push('border: none', `border-top: 1px solid ${keepBgHex}`);
        else kept.push('border: none', 'border-top: 1px solid #94a3b8');
        kept.push(`margin: ${st.margin || '8px 0'}`);
    } else if (/^H[1-6]$/.test(tag)) {
        const hSizes = { H1: 22, H2: 19, H3: 17, H4: 15, H5: 14, H6: 13 };
        kept.push(`font-size: ${hSizes[tag]}px`, 'font-weight: 700', 'line-height: 1.35', 'margin: 10px 0 6px 0');
    } else if (tag === 'P' || tag === 'DIV' || tag === 'SPAN') {
        kept.push(...borderDecls);
        ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(pp => {
            if (st[pp]) kept.push(`${pp.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}: ${st[pp]}`);
        });
        if (tag === 'P') {
            const mRaw = (st.margin || '').trim();
            const mbRaw = (st.marginBottom || '').trim();
            const isTight = /^0(px|pt|in|cm|em|rem)?(\s+0(px|pt|in|cm|em|rem)?)*$/i.test(mRaw) ||
                            /^0(px|pt|in|cm|em|rem)?$/i.test(mbRaw) ||
                            Boolean(el.closest('td, th'));
            if (isTight) {
                kept.push(`margin: ${mRaw || '0'}`);
            } else if (mRaw) {
                kept.push(`margin: ${mRaw}`);
            } else {
                kept.push('margin: 0 0 8px 0');
            }
        } else if (tag === 'DIV' && st.margin) {
            kept.push(`margin: ${st.margin}`);
        }
    }

    if (kept.length) el.setAttribute('style', kept.join('; '));
    else el.removeAttribute('style');
}

export function convertTabSeparatedTextToTableHtml(plainText) {
    if (!plainText || !plainText.includes('\t')) return '';
    const lines = String(plainText).replace(/\r\n?/g, '\n').split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length < 2) return '';
    const tabRows = lines.map(l => l.split('\t'));
    const multiColCount = tabRows.filter(r => r.length >= 2).length;
    if (multiColCount < 2 || multiColCount < Math.ceil(tabRows.length * 0.6)) return '';

    const maxCols = Math.max(...tabRows.map(r => r.length));
    const rowsHtml = tabRows.map((cols, rIdx) => {
        const cells = [];
        for (let c = 0; c < maxCols; c++) {
            const cellText = esc((cols[c] ?? '').trim());
            const isHeader = rIdx === 0;
            const tag = isHeader ? 'th' : 'td';
            const hdrExtra = isHeader ? 'background-color: #f8fafc; font-weight: 700; text-align: left; ' : '';
            cells.push(`<${tag} style="${hdrExtra}border: 1px solid #64748b; padding: 6px 10px;">${cellText || '&nbsp;'}</${tag}>`);
        }
        return `<tr>${cells.join('')}</tr>`;
    }).join('');

    return `<table border="1" cellpadding="6" cellspacing="0" data-pm-grid="1" style="border-collapse: collapse; border-spacing: 0; border: 1px solid #64748b; max-width: 100%; margin: 6px 0;"><tbody>${rowsHtml}</tbody></table>`;
}

export function convertPlainTextToEmailHtml(plainText) {
    if (!plainText) return '';
    const normalized = String(plainText).replace(/\r\n?/g, '\n');
    const encodeLine = (line) => {
        let safe = esc(line).replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;');
        safe = safe.replace(/^ +/, m => '&nbsp;'.repeat(m.length));
        safe = safe.replace(/ {2,}/g, m => ' ' + '&nbsp;'.repeat(m.length - 1));
        return safe;
    };
    const blocks = normalized.split(/\n{2,}/);
    if (blocks.length === 1) {
        return normalized.split('\n').map(encodeLine).join('<br>');
    }
    return blocks.map(blk => {
        const linesHtml = blk.split('\n').map(encodeLine).join('<br>');
        return `<p style="margin: 0 0 8px 0;">${linesHtml || '<br>'}</p>`;
    }).join('');
}

export function sanitizeSignatureClipboardHtml(rawClipboardHtml, fallbackPlainText = '') {
    try {
        const cleanedRaw = String(rawClipboardHtml || '')
            .replace(/<!--(?:StartFragment|EndFragment)-->/gi, '')
            .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
            .replace(/<!\[if[\s\S]*?<!\[endif\]>/gi, '');

        const parsed = new DOMParser().parseFromString(cleanedRaw, 'text/html');
        parsed.querySelectorAll('script,meta,link,base,title,object,embed,xml,noscript,button,input,select,textarea').forEach(el => el.remove());

        [...parsed.getElementsByTagName('*')].forEach(el => {
            restoreDarkModeOriginalAttrs(el);
            const tn = el.tagName.toLowerCase();
            if (tn === 'o:p' || tn.startsWith('w:') || tn.startsWith('m:') || tn.startsWith('v:')) {
                const parent = el.parentElement;
                if (tn === 'o:p' && parent && parent.tagName === 'P' && parent.childNodes.length === 1 && !parent.textContent.replace(/\u00a0/g, '').trim()) {
                    el.replaceWith(parsed.createElement('br'));
                } else {
                    el.remove();
                }
            }
        });

        const styleRules = [];
        parsed.querySelectorAll('style').forEach(st => {
            const cssText = (st.textContent || '')
                .replace(/<!--/g, '')
                .replace(/-->/g, '')
                .replace(/\/[*][\s\S]*?[*]\//g, '');
            const withoutAtBlocks = cssText
                .replace(/@(?:font-face|page|keyframes)[^{]*\{[^{}]*\}/gi, '')
                .replace(/@media[^{]+\{([\s\S]*?\})\s*\}/gi, '');
            const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
            let m;
            while ((m = ruleRe.exec(withoutAtBlocks)) !== null) {
                const decls = normalizeMsoAndColorTokens(m[2].trim());
                m[1].split(',').map(s => s.trim()).filter(Boolean).forEach(sel => {
                    if (!sel.includes(':hover') && !sel.includes(':focus') && !sel.includes('::') && !sel.startsWith('@')) {
                        styleRules.push({ sel, decls });
                    }
                });
            }
            st.remove();
        });

        styleRules.forEach(({ sel, decls }) => {
            try {
                parsed.querySelectorAll(sel).forEach(el => {
                    const existing = normalizeMsoAndColorTokens(el.getAttribute('style') || '');
                    el.setAttribute('style', `${decls}; ${existing}`.trim());
                });
            } catch (_) {}
        });

        const rootWasDark = detectDarkClipboardRoot(parsed.body);

        const legacySizePx = { '1': '11px', '2': '12px', '3': '14px', '4': '16px', '5': '20px', '6': '24px', '7': '30px' };
        [...parsed.querySelectorAll('font')].forEach(fn => {
            const sp = parsed.createElement('span');
            if (fn.getAttribute('style')) sp.setAttribute('style', fn.getAttribute('style'));
            if (fn.getAttribute('color') && !sp.style.color) sp.style.color = fn.getAttribute('color');
            if (fn.getAttribute('face') && !sp.style.fontFamily) sp.style.fontFamily = fn.getAttribute('face');
            const sz = fn.getAttribute('size');
            if (sz && legacySizePx[sz] && !sp.style.fontSize) sp.style.fontSize = legacySizePx[sz];
            while (fn.firstChild) sp.appendChild(fn.firstChild);
            fn.replaceWith(sp);
        });

        parsed.querySelectorAll('[hidden], .sr-only, .visually-hidden').forEach(el => el.remove());
        [...parsed.querySelectorAll('*')].forEach(el => {
            if (!el.isConnected) return;
            const disp = (el.style?.display || '').trim().toLowerCase();
            const vis = (el.style?.visibility || '').trim().toLowerCase();
            if (disp === 'none' || vis === 'hidden') {
                el.remove();
                return;
            }
            if ((el.tagName === 'B' || el.tagName === 'STRONG') &&
                ((el.getAttribute('id') || '').startsWith('docs-internal-guid') || ['normal', '400'].includes((el.style?.fontWeight || '').trim().toLowerCase()))) {
                const frag = parsed.createDocumentFragment();
                while (el.firstChild) frag.appendChild(el.firstChild);
                el.replaceWith(frag);
            }
        });

        parsed.querySelectorAll('*').forEach(el => {
            const hadOgColor = el.hasAttribute('data-ogsc') || el.hasAttribute('data-ogac');
            const hadOgBg = el.hasAttribute('data-ogsb') || el.hasAttribute('data-ogab');
            [...el.attributes].forEach(attr => {
                const an = attr.name.toLowerCase();
                if (an.startsWith('on') || an === 'class' || an === 'id' || an.startsWith('data-')) {
                    el.removeAttribute(attr.name);
                }
            });
            if (el.tagName === 'A') {
                const href = (el.getAttribute('href') || '').trim();
                if (href) {
                    el.setAttribute('href', href);
                    el.setAttribute('target', '_blank');
                    el.setAttribute('rel', 'noopener noreferrer');
                }
            } else if (el.tagName === 'IMG') {
                let src = (el.getAttribute('src') || '').trim();
                if (src.startsWith('//')) src = 'https:' + src;
                if (!src || /^cid:/i.test(src)) {
                    el.remove();
                    return;
                }
                el.setAttribute('src', src);
                el.setAttribute('referrerpolicy', 'no-referrer');
                if (!el.style.maxWidth) el.style.maxWidth = '100%';
                if (el.closest('a') && !el.style.border) el.style.border = '0';
            }

            const thinDiv = isThinDividerElement(el);

            if (rootWasDark) {
                if (!thinDiv && !hadOgBg) {
                    const bgRgba = parseCssColorToRgba(extractBackgroundColorToken(el));
                    if (bgRgba && bgRgba.a >= 0.15 && relativeLuminanceRgb(bgRgba.r, bgRgba.g, bgRgba.b) < 0.42) {
                        if (el.style) { el.style.backgroundColor = ''; el.style.background = ''; }
                        el.removeAttribute('bgcolor');
                    }
                } else if (thinDiv && !hadOgBg) {
                    const bgRgba = parseCssColorToRgba(extractBackgroundColorToken(el));
                    if (bgRgba && bgRgba.a >= 0.15) {
                        el.style.backgroundColor = recoverLightModeColorFromDarkCopy(bgRgba, false);
                        el.removeAttribute('bgcolor');
                    }
                }
                if (!hadOgColor && (el.style?.color || el.hasAttribute('color'))) {
                    const fg = parseCssColorToRgba(el.style?.color || el.getAttribute('color'));
                    if (fg) {
                        el.style.color = recoverLightModeColorFromDarkCopy(fg, el.tagName === 'A');
                        el.removeAttribute('color');
                    }
                }
            }

            if (el.style) {
                const bDecls = collectElementBorderDeclarations(el, rootWasDark && !hadOgColor);
                if (bDecls.length) {
                    ['borderImage', 'borderImageSource', 'borderImageSlice', 'borderImageWidth', 'borderImageOutset', 'borderImageRepeat'].forEach(p => {
                        el.style[p] = '';
                    });
                    bDecls.forEach(d => {
                        const idx = d.indexOf(':');
                        if (idx > 0) el.style.setProperty(d.slice(0, idx).trim(), d.slice(idx + 1).trim());
                    });
                }
                if (el.tagName === 'P' && el.closest('td, th') && !el.style.margin && !el.style.marginBottom) {
                    el.style.margin = '0';
                }
            }
            if (el.getAttribute('style') === '') el.removeAttribute('style');
        });

        const outHtml = parsed.body.innerHTML.trim();
        const hasVisual = Boolean(parsed.body.querySelector('img, table, hr') || (parsed.body.textContent || '').trim());
        if (!hasVisual && fallbackPlainText) {
            return convertPlainTextToEmailHtml(fallbackPlainText);
        }
        return outHtml;
    } catch (_) {
        return fallbackPlainText ? convertPlainTextToEmailHtml(fallbackPlainText) : rawClipboardHtml;
    }
}

export function inlineClipboardAndLegacyStyles(rawClipboardHtml, fallbackPlainText = '') {
    try {
        const cleanedRaw = String(rawClipboardHtml || '')
            .replace(/<!--(?:StartFragment|EndFragment)-->/gi, '')
            .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
            .replace(/<!\[if[\s\S]*?<!\[endif\]>/gi, '');

        const parsed = new DOMParser().parseFromString(cleanedRaw, 'text/html');

        parsed.querySelectorAll('script,meta,link,base,title,object,embed,xml,svg,canvas,noscript,button,input,select,textarea').forEach(el => el.remove());

        [...parsed.getElementsByTagName('*')].forEach(el => {
            restoreDarkModeOriginalAttrs(el);
            const tn = el.tagName.toLowerCase();
            if (tn === 'o:p' || tn.startsWith('w:') || tn.startsWith('m:') || tn.startsWith('v:')) {
                const parent = el.parentElement;
                if (tn === 'o:p' && parent && parent.tagName === 'P' && parent.childNodes.length === 1 && !parent.textContent.replace(/\u00a0/g, '').trim()) {
                    el.replaceWith(parsed.createElement('br'));
                } else {
                    el.remove();
                }
            }
        });

        const styleRules = [];
        parsed.querySelectorAll('style').forEach(st => {
            const cssText = (st.textContent || '')
                .replace(/<!--/g, '')
                .replace(/-->/g, '')
                .replace(/\/[*][\s\S]*?[*]\//g, '');
            const withoutAtBlocks = cssText
                .replace(/@(?:font-face|page|keyframes)[^{]*\{[^{}]*\}/gi, '')
                .replace(/@media[^{]+\{([\s\S]*?\})\s*\}/gi, '');
            const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
            let m;
            while ((m = ruleRe.exec(withoutAtBlocks)) !== null) {
                const selectors = m[1].split(',').map(s => s.trim()).filter(Boolean);
                const decls = normalizeMsoAndColorTokens(m[2].trim());
                selectors.forEach(sel => {
                    if (!sel.includes(':hover') && !sel.includes(':focus') && !sel.includes('::') && !sel.startsWith('@')) {
                        styleRules.push({ sel, decls });
                    }
                });
            }
            st.remove();
        });

        styleRules.forEach(({ sel, decls }) => {
            try {
                parsed.querySelectorAll(sel).forEach(el => {
                    const existing = normalizeMsoAndColorTokens(el.getAttribute('style') || '');
                    el.setAttribute('style', `${decls}; ${existing}`.trim());
                });
            } catch (_) {}
        });

        parsed.querySelectorAll('[style]').forEach(el => {
            el.setAttribute('style', normalizeMsoAndColorTokens(el.getAttribute('style') || ''));
        });

        const rootIsDark = detectDarkClipboardRoot(parsed.body);

        parsed.querySelectorAll('[hidden], .sr-only, .visually-hidden, mjx-assistive-mml, .katex-mathml, .copy-code-button, [data-testid*="copy"]').forEach(el => el.remove());
        [...parsed.querySelectorAll('*')].forEach(el => {
            if (!el.isConnected) return;
            if (el.getAttribute('aria-hidden') === 'true' && !el.querySelector('img')) {
                el.remove();
                return;
            }
            const disp = (el.style?.display || '').trim().toLowerCase();
            const vis = (el.style?.visibility || '').trim().toLowerCase();
            if (disp === 'none' || vis === 'hidden') {
                el.remove();
            }
        });

        [...parsed.querySelectorAll('b, strong')].forEach(bEl => {
            const fw = (bEl.style?.fontWeight || '').trim().toLowerCase();
            const idStr = bEl.getAttribute('id') || '';
            if (fw === 'normal' || fw === '400' || fw === '300' || idStr.startsWith('docs-internal-guid')) {
                const frag = parsed.createDocumentFragment();
                while (bEl.firstChild) frag.appendChild(bEl.firstChild);
                bEl.replaceWith(frag);
            }
        });

        // Unwrap Google Sheets <google-sheets-html-origin> wrapper and tag its tables as grid tables
        [...parsed.querySelectorAll('google-sheets-html-origin')].forEach(gs => {
            gs.querySelectorAll('table').forEach(t => t.setAttribute('data-pm-grid', '1'));
            const frag = parsed.createDocumentFragment();
            while (gs.firstChild) frag.appendChild(gs.firstChild);
            gs.replaceWith(frag);
        });

        const msoParas = [...parsed.querySelectorAll('p')].filter(p =>
            /MsoListParagraph/i.test(p.className || '') || /mso-list:/i.test(p.getAttribute('style') || '')
        );
        msoParas.forEach(p => {
            let isOrdered = false;
            p.querySelectorAll('span').forEach(sp => {
                if (/mso-list:\s*ignore/i.test(sp.getAttribute('style') || '')) {
                    const markerTxt = (sp.textContent || '').trim();
                    if (/^\d+[.)]|^[a-zA-Z][.)]/.test(markerTxt)) isOrdered = true;
                    sp.remove();
                }
            });
            const rawTextStart = (p.textContent || '').trim();
            if (!isOrdered && /^\d+[.)]\s+/.test(rawTextStart)) isOrdered = true;
            const listTag = isOrdered ? 'ol' : 'ul';
            const li = parsed.createElement('li');
            while (p.firstChild) li.appendChild(p.firstChild);
            const prev = p.previousElementSibling;
            if (prev && prev.tagName.toLowerCase() === listTag && prev.hasAttribute('data-pm-msolist')) {
                prev.appendChild(li);
                p.remove();
            } else {
                const listEl = parsed.createElement(listTag);
                listEl.setAttribute('data-pm-msolist', '1');
                listEl.appendChild(li);
                p.replaceWith(listEl);
            }
        });

        const legacySizePx = { '1': '11px', '2': '12px', '3': '14px', '4': '16px', '5': '20px', '6': '24px', '7': '30px' };
        [...parsed.querySelectorAll('font')].forEach(fn => {
            const sp = parsed.createElement('span');
            const col = fn.getAttribute('color');
            const face = fn.getAttribute('face');
            const sz = fn.getAttribute('size');
            if (fn.getAttribute('style')) sp.setAttribute('style', fn.getAttribute('style'));
            if (col && !sp.style.color) sp.style.color = col;
            if (face && !sp.style.fontFamily) sp.style.fontFamily = face;
            if (sz && legacySizePx[sz] && !sp.style.fontSize) sp.style.fontSize = legacySizePx[sz];
            while (fn.firstChild) sp.appendChild(fn.firstChild);
            fn.replaceWith(sp);
        });

        [...parsed.querySelectorAll('section, article, main, header, footer, figure, figcaption')].forEach(sec => {
            const d = parsed.createElement('div');
            if (sec.getAttribute('style')) d.setAttribute('style', sec.getAttribute('style'));
            while (sec.firstChild) d.appendChild(sec.firstChild);
            sec.replaceWith(d);
        });

        parsed.querySelectorAll('[align]').forEach(el => {
            const al = el.getAttribute('align');
            if (al && el.tagName !== 'TABLE' && !el.style.textAlign) el.style.textAlign = al;
        });

        // v45: Enforce crisp borders & padding on ALL data tables from ANY source
        parsed.querySelectorAll('table').forEach(tbl => {
            enforceDataTableBordersAndPadding(tbl, '1px solid #64748b');
        });

        function walkCleanNode(node, inheritedDarkBg, inheritedEffBg) {
            [...node.children].forEach(el => {
                const hadOgColor = el.hasAttribute('data-ogsc') || el.hasAttribute('data-ogac');
                const rawBg = extractBackgroundColorToken(el);
                const bgRes = resolveCleanEmailBackground(el, rawBg, true, rootIsDark);
                const hadDarkBg = Boolean((inheritedDarkBg || rootIsDark || bgRes.hadDarkBg) && !bgRes.effectiveBg);
                const effBg = bgRes.effectiveBg || inheritedEffBg || { r: 255, g: 255, b: 255 };

                const rawFg = el.style?.color || el.getAttribute('color') || '';
                const cleanFgHex = resolveCleanEmailTextColor(el.tagName, rawFg, effBg, hadDarkBg && !hadOgColor, hadOgColor);

                const allowedAttrs = new Set(['style']);
                if (el.tagName === 'A') {
                    const href = el.getAttribute('href') || '';
                    if (/^(https?:|mailto:|tel:|#)/i.test(href.trim())) {
                        el.setAttribute('href', href.trim());
                        el.setAttribute('target', '_blank');
                        el.setAttribute('rel', 'noopener noreferrer');
                        allowedAttrs.add('href');
                        allowedAttrs.add('target');
                        allowedAttrs.add('rel');
                    }
                } else if (el.tagName === 'IMG') {
                    let src = (el.getAttribute('src') || '').trim();
                    if (src.startsWith('//')) src = 'https:' + src;
                    if (src && !/^cid:/i.test(src)) {
                        el.setAttribute('src', src);
                        allowedAttrs.add('src');
                        if (el.hasAttribute('alt')) allowedAttrs.add('alt');
                        if (el.hasAttribute('width')) allowedAttrs.add('width');
                        if (el.hasAttribute('height')) allowedAttrs.add('height');
                    } else {
                        el.remove();
                        return;
                    }
                } else if (el.tagName === 'TD' || el.tagName === 'TH') {
                    ['colspan', 'rowspan', 'width', 'height', 'valign', 'data-pm-divider'].forEach(a => {
                        if (el.hasAttribute(a)) allowedAttrs.add(a);
                    });
                } else if (el.tagName === 'TABLE') {
                    ['border', 'cellpadding', 'cellspacing', 'data-pm-grid', 'data-pm-layout'].forEach(a => {
                        if (el.hasAttribute(a)) allowedAttrs.add(a);
                    });
                    if ((el.getAttribute('role') || '').toLowerCase() === 'presentation') allowedAttrs.add('role');
                }

                [...el.attributes].forEach(attr => {
                    if (!allowedAttrs.has(attr.name.toLowerCase())) {
                        el.removeAttribute(attr.name);
                    }
                });

                cleanPastedInlineStyle(el, {
                    keepBgHex: bgRes.keepHex,
                    keepFgHex: cleanFgHex,
                    hadDarkBg: hadDarkBg && !hadOgColor
                });

                walkCleanNode(el, hadDarkBg, effBg);

                if (el.tagName === 'SPAN' && el.attributes.length === 0) {
                    const frag = parsed.createDocumentFragment();
                    while (el.firstChild) frag.appendChild(el.firstChild);
                    el.replaceWith(frag);
                }
            });
        }

        walkCleanNode(parsed.body, rootIsDark, { r: 255, g: 255, b: 255 });

        // Re-stamp data table borders after walkCleanNode so every <table>, <th>, <td> is 100% guaranteed to hold inline borders
        parsed.querySelectorAll('table').forEach(tbl => {
            enforceDataTableBordersAndPadding(tbl, '1px solid #64748b');
        });

        const outHtml = parsed.body.innerHTML.trim();
        const hasVisualContent = Boolean(parsed.body.querySelector('img, table, hr') || (parsed.body.textContent || '').trim());
        if (!hasVisualContent && fallbackPlainText) {
            return convertTabSeparatedTextToTableHtml(fallbackPlainText) || convertPlainTextToEmailHtml(fallbackPlainText);
        }
        return outHtml;
    } catch (_) {
        return fallbackPlainText
            ? (convertTabSeparatedTextToTableHtml(fallbackPlainText) || convertPlainTextToEmailHtml(fallbackPlainText))
            : rawClipboardHtml;
    }
}

export function sanitizeLiveEditorDom(editorEl) {
    if (!editorEl) return;
    const resolveInheritedBg = (node) => {
        let cur = node;
        while (cur && cur !== editorEl) {
            const bgToken = cur.style?.backgroundColor || cur.getAttribute?.('bgcolor') || '';
            if (bgToken) {
                const parsed = parseCssColorToRgba(bgToken);
                if (parsed && parsed.a >= 0.1) return parsed;
            }
            cur = cur.parentElement;
        }
        return { r: 255, g: 255, b: 255 };
    };

    editorEl.querySelectorAll('*').forEach(el => {
        if (el.closest('[data-pm-sig], .pm-fwd-ctrl')) return;
        const st = el.style;
        if (!st) return;
        if (st.opacity && parseFloat(st.opacity) < 1) st.opacity = '';
        if (st.webkitTextFillColor === 'transparent') st.webkitTextFillColor = '';

        const rawBg = st.backgroundColor || '';
        if (rawBg && !isThinDividerElement(el)) {
            const bgRes = resolveCleanEmailBackground(el, rawBg, true, false);
            if (!bgRes.keepHex) st.backgroundColor = '';
        }
        const rawFg = st.color || '';
        if (rawFg && !el.hasAttribute('data-pm-color')) {
            const effBg = resolveInheritedBg(el);
            const cleanFg = resolveCleanEmailTextColor(el.tagName, rawFg, effBg, false, false);
            if (cleanFg) st.color = cleanFg;
            else st.color = '';
        }
        if (el.getAttribute('style') === '') el.removeAttribute('style');
    });

    editorEl.querySelectorAll('table').forEach(tbl => {
        if (!tbl.closest('[data-pm-sig]')) {
            enforceDataTableBordersAndPadding(tbl, '1px solid #64748b');
        }
    });
}

export function prepareEmailHtmlForSend(rawEditorHtml, quotedReplyHtml = '') {
    try {
        const doc = new DOMParser().parseFromString(rawEditorHtml || '<p></p>', 'text/html');
        doc.querySelectorAll('.pm-selected-img').forEach(el => el.classList.remove('pm-selected-img'));
        doc.querySelectorAll('.pm-fwd-ctrl, [data-pm-remove-fwd], [data-pm-remove-nested-quote]').forEach(el => el.remove());
        doc.querySelectorAll('.pm-fwd-history').forEach(hist => {
            if (!hist.querySelector('.pm-fwd-item') && !(hist.textContent || '').trim()) hist.remove();
        });
        doc.querySelectorAll('[contenteditable], [data-pm-fwd-id], [data-pm-fwd-order], [data-pm-fwd-sender], [data-pm-fwd-heading], .pm-fwd-item, .pm-fwd-nested-quote').forEach(el => {
            el.removeAttribute('contenteditable');
            el.removeAttribute('data-pm-fwd-id');
            el.removeAttribute('data-pm-fwd-order');
            el.removeAttribute('data-pm-fwd-sender');
            el.removeAttribute('data-pm-fwd-heading');
            el.classList.remove('pm-fwd-item', 'pm-fwd-nested-quote');
        });

        function walkOutgoing(node, inheritedEffBg) {
            [...node.children].forEach(el => {
                const inSig = Boolean(el.closest('[data-pm-sig]'));
                if (inSig) {
                    if (el.style) el.style.removeProperty('--pm-fg');
                    if (el.tagName === 'A' && el.getAttribute('href')) {
                        el.setAttribute('target', '_blank');
                        el.setAttribute('rel', 'noopener noreferrer');
                    }
                    if (el.tagName === 'IMG' && el.closest('a') && !el.style.border) {
                        el.style.border = '0';
                    }
                    el.removeAttribute('data-pm-color');
                    el.removeAttribute('data-pm-fontsize');
                    walkOutgoing(el, inheritedEffBg);
                    return;
                }
                const inFwdMeta = Boolean(el.querySelector?.('[data-pm-fwd-heading]') || el.previousElementSibling?.hasAttribute?.('data-pm-fwd-heading'));
                const isExplicitUserColor = el.hasAttribute('data-pm-color');

                el.removeAttribute('background');
                const st = el.style;
                let nextEffBg = inheritedEffBg || { r: 255, g: 255, b: 255 };

                if (st) {
                    st.removeProperty('--pm-fg');
                    if (st.opacity && parseFloat(st.opacity) < 1) st.opacity = '';
                    if (st.webkitTextFillColor === 'transparent') st.webkitTextFillColor = '';
                    st.textShadow = '';

                    const rawBg = extractBackgroundColorToken(el);
                    if (!isThinDividerElement(el)) el.removeAttribute('bgcolor');
                    if (rawBg) {
                        const bgRes = resolveCleanEmailBackground(el, rawBg, true, false);
                        if (bgRes.keepHex) {
                            st.backgroundColor = bgRes.keepHex;
                            nextEffBg = bgRes.effectiveBg || nextEffBg;
                        } else if (el.tagName !== 'PRE') {
                            st.backgroundColor = '';
                            st.background = '';
                        }
                    }

                    const rawFg = st.color || el.getAttribute('color') || '';
                    if (el.tagName === 'FONT') el.removeAttribute('color');
                    if (rawFg && !inFwdMeta) {
                        const cleanFg = resolveCleanEmailTextColor(
                            el.tagName,
                            rawFg,
                            nextEffBg,
                            false,
                            isExplicitUserColor || inSig
                        );
                        if (cleanFg) st.color = cleanFg;
                        else st.color = '';
                    }
                }

                el.removeAttribute('data-pm-color');
                el.removeAttribute('data-pm-fontsize');
                if (el.getAttribute('style') === '') el.removeAttribute('style');

                walkOutgoing(el, nextEffBg);
            });
        }
        walkOutgoing(doc.body, { r: 255, g: 255, b: 255 });

        // v45: Guarantee inline table + cell borders on all outgoing data tables so EVERY receiver sees crisp borders
        doc.querySelectorAll('table').forEach(tbl => {
            if (tbl.closest('[data-pm-sig]')) return;
            enforceDataTableBordersAndPadding(tbl, '1px solid #64748b');
            tbl.removeAttribute('data-pm-grid');
            tbl.removeAttribute('data-pm-layout');
        });

        doc.querySelectorAll('ul').forEach(ul => {
            if (ul.closest('[data-pm-sig]')) return;
            if (!ul.style.listStyleType) ul.style.listStyleType = 'disc';
            if (!ul.style.paddingLeft) ul.style.paddingLeft = '24px';
            if (!ul.style.margin) ul.style.margin = '6px 0';
        });
        doc.querySelectorAll('ol').forEach(ol => {
            if (ol.closest('[data-pm-sig]')) return;
            if (!ol.style.listStyleType) ol.style.listStyleType = 'decimal';
            if (!ol.style.paddingLeft) ol.style.paddingLeft = '24px';
            if (!ol.style.margin) ol.style.margin = '6px 0';
        });
        doc.querySelectorAll('li').forEach(li => {
            if (li.closest('[data-pm-sig]')) return;
            if (!li.style.margin) li.style.margin = '2px 0';
        });
        doc.querySelectorAll('pre').forEach(pre => {
            if (pre.closest('[data-pm-sig]')) return;
            if (!pre.style.backgroundColor) pre.style.backgroundColor = '#f8fafc';
            if (!pre.style.border) pre.style.border = '1px solid #e2e8f0';
            if (!pre.style.borderRadius) pre.style.borderRadius = '6px';
            if (!pre.style.padding) pre.style.padding = '10px 12px';
            pre.style.whiteSpace = 'pre-wrap';
            pre.style.wordBreak = 'break-word';
            pre.style.color = '#0f172a';
        });
        doc.querySelectorAll('blockquote').forEach(bq => {
            if (bq.closest('[data-pm-sig]')) return;
            if (!bq.style.borderLeft) bq.style.borderLeft = '3px solid #cbd5e1';
            if (!bq.style.paddingLeft) bq.style.paddingLeft = '12px';
            if (!bq.style.margin) bq.style.margin = '8px 0';
        });
        doc.querySelectorAll('hr').forEach(hr => {
            if (hr.closest('[data-pm-sig]')) return;
            if (!hr.style.border && !hr.style.borderTop && !hr.style.borderBottom) {
                hr.style.border = 'none';
                hr.style.borderTop = '1px solid #cbd5e1';
                if (!hr.style.margin) hr.style.margin = '10px 0';
            }
        });
        doc.querySelectorAll('span').forEach(sp => {
            if (sp.closest('[data-pm-sig]')) return;
            if (!sp.attributes.length && !sp.querySelector('img, br') && !(sp.textContent || '').replace(/\u200B/g, '').trim()) {
                sp.remove();
            }
        });

        // Clean standard Gmail signature wrapper — NO hidden display:none/font-size:0/zero-width spans (prevents Gmail phishing false-positives!)
        doc.querySelectorAll('[data-pm-sig]').forEach((sigEl) => {
            sigEl.classList.remove('pm-signature');
            if (!sigEl.classList.contains('gmail_signature')) sigEl.classList.add('gmail_signature');
            sigEl.setAttribute('dir', 'ltr');
            sigEl.setAttribute('data-smartmail', 'gmail_signature');
            sigEl.removeAttribute('data-pm-sig');
            sigEl.removeAttribute('data-sig-id');
            sigEl.removeAttribute('data-sig-name');
            sigEl.querySelectorAll('[data-pm-sig-guard]').forEach(g => g.remove());
        });

        // Remove any hidden zero-font spans & normalize image alt attributes / deceptive link labels
        doc.querySelectorAll('span[style*="font-size:0"], span[style*="font-size: 0"], span[style*="display:none"], span[style*="display: none"]').forEach(sp => {
            if (!(sp.textContent || '').replace(/[\u200B-\u200D\u2060\uFEFF\s]/g, '')) {
                sp.remove();
            }
        });
        doc.querySelectorAll('img[alt]').forEach(img => {
            const altVal = (img.getAttribute('alt') || '').trim();
            if (/^https?:\/\//i.test(altVal)) {
                img.setAttribute('alt', 'Logo');
            }
        });
        doc.querySelectorAll('a[href]').forEach(a => {
            const href = (a.getAttribute('href') || '').trim();
            if (!href || href === '#' || /^javascript:/i.test(href)) {
                const span = doc.createElement('span');
                if (a.getAttribute('style')) span.setAttribute('style', a.getAttribute('style'));
                while (a.firstChild) span.appendChild(a.firstChild);
                a.replaceWith(span);
                return;
            }
            const visibleTxt = (a.textContent || '').trim();
            if (/^https?:\/\/[^\s]+$/i.test(visibleTxt) && /^https?:\/\//i.test(href)) {
                try {
                    const visHost = new URL(visibleTxt).hostname.replace(/^www\./i, '').toLowerCase();
                    const hrefHost = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
                    if (visHost && hrefHost && visHost !== hrefHost) {
                        a.textContent = href;
                    }
                } catch (_) {}
            }
        });

        const hasExistingGmailQuote = Boolean(doc.querySelector('.gmail_quote'));
        const cleanInner = doc.body.innerHTML.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
        const trailingQuote = (quotedReplyHtml && !hasExistingGmailQuote) ? `<br>${quotedReplyHtml}` : '';
        return `<div dir="ltr" style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.55; color: #202124;">${cleanInner}</div>${trailingQuote}`;
    } catch (_) {
        const fallback = (rawEditorHtml || '<p></p>').replace(/\bpm-selected-img\b/g, '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
        const trailingQuote = quotedReplyHtml ? `<br>${quotedReplyHtml}` : '';
        return `<div dir="ltr" style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.55; color: #202124;">${fallback}</div>${trailingQuote}`;
    }
}

export function encodeStandardBase64Wrapped(utf8Str) {
    const bytes = new TextEncoder().encode(utf8Str || '');
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
    }
    const b64 = btoa(bin);
    return b64.match(/.{1,76}/g)?.join('\r\n') || '';
}

function htmlToCleanPlainTextForMime(htmlStr) {
    try {
        const prepped = String(htmlStr || '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)>/gi, '\n')
            .replace(/<\/(td|th)>/gi, '\t');
        const doc = new DOMParser().parseFromString(prepped, 'text/html');
        return (doc.body?.textContent || '')
            .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim() || ' ';
    } catch (_) {
        return ' ';
    }
}

export function buildMimeRaw({ fromName, fromEmail, to, cc, bcc, subject, htmlBody, quotedReplyHtml, inReplyTo, references, attachments }) {
    const cleanFromName = (fromName || '').replace(/["\r\n]/g, '').trim();
    const encodedFromName = cleanFromName
        ? (/^[\x20-\x7E]*$/.test(cleanFromName) ? `"${cleanFromName}"` : encodeMimeSubject(cleanFromName))
        : '';
    const hdrs = [
        `From: ${encodedFromName ? `${encodedFromName} <${fromEmail}>` : fromEmail}`,
        `To: ${to || ''}`
    ];
    if (cc) hdrs.push(`Cc: ${cc}`);
    if (bcc) hdrs.push(`Bcc: ${bcc}`);
    hdrs.push(`Subject: ${encodeMimeSubject(subject || '(No Subject)')}`);
    if (inReplyTo) hdrs.push(`In-Reply-To: ${inReplyTo}`);
    if (references) hdrs.push(`References: ${references}`);
    hdrs.push('MIME-Version: 1.0');

    let cleanHtml = prepareEmailHtmlForSend(htmlBody, quotedReplyHtml || '');
    const inlineCidParts = [];
    const seenDataUriToCid = new Map();
    const senderDomain = ((fromEmail || '').split('@')[1] || 'mail.gmail.com').replace(/[^a-zA-Z0-9.-]/g, '') || 'mail.gmail.com';
    try {
        const doc = new DOMParser().parseFromString(cleanHtml, 'text/html');
        doc.querySelectorAll('img[src^="data:image/"]').forEach((img, idx) => {
            const src = img.getAttribute('src') || '';
            const m = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
            if (!m) return;
            const mimeType = m[1].toLowerCase();
            const cleanB64 = m[2].replace(/\s+/g, '');
            if (!cleanB64) return;
            const dedupKey = `${mimeType}::${cleanB64}`;
            let cid = seenDataUriToCid.get(dedupKey);
            if (!cid) {
                cid = `sig_${Date.now().toString(36)}_${idx}@${senderDomain}`;
                seenDataUriToCid.set(dedupKey, cid);
                inlineCidParts.push({
                    cid,
                    mimeType,
                    base64Data: cleanB64
                });
            }
            img.setAttribute('src', `cid:${cid}`);
            if (img.closest('a')) {
                const parentA = img.closest('a');
                parentA.setAttribute('target', '_blank');
                parentA.setAttribute('rel', 'noopener noreferrer');
                if (!parentA.style.display) parentA.style.display = 'inline-block';
                img.style.border = '0';
            }
        });
        if (inlineCidParts.length) {
            cleanHtml = doc.body.innerHTML;
        }
    } catch (_) {}

    // RFC 2387 & Gmail/Outlook Best Practice:
    // Nest multipart/related (HTML + nameless Content-ID inline resources) INSIDE multipart/alternative.
    // Omitting `filename=` and `X-Attachment-Id` on inline CID resources guarantees NO email client (Gmail, Outlook, Apple Mail, PureMail) ever lists signature logos as downloadable attachments or false paperclips!
    const plainText = htmlToCleanPlainTextForMime(cleanHtml);
    const altBnd = `000000000000${Date.now().toString(16)}alt`;

    let htmlAlternativeSection = '';
    if (!inlineCidParts.length) {
        htmlAlternativeSection =
            `Content-Type: text/html; charset="UTF-8"\r\n` +
            `Content-Transfer-Encoding: base64\r\n\r\n` +
            `${encodeStandardBase64Wrapped(cleanHtml)}\r\n`;
    } else {
        const relBnd = `000000000000${Date.now().toString(16)}rel`;
        let relBody =
            `--${relBnd}\r\n` +
            `Content-Type: text/html; charset="UTF-8"\r\n` +
            `Content-Transfer-Encoding: base64\r\n\r\n` +
            `${encodeStandardBase64Wrapped(cleanHtml)}\r\n`;
        inlineCidParts.forEach(p => {
            const wrapped = p.base64Data.match(/.{1,76}/g)?.join('\r\n') || '';
            relBody +=
                `--${relBnd}\r\n` +
                `Content-Type: ${p.mimeType}\r\n` +
                `Content-Disposition: inline\r\n` +
                `Content-ID: <${p.cid}>\r\n` +
                `Content-Transfer-Encoding: base64\r\n\r\n` +
                `${wrapped}\r\n`;
        });
        relBody += `--${relBnd}--`;
        htmlAlternativeSection =
            `Content-Type: multipart/related; boundary="${relBnd}"; type="text/html"\r\n\r\n` +
            `${relBody}\r\n`;
    }

    const altBody =
        `--${altBnd}\r\n` +
        `Content-Type: text/plain; charset="UTF-8"\r\n` +
        `Content-Transfer-Encoding: base64\r\n\r\n` +
        `${encodeStandardBase64Wrapped(plainText)}\r\n` +
        `--${altBnd}\r\n` +
        `${htmlAlternativeSection}` +
        `--${altBnd}--`;

    const buildContentBlock = () => ({
        contentType: `multipart/alternative; boundary="${altBnd}"`,
        body: altBody
    });

    const contentBlock = buildContentBlock();
    if (attachments?.length) {
        const mixBnd = `000000000000${Date.now().toString(16)}mix`;
        hdrs.push(`Content-Type: multipart/mixed; boundary="${mixBnd}"`);
        let raw = hdrs.join('\r\n') + `\r\n\r\n--${mixBnd}\r\nContent-Type: ${contentBlock.contentType}\r\n\r\n${contentBlock.body}\r\n`;
        attachments.forEach(a => {
            const cleanB64 = (a.base64Data || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
            const wrapped = cleanB64.match(/.{1,76}/g)?.join('\r\n') || '';
            const rawMime = String(a.mimeType || 'application/octet-stream').trim();
            // RFC 2046 §5.2.1 forbids base64 transfer-encoding on message/rfc822; send .eml bytes as application/octet-stream so Gmail preserves 100% of bytes & filename.eml!
            const safeSendMime = (/^message\/rfc822$/i.test(rawMime) || /\.eml$/i.test(String(a.name || '')))
                ? 'application/octet-stream'
                : rawMime;
            raw +=
                `--${mixBnd}\r\n` +
                `Content-Type: ${safeSendMime}; name="${a.name}"\r\n` +
                `Content-Disposition: attachment; filename="${a.name}"\r\n` +
                `Content-Transfer-Encoding: base64\r\n\r\n` +
                `${wrapped}\r\n`;
        });
        return b64EncodeUtf8(raw + `--${mixBnd}--`);
    }
    hdrs.push(`Content-Type: ${contentBlock.contentType}`);
    return b64EncodeUtf8(hdrs.join('\r\n') + '\r\n\r\n' + contentBlock.body);
}

