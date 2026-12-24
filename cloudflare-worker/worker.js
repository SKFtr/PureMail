/**
 * PureMail v66 — Free 24/7 Cloud Offline Scheduled Send Worker (Cloudflare Workers + KV + Cron)
 *
 * Dispatches scheduled Gmail messages automatically in the cloud even when PureMail is closed
 * and your PC / phone is turned off or offline.
 *
 * Required Cloudflare Settings:
 *   1. KV Namespace Binding : SCHED_KV
 *   2. Environment Secrets  : GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, WORKER_SECRET
 *   3. Cron Trigger         : * * * * *   (Every 1 minute)
 *   4. Google OAuth Console : Add  https://<YOUR-WORKER>.workers.dev/oauth/callback  to Authorized redirect URIs
 */

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-PM-Worker-Key',
    'Access-Control-Max-Age': '86400'
};

const KV_KEYS = {
    JOBS_INDEX: 'jobs:index',
    ACCOUNTS_INDEX: 'accounts:index',
    SENT_RECENT: 'sent:recent'
};

function jsonResp(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...CORS_HEADERS
        }
    });
}

function htmlResp(html, status = 200) {
    return new Response(html, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    });
}

function timingSafeEqualStr(a, b) {
    const sa = String(a || '');
    const sb = String(b || '');
    if (!sa || !sb || sa.length !== sb.length) return false;
    let diff = 0;
    for (let i = 0; i < sa.length; i++) {
        diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
    }
    return diff === 0;
}

function isAuthorized(request, env) {
    const secret = String(env.WORKER_SECRET || '').trim();
    if (!secret) return false;
    const authHdr = request.headers.get('Authorization') || '';
    const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const altKey = (request.headers.get('X-PM-Worker-Key') || '').trim();
    const token = bearer || altKey;
    return timingSafeEqualStr(token, secret);
}

function b64UrlEncodeBytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlEncodeStr(str) {
    return b64UrlEncodeBytes(new TextEncoder().encode(str));
}

function b64UrlDecodeStr(b64u) {
    const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
}

async function hmacSignHex(message, secret) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
    return b64UrlEncodeBytes(new Uint8Array(sig));
}

async function createSignedState(payloadObj, secret) {
    const body = b64UrlEncodeStr(JSON.stringify(payloadObj));
    const sig = await hmacSignHex(body, secret);
    return `${body}.${sig}`;
}

