// PureMail v49 — Precision Full-Mail Search AST, Scoring & Highlight Helpers
import { DEFAULT_FIREBASE_CONFIG, KEYS, GMAIL_BASE, SCOPES, SYSTEM_FOLDERS, CATEGORIES, FOLDER_COLORS, PALETTE, FastDB, esc, decodeHtmlEntities, MONTHS_SHORT, formatInboxDateTime, sleep, batchRun, b64DecodeUtf8, b64EncodeUtf8, encodeMimeSubject, normalizeHref, extractEmailsFromHeader, extractCleanEmailList, formatEmailsOnly, loadedAvatarUrls, failedAvatarUrls, renderAvatar, md5Hex, normalizePhotoUrl, unlockAudioContext, playChime, inferImageMime, compressImg } from './config-utils.js?v=58';

export function extractPlainVisibleTextFromHtml(rawHtml) {
    if (!rawHtml) return '';
    try {
        const cleaned = String(rawHtml)
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<head[\s\S]*?<\/head>/gi, ' ')
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/<\/?(p|div|tr|td|th|li|ul|ol|br|h[1-6]|blockquote|section|article|header|footer|table)\b[^>]*>/gi, '\n')
            .replace(/<[^>]+>/g, ' ');
        const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${cleaned}</body>`, 'text/html');
        return (doc.body?.textContent || '')
            .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    } catch (_) {
        return String(rawHtml).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
}

export function extractSearchablePayloadText(payload, attNamesOut = [], docFlagObj = { hasBinaryDoc: false }) {
    if (!payload) return '';
    const plainSegs = [];
    const htmlSegs = [];
    const docExts = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'tsv', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'zip']);

    function walk(p, inRelated = false) {
        if (!p) return;
        const mime = (p.mimeType || '').toLowerCase();
        const nextInRelated = inRelated || mime === 'multipart/related';
        const getH = (n) => (p.headers || []).find(h => h.name.toLowerCase() === n)?.value || '';
        const disp = getH('content-disposition').toLowerCase();
        const hasCid = Boolean(getH('content-id') || getH('x-attachment-id'));
        const fname = String(p.filename || '').trim();
        const isInlineSigImg = mime.startsWith('image/') && (
            disp.startsWith('inline') ||
            /^noname(\..*)?$/i.test(fname) ||
            (hasCid && !disp.startsWith('attachment')) ||
            (inRelated && !disp.startsWith('attachment'))
        );
        if (fname && !isInlineSigImg) {
            attNamesOut.push(fname);
            const ext = (fname.split('.').pop() || '').toLowerCase();
            if (docExts.has(ext) || mime.includes('pdf') || mime.includes('word') || mime.includes('spreadsheet') || mime.includes('presentation')) {
                docFlagObj.hasBinaryDoc = true;
            }
        }
        if (mime === 'message/rfc822' && p !== payload) {
            if (!fname) attNamesOut.push('Attached_Email.eml');
            return;
        }
        if (!fname && !disp.startsWith('attachment')) {
            if (mime === 'text/plain' && p.body?.data) {
                const txt = b64DecodeUtf8(p.body.data);
                if (txt) plainSegs.push(txt);
            } else if (mime === 'text/html' && p.body?.data) {
                const h = b64DecodeUtf8(p.body.data);
                if (h) htmlSegs.push(extractPlainVisibleTextFromHtml(h));
            }
        }
        if (p.parts?.length) p.parts.forEach(ch => walk(ch, nextInRelated));
    }
    walk(payload);

    return [...plainSegs, ...htmlSegs].join(' \n ').replace(/\s+/g, ' ').trim();
}

export function escapeRegexLit(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildTermRegex(term, exactMatch = true, globalFlag = false) {
    const clean = String(term || '').trim();
    if (!clean) return null;
    const escaped = escapeRegexLit(clean).replace(/\s+/g, '\\s+');
    const flags = globalFlag ? 'giu' : 'iu';
    if (!exactMatch) {
        return new RegExp(escaped, flags);
    }
    try {
        const startsWord = /^[\p{L}\p{M}\p{N}]/u.test(clean);
        const endsWord = /[\p{L}\p{M}\p{N}]$/u.test(clean);
        const leftB = startsWord ? '(?<![\\p{L}\\p{M}\\p{N}])' : '';
        const rightB = endsWord ? '(?![\\p{L}\\p{M}\\p{N}])' : '';
        return new RegExp(`${leftB}${escaped}${rightB}`, flags);
    } catch (_) {
        return new RegExp(`\\b${escaped}\\b`, globalFlag ? 'gi' : 'i');
    }
}

export function countTermMatches(text, term, exactMatch = true) {
    if (!text || !term) return 0;
    const rx = buildTermRegex(term, exactMatch, true);
    if (!rx) return 0;
    const m = String(text).match(rx);
    return m ? m.length : 0;
}

export function hasTermMatch(text, term, exactMatch = true) {
    if (!text || !term) return false;
    const rx = buildTermRegex(term, exactMatch, false);
    return rx ? rx.test(String(text)) : false;
}

function balanceTrailingParens(val, trailingParens) {
    const opens = (String(val).match(/\(/g) || []).length;
    const closesBefore = (String(val).slice(0, -trailingParens.length).match(/\)/g) || []).length;
    const keep = Math.max(0, Math.min(trailingParens.length, opens - closesBefore));
    return ')'.repeat(keep);
}

export function parseSearchQueryAST(rawQuery) {
    const q = String(rawQuery || '').trim();
    const ast = {
        raw: q,
        tokens: [],
        plainWords: [],
        quotedPhrases: [],
        positiveTerms: [],
        fromTerms: [],
        toTerms: [],
        subjectTerms: [],
        filenameTerms: [],
        excludedTerms: [],
        operators: [],
        hasOr: false,
        hasOperatorOr: false,
        hasOperators: false,
        hasExplicitLocation: false,
        explicitSpamOrTrash: false
    };
    if (!q) return ast;

    const tokenRe = /(-?[a-zA-Z_]+:(?:\([^)]*\)|"[^"]*"|\S+)|-"[^"]+"|"[^"]+"|-\S+|\S+)/g;
    let m;
    let prevWasOp = false;
    let pendingOrFromOp = false;

    while ((m = tokenRe.exec(q)) !== null) {
        const tok = m[1].trim();
        if (!tok) continue;
        if (tok === 'OR' || tok === '|') {
            ast.hasOr = true;
            if (prevWasOp) pendingOrFromOp = true;
            ast.tokens.push({ kind: 'or', raw: 'OR' });
            continue;
        }
        if (tok === 'AND') continue;

        if (tok.startsWith('-') && !/^-?[a-zA-Z_]+:/i.test(tok)) {
            const neg = tok.slice(1).replace(/^"+|"+$/g, '').trim();
            if (neg) {
                ast.excludedTerms.push(neg);
                ast.tokens.push({ kind: 'neg', val: neg, raw: tok });
            }
            prevWasOp = false;
            pendingOrFromOp = false;
            continue;
        }

        const opMatch = tok.match(/^(-?)([a-zA-Z_]+):(.*)$/);
        if (opMatch) {
            ast.hasOperators = true;
            if (pendingOrFromOp) ast.hasOperatorOr = true;
            const isNeg = opMatch[1] === '-';
            const opName = opMatch[2].toLowerCase();
            const rawVal = opMatch[3].replace(/\)+$/, (p) => balanceTrailingParens(opMatch[3], p)).trim();
            const cleanVal = rawVal.replace(/^\(|\)$/g, '').replace(/^"+|"+$/g, '').trim();

            const opObj = { isNeg, opName, rawVal, cleanVal, rawToken: tok, orWithPrev: pendingOrFromOp };
            ast.operators.push(opObj);
            ast.tokens.push({ kind: 'op', op: opObj, raw: tok });

            if (['in', 'label', 'category'].includes(opName) && !isNeg) {
                ast.hasExplicitLocation = true;
                if (/^(spam|trash|anywhere)$/i.test(cleanVal)) ast.explicitSpamOrTrash = true;
            }
            if (!isNeg && cleanVal) {
                const subWords = cleanVal.split(/\s+OR\s+|\s+/i).map(x => x.replace(/^"+|"+$/g, '').trim()).filter(Boolean);
                if (opName === 'from') {
                    ast.fromTerms.push(cleanVal);
                    ast.positiveTerms.push(...subWords);
                } else if (['to', 'cc', 'bcc'].includes(opName)) {
                    ast.toTerms.push(cleanVal);
                    ast.positiveTerms.push(...subWords);
                } else if (opName === 'subject') {
                    ast.subjectTerms.push(...subWords);
                    ast.positiveTerms.push(...subWords);
                } else if (opName === 'filename') {
                    ast.filenameTerms.push(cleanVal);
                    ast.positiveTerms.push(cleanVal);
                }
            } else if (isNeg && cleanVal && ['from', 'to', 'cc', 'bcc', 'subject', 'filename'].includes(opName)) {
                ast.excludedTerms.push(cleanVal);
            }
            prevWasOp = true;
            pendingOrFromOp = false;
            continue;
        }

        prevWasOp = false;
        pendingOrFromOp = false;

        if (tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2) {
            const phrase = tok.slice(1, -1).trim();
            if (phrase) {
                ast.quotedPhrases.push(phrase);
                ast.positiveTerms.push(phrase);
                ast.tokens.push({ kind: 'phrase', val: phrase, raw: tok });
            }
            continue;
        }

        const cleanWord = tok.replace(/^[()]+|[()]+$/g, '').trim();
        if (cleanWord) {
            ast.plainWords.push(cleanWord);
            ast.positiveTerms.push(cleanWord);
            ast.tokens.push({ kind: 'word', val: cleanWord, raw: cleanWord });
        }
    }
    ast.positiveTerms = [...new Set(ast.positiveTerms)];
    return ast;
}

export function highlightTextWithTerms(rawText, terms, exactMatch = true) {
    const safeBase = esc(rawText ?? '');
    if (!terms?.length || !rawText) return safeBase;
    const sortedTerms = [...new Set(terms.map(t => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (!sortedTerms.length) return safeBase;

    const patternParts = sortedTerms.map(t => {
        const escaped = escapeRegexLit(t).replace(/\s+/g, '\\s+');
        if (!exactMatch) return escaped;
        const startsW = /^[\p{L}\p{M}\p{N}]/u.test(t);
        const endsW = /[\p{L}\p{M}\p{N}]$/u.test(t);
        return `${startsW ? '(?<![\\p{L}\\p{M}\\p{N}])' : ''}${escaped}${endsW ? '(?![\\p{L}\\p{M}\\p{N}])' : ''}`;
    });

    let combinedRx;
    try {
        combinedRx = new RegExp(`(${patternParts.join('|')})`, 'giu');
    } catch (_) {
        combinedRx = new RegExp(`(${sortedTerms.map(escapeRegexLit).join('|')})`, 'gi');
    }

    const str = String(rawText);
    let out = '';
    let lastIdx = 0;
    let m;
    while ((m = combinedRx.exec(str)) !== null) {
        if (m.index > lastIdx) out += esc(str.slice(lastIdx, m.index));
        out += `<mark class="pm-hl">${esc(m[0])}</mark>`;
        lastIdx = m.index + m[0].length;
        if (m[0].length === 0) combinedRx.lastIndex++;
    }
    if (lastIdx < str.length) out += esc(str.slice(lastIdx));
    return out;
}

export function extractAroundMatchSnippet(bodyText, terms, exactMatch = true, fallbackSnippet = '') {
    if (!bodyText || !terms?.length) return fallbackSnippet || '';
    const cleanBody = String(bodyText).replace(/\s+/g, ' ').trim();
    if (!cleanBody) return fallbackSnippet || '';

    for (const passExact of (exactMatch ? [true, false] : [false])) {
        for (const term of terms) {
            const rx = buildTermRegex(term, passExact, false);
            const m = rx ? rx.exec(cleanBody) : null;
            if (m) {
                const idx = m.index;
                const start = Math.max(0, idx - 58);
                const end = Math.min(cleanBody.length, idx + m[0].length + 92);
                return `${start > 0 ? '…' : ''}${cleanBody.slice(start, end).trim()}${end < cleanBody.length ? '…' : ''}`;
            }
        }
    }
    return fallbackSnippet || cleanBody.slice(0, 145);
}