async function verifySignedState(stateStr, secret) {
    if (!stateStr || !stateStr.includes('.')) return null;
    const [body, sig] = stateStr.split('.');
    if (!body || !sig) return null;
    const expected = await hmacSignHex(body, secret);
    if (!timingSafeEqualStr(sig, expected)) return null;
    try {
        const parsed = JSON.parse(b64UrlDecodeStr(body));
        if (!parsed || Date.now() - Number(parsed.ts || 0) > 20 * 60 * 1000) return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

async function refreshGoogleAccessToken(refreshToken, env) {
    const body = new URLSearchParams({
        client_id: String(env.GOOGLE_CLIENT_ID || '').trim(),
        client_secret: String(env.GOOGLE_CLIENT_SECRET || '').trim(),
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
    });
    const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.access_token) {
        throw new Error(data.error_description || data.error || `Token refresh HTTP ${resp.status}`);
    }
    return data.access_token;
}

async function resolveDraftIdForSend(accessToken, draftId, draftMessageId, threadId) {
    if (draftId) return draftId;
    if (!draftMessageId && !threadId) return null;
    try {
        const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=100&includeSpamTrash=false', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (!r.ok) return null;
        const d = await r.json().catch(() => ({}));
        const drafts = d.drafts || [];
        if (draftMessageId) {
            const byMsg = drafts.find(x => x.message?.id === draftMessageId);
            if (byMsg?.id) return byMsg.id;
        }
        if (threadId) {
            const byThread = drafts.find(x => x.message?.threadId === threadId);
            if (byThread?.id) return byThread.id;
        }
    } catch (_) {}
    return null;
}

async function sendGmailRawPayload(accessToken, job) {
    const msgBody = job.threadId ? { raw: job.raw, threadId: job.threadId } : { raw: job.raw };
    const resolvedDraftId = await resolveDraftIdForSend(accessToken, job.draftId, job.draftMessageId, job.threadId);

    if (resolvedDraftId) {
        const dResp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/send', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ id: resolvedDraftId, message: msgBody })
        });
        if (dResp.ok) {
            const dJson = await dResp.json().catch(() => ({}));
            return dJson.message || dJson;
        }
    }

    const sResp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(msgBody)
    });
    const sJson = await sResp.json().catch(() => ({}));
    if (!sResp.ok) {
        throw new Error(sJson?.error?.message || `Gmail send HTTP ${sResp.status}`);
    }

    if (resolvedDraftId) {
        await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(resolvedDraftId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` }
        }).catch(() => {});
    }
    return sJson;
}

async function dispatchDueJobs(env, { onlyJobId = null, forceNow = false } = {}) {
    if (!env.SCHED_KV) return { ok: false, error: 'SCHED_KV binding missing' };

    // Single lightweight KV read when idle (uses <1.5% of Cloudflare Free Tier read quota per day, 0 writes when idle!)
    const jobsIndex = (await env.SCHED_KV.get(KV_KEYS.JOBS_INDEX, 'json')) || {};
    const allEntries = Object.values(jobsIndex);
    if (!allEntries.length && !onlyJobId) {
        return { ok: true, checked: 0, sent: [] };
    }

    const now = Date.now();
    const candidates = onlyJobId
        ? (jobsIndex[onlyJobId] ? [jobsIndex[onlyJobId]] : [{ id: onlyJobId, sendAt: 0 }])
        : allEntries.filter(j => j && j.id && (forceNow || (Number(j.sendAt || 0) <= now && Number(j.retryAfter || 0) <= now)));

    if (!candidates.length) {
        return { ok: true, checked: allEntries.length, sent: [] };
    }

    let indexMutated = false;
    let recentSent = null;
    const sentResults = [];

    for (const stub of candidates) {
        const jobId = stub.id;
        const lockKey = `lock:${jobId}`;
        const existingLock = await env.SCHED_KV.get(lockKey);
        if (existingLock && (now - Number(existingLock || 0) < 85000)) {
            continue;
        }
        await env.SCHED_KV.put(lockKey, String(Date.now()), { expirationTtl: 90 });

        try {
            const fullJob = await env.SCHED_KV.get(`job:${jobId}`, 'json');
            if (!fullJob || !fullJob.raw) {
                if (jobsIndex[jobId]) {
                    delete jobsIndex[jobId];
                    indexMutated = true;
                }
                await env.SCHED_KV.delete(lockKey);
                continue;
            }

            // Re-verify sendAt in case user rescheduled moments ago
            if (!onlyJobId && !forceNow && Number(fullJob.sendAt || 0) > Date.now()) {
                if (jobsIndex[jobId]) {
                    jobsIndex[jobId].sendAt = Number(fullJob.sendAt);
                    indexMutated = true;
                }
                await env.SCHED_KV.delete(lockKey);
                continue;
            }

            const emailLow = String(fullJob.accountEmail || '').trim().toLowerCase();
            const tokData = await env.SCHED_KV.get(`token:${emailLow}`, 'json');
            if (!tokData?.refreshToken) {
                throw new Error(`Account ${emailLow} has no offline refresh token linked.`);
            }

            const accessToken = await refreshGoogleAccessToken(tokData.refreshToken, env);
            const sentMsg = await sendGmailRawPayload(accessToken, fullJob);

            await env.SCHED_KV.delete(`job:${jobId}`);
            await env.SCHED_KV.delete(lockKey);
            delete jobsIndex[jobId];
            indexMutated = true;

            if (!recentSent) {
                recentSent = (await env.SCHED_KV.get(KV_KEYS.SENT_RECENT, 'json')) || [];
            }
            const receipt = {
                id: jobId,
                accountEmail: emailLow,
                sentAt: Date.now(),
                gmailMessageId: sentMsg?.id || null,
                threadId: sentMsg?.threadId || fullJob.threadId || null,
                subject: fullJob.meta?.subject || ''
            };
            recentSent = [receipt, ...recentSent.filter(r => r && r.id !== jobId)].slice(0, 250);
            sentResults.push(receipt);
        } catch (err) {
            await env.SCHED_KV.delete(lockKey).catch(() => {});
            if (jobsIndex[jobId]) {
                const attempts = Number(jobsIndex[jobId].attempts || 0) + 1;
                jobsIndex[jobId].attempts = attempts;
                jobsIndex[jobId].lastError = String(err?.message || err);
                // Exponential backoff if failing repeatedly; stop retrying after 18 attempts
                jobsIndex[jobId].retryAfter = attempts >= 18
                    ? (Date.now() + 365 * 86400 * 1000)
                    : (Date.now() + Math.min(15 * 60000, attempts * 60000));
                indexMutated = true;
            }
        }
    }

    if (indexMutated) {
        await env.SCHED_KV.put(KV_KEYS.JOBS_INDEX, JSON.stringify(jobsIndex));
    }
    if (recentSent) {
        await env.SCHED_KV.put(KV_KEYS.SENT_RECENT, JSON.stringify(recentSent));
    }

    return { ok: true, checked: candidates.length, sent: sentResults };
}

function renderPopupResultHtml({ ok, email, message }) {
    const safeMsg = String(message || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    const safeEm = String(email || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>PureMail 24/7 Cloud Offline Send</title>
<style>
  body { margin:0; height:100vh; display:flex; align-items:center; justify-content:center; background:#090b10; color:#f8fafc; font-family:Inter,system-ui,-apple-system,sans-serif; padding:20px; box-sizing:border-box; }
  .card { max-width:380px; width:100%; background:#111520; border:1px solid ${ok ? '#10b981' : '#f43f5e'}; border-radius:18px; padding:24px; text-align:center; box-shadow:0 20px 40px rgba(0,0,0,0.6); }
  .badge { width:48px; height:48px; border-radius:14px; margin:0 auto 14px; display:flex; align-items:center; justify-content:center; font-size:24px; background:${ok ? 'rgba(16,185,129,0.18)' : 'rgba(244,63,94,0.18)'}; color:${ok ? '#34d399' : '#fb7185'}; }
  h2 { margin:0 0 8px; font-size:16px; }
  p { margin:0; font-size:12.5px; color:#94a3b8; line-height:1.5; word-break:break-word; }
  button { margin-top:16px; padding:8px 18px; border:0; border-radius:10px; background:#4f46e5; color:#fff; font-weight:600; font-size:12px; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">${ok ? '✓' : '!'}</div>
    <h2>${ok ? '24/7 Offline Send Activated' : 'Authorization Issue'}</h2>
    <p>${safeEm ? `<strong>${safeEm}</strong><br>` : ''}${safeMsg}</p>
    <button onclick="window.close()">Close Window</button>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage(${JSON.stringify({ type: 'PM_WORKER_OAUTH_DONE', ok, email: email || '', message: message || '' })}, '*');
      }
    } catch (e) {}
    ${ok ? 'setTimeout(() => { try { window.close(); } catch (e) {} }, 1200);' : ''}
  </script>
</body>
</html>`;
}

export default {
    async fetch(request, env, ctx) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';

        // 1. Public Health Check
        if ((path === '' || path === '/' || path === '/health') && request.method === 'GET') {
            return jsonResp({
                ok: true,
                service: 'puremail-offline-scheduler',
                version: 'v66',
                kvBound: Boolean(env.SCHED_KV),
                oauthConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
                secretConfigured: Boolean(env.WORKER_SECRET),
                redirectUri: `${url.origin}/oauth/callback`
            });
        }

        // 2. Google OAuth 2.0 Callback (Verifies HMAC-SHA256 signed state)
        if (path === '/oauth/callback' && request.method === 'GET') {
            const errParam = url.searchParams.get('error');
            if (errParam) {
                return htmlResp(renderPopupResultHtml({ ok: false, email: '', message: `Google returned: ${errParam}` }), 400);
            }
            const code = url.searchParams.get('code') || '';
            const stateStr = url.searchParams.get('state') || '';
            const secret = String(env.WORKER_SECRET || '').trim();
            const stateObj = secret ? await verifySignedState(stateStr, secret) : null;
            if (!code || !stateObj) {
                return htmlResp(renderPopupResultHtml({ ok: false, email: '', message: 'Invalid or expired authorization session. Please try again from PureMail.' }), 400);
            }

            try {
                const tokenBody = new URLSearchParams({
                    code,
                    client_id: String(env.GOOGLE_CLIENT_ID || '').trim(),
                    client_secret: String(env.GOOGLE_CLIENT_SECRET || '').trim(),
                    redirect_uri: stateObj.redirectUri || `${url.origin}/oauth/callback`,
                    grant_type: 'authorization_code'
                });
                const tResp = await fetch('https://oauth2.googleapis.com/token', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: tokenBody.toString()
                });
                const tData = await tResp.json().catch(() => ({}));
                if (!tResp.ok || !tData.access_token) {
                    throw new Error(tData.error_description || tData.error || 'Failed to exchange authorization code.');
                }

                const uResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                    headers: { Authorization: `Bearer ${tData.access_token}` }
                });
                const uData = await uResp.json().catch(() => ({}));
                const verifiedEmail = String(uData.email || stateObj.email || '').trim().toLowerCase();
                if (!verifiedEmail) throw new Error('Could not verify Gmail address from Google.');

                const existingTok = await env.SCHED_KV.get(`token:${verifiedEmail}`, 'json');
                const refreshToken = tData.refresh_token || existingTok?.refreshToken || '';
                if (!refreshToken) {
                    throw new Error('Google did not return an offline refresh_token. Try clicking Authorize again and approve offline access.');
                }

                await env.SCHED_KV.put(`token:${verifiedEmail}`, JSON.stringify({
                    email: verifiedEmail,
                    refreshToken,
                    updatedAt: Date.now()
                }));

                const accList = (await env.SCHED_KV.get(KV_KEYS.ACCOUNTS_INDEX, 'json')) || [];
                if (!accList.includes(verifiedEmail)) {
                    accList.push(verifiedEmail);
                    await env.SCHED_KV.put(KV_KEYS.ACCOUNTS_INDEX, JSON.stringify(accList));
                }

                return htmlResp(renderPopupResultHtml({
                    ok: true,
                    email: verifiedEmail,
                    message: 'PureMail can now send your scheduled emails 24/7 even when your browser or PC is turned off.'
                }));
            } catch (err) {
                return htmlResp(renderPopupResultHtml({
                    ok: false,
                    email: stateObj.email || '',
                    message: err?.message || 'OAuth token exchange failed.'
                }), 500);
            }
        }

        // All remaining endpoints require Bearer WORKER_SECRET authentication
        if (!env.SCHED_KV) {
            return jsonResp({ ok: false, error: 'SCHED_KV namespace binding is missing on Cloudflare Worker.' }, 500);
        }
        if (!isAuthorized(request, env)) {
            return jsonResp({ ok: false, error: 'Unauthorized: Worker Secret Key mismatch.' }, 401);
        }

        // 3. Create Signed Google OAuth Consent URL for Popup
        if (path === '/oauth/url' && request.method === 'POST') {
            if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
                return jsonResp({ ok: false, error: 'GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in Cloudflare Worker variables.' }, 400);
            }
            const body = await request.json().catch(() => ({}));
            const email = String(body.email || '').trim().toLowerCase();
            const redirectUri = `${url.origin}/oauth/callback`;
            const signedState = await createSignedState({
                email,
                origin: String(body.origin || ''),
                redirectUri,
                ts: Date.now()
            }, String(env.WORKER_SECRET).trim());

            const authParams = new URLSearchParams({
                client_id: String(env.GOOGLE_CLIENT_ID).trim(),
                redirect_uri: redirectUri,
                response_type: 'code',
                scope: 'https://mail.google.com/ https://www.googleapis.com/auth/userinfo.email',
                access_type: 'offline',
                prompt: 'consent',
                include_granted_scopes: 'true',
                state: signedState
            });
            if (email) authParams.set('login_hint', email);

            return jsonResp({
                ok: true,
                authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`,
                redirectUri
            });
        }

        // 4. Unlink Account Refresh Token
        if (path === '/oauth/token' && request.method === 'DELETE') {
            const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
            if (email) {
                await env.SCHED_KV.delete(`token:${email}`);
                const accList = ((await env.SCHED_KV.get(KV_KEYS.ACCOUNTS_INDEX, 'json')) || []).filter(e => e !== email);
                await env.SCHED_KV.put(KV_KEYS.ACCOUNTS_INDEX, JSON.stringify(accList));
            }
            return jsonResp({ ok: true, email });
        }

        // 5. Status & Reconciliation Endpoint
        if (path === '/jobs/status' && request.method === 'GET') {
            const [linkedAccounts, jobsIndex, recentlySent] = await Promise.all([
                env.SCHED_KV.get(KV_KEYS.ACCOUNTS_INDEX, 'json'),
                env.SCHED_KV.get(KV_KEYS.JOBS_INDEX, 'json'),
                env.SCHED_KV.get(KV_KEYS.SENT_RECENT, 'json')
            ]);
            return jsonResp({
                ok: true,
                linkedAccounts: Array.isArray(linkedAccounts) ? linkedAccounts : [],
                queuedJobs: Object.values(jobsIndex || {}).sort((a, b) => Number(a.sendAt || 0) - Number(b.sendAt || 0)),
                recentlySent: Array.isArray(recentlySent) ? recentlySent : []
            });
        }

        // 6. Enqueue New Scheduled Send Job
        if (path === '/jobs' && request.method === 'POST') {
            const body = await request.json().catch(() => null);
            if (!body || !body.id || !body.raw || !body.sendAt || !body.accountEmail) {
                return jsonResp({ ok: false, error: 'Missing required fields (id, sendAt, accountEmail, raw).' }, 400);
            }
            const emailLow = String(body.accountEmail).trim().toLowerCase();
            const tok = await env.SCHED_KV.get(`token:${emailLow}`, 'json');
            if (!tok?.refreshToken) {
                return jsonResp({
                    ok: false,
                    code: 'ACCOUNT_NOT_LINKED',
                    error: `Account ${emailLow} is not linked for 24/7 Offline Send yet.`
                }, 412);
            }

            const jobRecord = {
                id: String(body.id),
                sendAt: Number(body.sendAt),
                createdAt: Number(body.createdAt || Date.now()),
                accountEmail: emailLow,
                threadId: body.threadId || null,
                draftId: body.draftId || null,
                draftMessageId: body.draftMessageId || null,
                raw: String(body.raw),
                meta: body.meta || {}
            };

            await env.SCHED_KV.put(`job:${jobRecord.id}`, JSON.stringify(jobRecord), {
                expirationTtl: 60 * 86400
            });

            const jobsIndex = (await env.SCHED_KV.get(KV_KEYS.JOBS_INDEX, 'json')) || {};
            jobsIndex[jobRecord.id] = {
                id: jobRecord.id,
                sendAt: jobRecord.sendAt,
                createdAt: jobRecord.createdAt,
                accountEmail: emailLow,
                meta: jobRecord.meta
            };
            await env.SCHED_KV.put(KV_KEYS.JOBS_INDEX, JSON.stringify(jobsIndex));

            return jsonResp({ ok: true, id: jobRecord.id, sendAt: jobRecord.sendAt, cloudQueued: true });
        }

        // 7. Trigger Due Jobs Immediately
        if (path === '/jobs/run-due' && request.method === 'POST') {
            const res = await dispatchDueJobs(env);
            return jsonResp(res);
        }

        // 8. Single Job Operations: PATCH /jobs/:id, DELETE /jobs/:id, POST /jobs/:id/send-now
        const jobSendNowMatch = path.match(/^\/jobs\/([^/]+)\/send-now$/);
        if (jobSendNowMatch && request.method === 'POST') {
            const jobId = decodeURIComponent(jobSendNowMatch[1]);
            const recent = (await env.SCHED_KV.get(KV_KEYS.SENT_RECENT, 'json')) || [];
            const already = recent.find(r => r && r.id === jobId);
            if (already) {
                return jsonResp({ ok: true, alreadySent: true, receipt: already });
            }
            const res = await dispatchDueJobs(env, { onlyJobId: jobId, forceNow: true });
            const sentReceipt = (res.sent || []).find(r => r.id === jobId) || null;
            return jsonResp({ ok: Boolean(sentReceipt), sent: Boolean(sentReceipt), receipt: sentReceipt, detail: res });
        }

        const jobMatch = path.match(/^\/jobs\/([^/]+)$/);
        if (jobMatch) {
            const jobId = decodeURIComponent(jobMatch[1]);

            if (request.method === 'PATCH') {
                const body = await request.json().catch(() => ({}));
                const newSendAt = Number(body.sendAt || 0);
                if (!newSendAt || isNaN(newSendAt)) {
                    return jsonResp({ ok: false, error: 'Invalid sendAt timestamp.' }, 400);
                }
                const fullJob = await env.SCHED_KV.get(`job:${jobId}`, 'json');
                if (!fullJob) {
                    const recent = (await env.SCHED_KV.get(KV_KEYS.SENT_RECENT, 'json')) || [];
                    const already = recent.some(r => r && r.id === jobId);
                    return jsonResp({ ok: false, alreadySent: already, error: already ? 'Already sent' : 'Job not found' }, 404);
                }
                fullJob.sendAt = newSendAt;
                await env.SCHED_KV.put(`job:${jobId}`, JSON.stringify(fullJob), { expirationTtl: 60 * 86400 });

                const jobsIndex = (await env.SCHED_KV.get(KV_KEYS.JOBS_INDEX, 'json')) || {};
                if (jobsIndex[jobId]) {
                    jobsIndex[jobId].sendAt = newSendAt;
                    delete jobsIndex[jobId].retryAfter;
                    delete jobsIndex[jobId].lastError;
                    await env.SCHED_KV.put(KV_KEYS.JOBS_INDEX, JSON.stringify(jobsIndex));
                }
                return jsonResp({ ok: true, id: jobId, sendAt: newSendAt });
            }

            if (request.method === 'DELETE') {
                const recent = (await env.SCHED_KV.get(KV_KEYS.SENT_RECENT, 'json')) || [];
                const already = recent.some(r => r && r.id === jobId);

                await env.SCHED_KV.delete(`job:${jobId}`);
                await env.SCHED_KV.delete(`lock:${jobId}`);
                const jobsIndex = (await env.SCHED_KV.get(KV_KEYS.JOBS_INDEX, 'json')) || {};
                const existed = Boolean(jobsIndex[jobId]);
                if (existed) {
                    delete jobsIndex[jobId];
                    await env.SCHED_KV.put(KV_KEYS.JOBS_INDEX, JSON.stringify(jobsIndex));
                }
                return jsonResp({ ok: true, id: jobId, canceled: !already, alreadySent: already });
            }
        }

        return jsonResp({ ok: false, error: 'Route not found' }, 404);
    },

    async scheduled(event, env, ctx) {
        ctx.waitUntil(dispatchDueJobs(env));
    }
};
