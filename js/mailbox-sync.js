// PureMail v45 — Session Mailbox Loading, Batch Fetching, Search Execution & OS Alerts
import { doc, SYSTEM_FOLDERS, CATEGORIES, FastDB, esc, decodeHtmlEntities, formatInboxDateTime, sleep, batchRun, extractEmailsFromHeader, playChime, inferImageMime, parseGmailBody, extractSearchablePayloadText, countTermMatches, hasTermMatch, parseSearchQueryAST, extractAroundMatchSnippet, safeSetLocalStorage } from './shared.js?v=58';

export const mailboxSyncMethods = {
            // =====================================================================
            // ONE-TIME COMPLETE SESSION LOADING + MULTI-PAGE STREAMING + 0MS SWITCH
            // =====================================================================
            getTargetAccounts() {
                return this.accountScope === 'ALL' ? this.accounts : this.accounts.filter(a => a.email === this.accountScope);
            },

            getViewCacheKey(scope = this.accountScope, folder = this.currentFolder, cat = this.currentCategory, q = this.searchQuery) {
                if (q) {
                    let targetEmails = [];
                    if (Array.isArray(this.activeSearchAccounts) && this.activeSearchAccounts.length > 0) {
                        if (this.activeSearchAccounts.includes('ALL')) {
                            targetEmails = this.accounts.map(a => (a.email || '').toLowerCase());
                        } else {
                            const allowed = new Set(this.activeSearchAccounts.map(e => String(e || '').toLowerCase()));
                            targetEmails = this.accounts
                                .filter(a => allowed.has((a.email || '').toLowerCase()))
                                .map(a => (a.email || '').toLowerCase());
                        }
                    }
                    if (!targetEmails.length) {
                        const scStr = String(scope || '').toLowerCase();
                        const fallbackAccs = (!scope || scope === 'ALL')
                            ? this.accounts
                            : this.accounts.filter(a => (a.email || '').toLowerCase() === scStr);
                        targetEmails = fallbackAccs.map(a => (a.email || '').toLowerCase());
                    }
                    const multiAccKey = targetEmails.filter(Boolean).sort().join(',') || String(scope || 'ALL').toLowerCase();
                    const effPlace = this.searchScopeMode === 'folder' ? folder : this.searchScopeMode;
                    const attKey = this.searchIncludeAttachments ? 'WITH_ATT' : 'MAIL_ONLY';
                    return `SEARCH::${multiAccKey}::${effPlace}::${this.searchExactMatch ? 'EXACT' : 'BROAD'}::${attKey}::${q}`;
                }
                const effCat = folder === 'inbox' ? cat : 'ALL';
                return `${scope}::${folder}::${effCat}::`;
            },

            detectThreadCategory(labelIds, ck) {
                if (this.meta.threadCategories[ck]) return this.meta.threadCategories[ck];
                if (labelIds.includes('CATEGORY_PROMOTIONS')) return 'PROMOTIONS';
                if (labelIds.includes('CATEGORY_SOCIAL')) return 'SOCIAL';
                if (labelIds.includes('CATEGORY_UPDATES')) return 'UPDATES';
                if (labelIds.includes('CATEGORY_FORUMS')) return 'FORUMS';
                return 'PRIMARY';
            },

            isSameMailboxEmail(emailA, emailB) {
                const a = String(emailA || '').trim().toLowerCase();
                const b = String(emailB || '').trim().toLowerCase();
                if (!a || !b) return false;
                if (a === b) return true;
                const canon = (em) => {
                    const idx = em.indexOf('@');
                    if (idx <= 0) return em;
                    let local = em.slice(0, idx);
                    let dom = em.slice(idx + 1);
                    if (dom === 'googlemail.com') dom = 'gmail.com';
                    if (dom === 'gmail.com') {
                        local = local.split('+')[0].replace(/\./g, '');
                    }
                    return `${local}@${dom}`;
                };
                return canon(a) === canon(b);
            },

            isThreadArchived(t) {
                if (!t || t._isScheduled) return false;
                const lbls = t.labelIds || [];
                if (lbls.includes('SCHEDULED') || lbls.includes('INBOX') || lbls.includes('TRASH') || lbls.includes('SPAM') || lbls.includes('SNOOZED') || lbls.includes('CHAT')) return false;
                if (t.inTrash || t.inSpam || t.snoozedUntil || this.meta.snoozed?.[t.compositeKey]) return false;

                const msgs = t.messages || [];
                const isPureDraft = Boolean((t.isDraft || lbls.includes('DRAFT')) && (!msgs.length || msgs.every(m => m.isDraft)));
                if (isPureDraft) return false;

                const archivedSet = new Set(this.meta.archivedIds || []);
                if (t._archivedLocally || archivedSet.has(t.compositeKey)) return true;

                // Do not treat mails moved into Custom Folders or native Gmail user labels as Archived unless explicitly archived
                if (this.getThreadCustomFolderIds(t).length > 0) return false;
                if (lbls.some(l => /^Label_/i.test(l))) return false;
                if (t.isDraft || lbls.includes('DRAFT') || msgs.some(m => m.isDraft)) return false;

                const accEmail = t.accountEmail || '';
                const nonDraftMsgs = msgs.filter(m => !m.isDraft);
                if (!nonDraftMsgs.length) return false;

                // Exclude purely outgoing Sent threads (checks message SENT label + dot/alias canonical email match)
                const hasIncomingFromOther = nonDraftMsgs.some(m => {
                    const mLbls = m.labelIds || [];
                    if (mLbls.includes('SENT') || mLbls.includes('DRAFT')) return false;
                    if (m.senderEmail && this.isSameMailboxEmail(m.senderEmail, accEmail)) return false;
                    return Boolean(m.senderEmail);
                });
                return hasIncomingFromOther;
            },

            canMoveThreadToInbox(t) {
                if (!t || t._isScheduled) return false;
                const lbls = t.labelIds || [];
                if (lbls.includes('SCHEDULED')) return false;
                if (t.inTrash || lbls.includes('TRASH') || this.currentFolder === 'trash') return true;
                if (t.inSpam || lbls.includes('SPAM') || this.currentFolder === 'spam') return true;
                if (lbls.includes('INBOX')) return false;
                const msgs = t.messages || [];
                const isPureDraft = Boolean((t.isDraft || lbls.includes('DRAFT')) && (!msgs.length || msgs.every(m => m.isDraft)));
                if (isPureDraft) return false;
                if (this.currentFolder === 'archived' || this.isThreadArchived(t)) return true;
                // Also allow moving custom-folder-only received mails back to Inbox without showing it on pure Sent mails
                if (this.getThreadCustomFolderIds(t).length > 0 || lbls.some(l => /^Label_/i.test(l))) {
                    return true;
                }
                return false;
            },

            projectThreadsFromMemory(scope = this.accountScope, folder = this.currentFolder, cat = this.currentCategory) {
                const sys = SYSTEM_FOLDERS.find(s => s.id === folder);
                const customF = this.meta.customFolders.find(f => f.id === folder);
                const out = [];
                this.threadCache.forEach((t) => {
                    if (scope !== 'ALL' && t.accountEmail !== scope) return;
                    if (customF) {
                        if (this.getThreadCustomFolderIds(t).includes(customF.id)) out.push(t);
                        return;
                    }
                    const lbls = t.labelIds || [];
                    if (sys?.labelMatch === 'ALLMAIL') {
                        if (!lbls.includes('TRASH') && !lbls.includes('SPAM')) out.push(t);
                    } else if (folder === 'archived' || sys?.labelMatch === 'ARCHIVED') {
                        if (this.isThreadArchived(t)) out.push(t);
                    } else if (folder === 'sent') {
                        if (this.threadHasSentMessage(t) && !lbls.includes('TRASH') && !lbls.includes('SPAM')) out.push(t);
                    } else if (sys?.labelMatch && lbls.includes(sys.labelMatch)) {
                        if (folder === 'inbox' && cat !== 'ALL' && t.category !== cat) return;
                        out.push(t);
                    }
                });
                return out.sort((a, b) => b.lastDate - a.lastDate);
            },

            collectMessageMimePartRequests(msg, isExpandedMsg = true) {
                const urgent = [];
                const deferred = [];
                function scan(p) {
                    if (!p) return;
                    const mime = (p.mimeType || '').toLowerCase();
                    const getH = (n) => (p.headers || []).find(h => h.name.toLowerCase() === n)?.value || '';
                    const disp = getH('content-disposition').toLowerCase();
                    const hasCid = Boolean(getH('content-id') || getH('x-attachment-id'));
                    const imgMime = inferImageMime(mime, p.filename || getH('content-id') || getH('content-location'));
                    const isBodyText = (mime === 'text/html' || mime === 'text/plain') && !p.filename && !disp.startsWith('attachment');
                    if (mime === 'message/rfc822' && p !== msg.payload) return;
                    const sizeBytes = Number(p.body?.size || 0);
                    if (!p.body?.data && p.body?.attachmentId && (hasCid || isBodyText || (imgMime && sizeBytes <= 10 * 1024 * 1024))) {
                        // Only block initial render on missing HTML/plain text body parts — ALL inline CID images hydrate asynchronously in Stage 2!
                        if (isBodyText && isExpandedMsg) {
                            urgent.push({ msgId: msg.id, part: p });
                        } else {
                            deferred.push({ msgId: msg.id, part: p });
                        }
                    }
                    if (p.parts?.length) p.parts.forEach(scan);
                }
                scan(msg.payload);
                return { urgent, deferred };
            },

            async fetchMessageAttachmentPartsFast(email, reqItems) {
                if (!reqItems?.length) return;
                const acc = this.accounts.find(a => a.email === email);
                // If 2+ parts, combine into a single 1-round-trip Gmail Multipart Batch Request!
                if (acc?.accessToken && reqItems.length >= 2 && reqItems.length <= 40) {
                    const boundary = `pm_att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                    const bodyParts = reqItems.map((it, idx) => [
                        `--${boundary}`,
                        'Content-Type: application/http',
                        `Content-ID: <att_${idx}>`,
                        '',
                        `GET /gmail/v1/users/me/messages/${encodeURIComponent(it.msgId)}/attachments/${encodeURIComponent(it.part.body.attachmentId)}`,
                        ''
                    ].join('\r\n')).join('\r\n') + `\r\n--${boundary}--`;
                    const remaining = new Set(reqItems.map((_, idx) => idx));
                    try {
                        const res = await fetch('https://www.googleapis.com/batch/gmail/v1', {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${acc.accessToken}`,
                                'Content-Type': `multipart/mixed; boundary=${boundary}`
                            },
                            body: bodyParts
                        });
                        if (res.ok) {
                            const ct = res.headers.get('content-type') || '';
                            const bMatch = ct.match(/boundary=([^;]+)/i);
                            const respBoundary = bMatch ? bMatch[1].replace(/^"|"$/g, '').trim() : '';
                            const rawText = await res.text();
                            if (respBoundary && rawText.includes(`--${respBoundary}`)) {
                                const segments = rawText.split(`--${respBoundary}`);
                                for (const seg of segments) {
                                    const idMatch = seg.match(/Content-ID:\s*<response-att_(\d+)>/i);
                                    const jsonStart = seg.indexOf('{');
                                    const jsonEnd = seg.lastIndexOf('}');
                                    if (idMatch && jsonStart !== -1 && jsonEnd > jsonStart) {
                                        const idx = parseInt(idMatch[1], 10);
                                        try {
                                            const obj = JSON.parse(seg.slice(jsonStart, jsonEnd + 1));
                                            if (obj?.data && reqItems[idx]) {
                                                reqItems[idx].part.body.data = obj.data;
                                                remaining.delete(idx);
                                            }
                                        } catch (_) {}
                                    }
                                }
                            }
                        }
                    } catch (_) {}
                    if (remaining.size === 0) return;
                    reqItems = [...remaining].map(i => reqItems[i]);
                }

                await batchRun(reqItems, 8, async (it) => {
                    try {
                        const attRes = await this.gmailReq(email, `/messages/${it.msgId}/attachments/${it.part.body.attachmentId}`);
                        if (attRes?.data) it.part.body.data = attRes.data;
                    } catch (_) {}
                });
            },

            async hydrateMessageMimeParts(email, msg) {
                const { urgent, deferred } = this.collectMessageMimePartRequests(msg, true);
                const all = [...urgent, ...deferred];
                if (all.length) await this.fetchMessageAttachmentPartsFast(email, all);
            },

            async refreshAccurateUnreadCount(email) {
                const acc = this.accounts.find(a => a.email === email);
                if (!acc) return;
                const inboxViewKey = this.getViewCacheKey(email, 'inbox', 'ALL', '');
                if (this.completedViews.has(inboxViewKey) && this.viewMap.has(inboxViewKey)) {
                    const liveThreads = this.viewMap.get(inboxViewKey) || [];
                    acc.unread = liveThreads.filter(t => t.unread && (t.labelIds || []).includes('INBOX')).length;
                    this.updateDocTitle();
                    this.renderSidebar();
                    this.renderAccountControls();
                    return;
                }
                try {
                    const res = await this.gmailReq(email, '/threads?labelIds=INBOX&labelIds=UNREAD&maxResults=500');
                    acc.unread = (res.threads || []).length;
                    this.updateDocTitle();
                    this.renderSidebar();
                    this.renderAccountControls();
                } catch (_) {}
            },

            reconcileAccountUnreadFromLoadedInbox(email, inboxThreads) {
                const acc = this.accounts.find(a => a.email === email);
                if (!acc || !Array.isArray(inboxThreads)) return;
                acc.unread = inboxThreads.filter(t => t.unread && (t.labelIds || []).includes('INBOX')).length;
            },

            payloadHasAttachmentPart(payload) {
                let found = false;
                const walk = (p) => {
                    if (!p || found) return;
                    const getH = (n) => (p.headers || []).find(h => h.name.toLowerCase() === n)?.value || '';
                    const disp = getH('content-disposition').toLowerCase();
                    const ct = getH('content-type');
                    const nameMatch = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)/i) || ct.match(/name=["']?([^"';\r\n]+)/i);
                    const fname = (p.filename || (nameMatch ? nameMatch[1] : '') || '').trim();
                    const hasCid = Boolean(getH('content-id'));
                    if ((p.body?.attachmentId || (fname && Number(p.body?.size || 0) > 0)) && (disp.startsWith('attachment') || (fname && !hasCid))) {
                        found = true;
                        return;
                    }
                    if (Array.isArray(p.parts)) p.parts.forEach(walk);
                };
                walk(payload);
                return found;
            },

            rescueMissingMimeAttachments(payload, msgId, bodyHtml, mAtts) {
                if (!payload || !Array.isArray(mAtts)) return;
                const htmlStr = String(bodyHtml || '');

                // Un-hide any non-image attachment or attachment whose CID is not actually referenced in bodyHtml
                mAtts.forEach(a => {
                    if (!a || !a.usedInline) return;
                    const mimeLow = String(a.mimeType || '').toLowerCase();
                    if (!mimeLow.startsWith('image/')) {
                        a.usedInline = false;
                    }
                });

                const existingIds = new Set(mAtts.map(a => a.attachmentId).filter(Boolean));
                const existingNames = new Set(mAtts.filter(a => !a.usedInline).map(a => (a.name || '').toLowerCase()));

                const scan = (p) => {
                    if (!p) return;
                    const mime = (p.mimeType || 'application/octet-stream').trim();
                    const mimeLow = mime.toLowerCase();
                    const getH = (n) => (p.headers || []).find(h => h.name.toLowerCase() === n)?.value || '';
                    const disp = getH('content-disposition');
                    const dispLow = disp.toLowerCase();
                    const ct = getH('content-type');
                    const rawCid = getH('content-id').replace(/^[<\s]+|[>\s]+$/g, '');
                    const nameFromHdr = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)/i)?.[1]
                        || ct.match(/name=["']?([^"';\r\n]+)/i)?.[1]
                        || '';
                    let decodedName = (p.filename || nameFromHdr || '').trim();
                    try { if (decodedName.includes('%')) decodedName = decodeURIComponent(decodedName); } catch (_) {}

                    const isBodyPart = (mimeLow === 'text/html' || mimeLow === 'text/plain') && !decodedName && !dispLow.startsWith('attachment');
                    const isMultipart = mimeLow.startsWith('multipart/');
                    if (!isBodyPart && !isMultipart && (p.body?.attachmentId || p.body?.data) && (decodedName || dispLow.startsWith('attachment'))) {
                        const cidUsedInHtml = Boolean(rawCid && (htmlStr.includes(`cid:${rawCid}`) || htmlStr.includes(rawCid)) && mimeLow.startsWith('image/') && !dispLow.startsWith('attachment'));
                        if (!cidUsedInHtml) {
                            const attId = p.body.attachmentId || null;
                            const cleanName = decodedName || (mimeLow === 'application/pdf' ? 'attachment.pdf' : 'attachment');
                            if (!(attId && existingIds.has(attId)) && !existingNames.has(cleanName.toLowerCase())) {
                                const kb = Math.max(1, Math.round(Number(p.body?.size || 0) / 1024));
                                mAtts.push({
                                    messageId: msgId,
                                    attachmentId: attId,
                                    inlineData: p.body?.data || null,
                                    name: cleanName,
                                    mimeType: mime,
                                    size: Number(p.body?.size || 0) > 0 ? (kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`) : '',
                                    previewUrl: '',
                                    usedInline: false
                                });
                                if (attId) existingIds.add(attId);
                                existingNames.add(cleanName.toLowerCase());
                            }
                        }
                    }
                    if (Array.isArray(p.parts)) p.parts.forEach(scan);
                };
                scan(payload);
            },

            normalizeBaseConversationSubject(subj = '') {
                return String(subj || '')
                    .replace(/^(?:\s*(?:re|fwd?|aw|wg|sv|vs)\s*(?:\[\d+\])?\s*:\s*)+/i, '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .toLowerCase();
            },

            stitchCompanionThreadsInMemory(onlyEmail = '') {
                const byAcc = new Map();
                this.threadCache.forEach(th => {
                    if (!th || th._isScheduled || th.inTrash || th.inSpam) return;
                    if (onlyEmail && th.accountEmail !== onlyEmail) return;
                    if (!byAcc.has(th.accountEmail)) byAcc.set(th.accountEmail, []);
                    byAcc.get(th.accountEmail).push(th);
                });

                byAcc.forEach((threadsArr, accEmail) => {
                    const msgIdToThread = new Map();
                    const subjGroups = new Map();
                    threadsArr.forEach(th => {
                        (th.messages || []).forEach(m => {
                            const mid = (m.messageIdHeader || '').trim();
                            if (mid) msgIdToThread.set(mid, th);
                        });
                        const baseSub = this.normalizeBaseConversationSubject(th.subject);
                        if (baseSub && baseSub !== '(no subject)' && baseSub.length >= 3) {
                            if (!subjGroups.has(baseSub)) subjGroups.set(baseSub, []);
                            subjGroups.get(baseSub).push(th);
                        }
                    });

                    const mergeMessagesInto = (targetT, donorT) => {
                        if (!targetT || !donorT || targetT.compositeKey === donorT.compositeKey) return false;
                        const haveIds = new Set((targetT.messages || []).map(m => m.id));
                        const haveMsgHdrs = new Set((targetT.messages || []).map(m => (m.messageIdHeader || '').trim()).filter(Boolean));
                        let added = false;
                        (donorT.messages || []).forEach(dm => {
                            if (!dm?.id || dm.isDraft || dm.isOptimistic) return;
                            const dmHdr = (dm.messageIdHeader || '').trim();
                            if (haveIds.has(dm.id) || (dmHdr && haveMsgHdrs.has(dmHdr))) return;
                            const clonedAtts = (dm.attachments || []).map(a => ({
                                ...a,
                                sourceAccountEmail: a.sourceAccountEmail || donorT.accountEmail || accEmail,
                                messageId: a.messageId || dm.id
                            }));
                            targetT.messages.push({ ...dm, attachments: clonedAtts });
                            haveIds.add(dm.id);
                            if (dmHdr) haveMsgHdrs.add(dmHdr);
                            added = true;
                        });
                        if (added) {
                            targetT.messages.sort((a, b) => Number(a.internalDate || 0) - Number(b.internalDate || 0));
                            targetT.firstDate = targetT.messages[0]?.internalDate || targetT.firstDate || targetT.lastDate;
                            const newest = targetT.messages[targetT.messages.length - 1];
                            if (newest?.internalDate > (targetT.lastDate || 0)) {
                                targetT.lastDate = newest.internalDate;
                                targetT.timeShort = formatInboxDateTime(targetT.lastDate);
                                if (newest.snippet) targetT.snippet = newest.snippet;
                            }
                            const combinedAtts = targetT.messages.flatMap(m => m.attachments || []).filter(a => a && !a.usedInline);
                            if (combinedAtts.length > 0 || donorT.hasAttachment) {
                                if (combinedAtts.length > 0) targetT.attachments = combinedAtts;
                                targetT.hasAttachment = true;
                            }
                            targetT._stitchedCompanion = true;
                        }
                        return added;
                    };

                    // 1. Exact RFC Message-ID / In-Reply-To / References linking
                    threadsArr.forEach(th => {
                        (th.messages || []).forEach(m => {
                            const refs = `${m.inReplyToHeader || ''} ${m.referencesHeader || ''}`.match(/<[^>]+>/g) || [];
                            refs.forEach(refId => {
                                const parentT = msgIdToThread.get(refId.trim());
                                if (parentT && parentT !== th) {
                                    mergeMessagesInto(th, parentT);
                                    mergeMessagesInto(parentT, th);
                                }
                            });
                        });
                    });

                    // 2. Normalized Re: subject + shared participant linking (handles Gmail Conversation View OFF & split Exchange replies)
                    subjGroups.forEach(group => {
                        if (group.length < 2 || group.length > 10) return;
                        const hasReplySignal = group.some(g =>
                            /^\s*(?:re|aw|sv)\s*:/i.test(g.subject || '') ||
                            (g.messages || []).some(m => /^\s*(?:re|aw|sv)\s*:/i.test(m.subject || '') || Boolean(m.inReplyToHeader || m.referencesHeader))
                        );
                        if (!hasReplySignal) return;

                        const getParticipants = (thObj) => {
                            const set = new Set();
                            const accLow = (thObj.accountEmail || '').toLowerCase();
                            (thObj.messages || []).forEach(m => {
                                if (m.senderEmail) set.add(m.senderEmail.toLowerCase());
                                extractEmailsFromHeader(`${m.to || ''}, ${m.cc || ''}`).forEach(r => {
                                    if (r.email) set.add(r.email.toLowerCase());
                                });
                            });
                            set.delete(accLow);
                            return set;
                        };

                        for (let i = 0; i < group.length; i++) {
                            const pA = getParticipants(group[i]);
                            for (let j = i + 1; j < group.length; j++) {
                                const pB = getParticipants(group[j]);
                                const sharesOther = (pA.size === 0 && pB.size === 0) || [...pA].some(em => pB.has(em));
                                const withinWindow = Math.abs(Number(group[i].lastDate || 0) - Number(group[j].lastDate || 0)) < 120 * 86400000;
                                if (sharesOther && withinWindow) {
                                    mergeMessagesInto(group[i], group[j]);
                                    mergeMessagesInto(group[j], group[i]);
                                }
                            }
                        }
                    });
                });
            },

            async hydrateCompanionConversationMessages(t) {
                if (!t || t._isScheduled || !t.accountEmail) return t;
                const baseSub = this.normalizeBaseConversationSubject(t.subject);
                const isReplyOrRef = /^\s*(?:re|aw|sv)\s*:/i.test(t.subject || '') || (t.messages || []).some(m => Boolean(m.inReplyToHeader || m.referencesHeader));
                const isSentThread = this.threadHasSentMessage(t);
                if (!baseSub || baseSub === '(no subject)' || (!isReplyOrRef && !isSentThread)) return t;

                try {
                    const safePhrase = baseSub.replace(/"/g, '').slice(0, 90);
                    const res = await this.gmailReq(t.accountEmail, `/threads?maxResults=10&q=${encodeURIComponent(`subject:"${safePhrase}" -in:trash -in:spam`)}`);
                    const otherIds = (res.threads || []).map(x => x.id).filter(id => id && id !== t.id).slice(0, 5);
                    if (otherIds.length > 0) {
                        await Promise.all(otherIds.map(oid => this.fetchThreadSummary(t.accountEmail, oid, 'full', false).catch(() => null)));
                    }
                    this.stitchCompanionThreadsInMemory(t.accountEmail);
                    return this.threadCache.get(t.compositeKey) || t;
                } catch (_) {
                    return t;
                }
            },

            async refreshSentThreadsWithReplies() {
                const targetAccs = this.getTargetAccounts();
                await Promise.all(targetAccs.map(async (acc) => {
                    try {
                        const [sentRes, inboxReRes] = await Promise.all([
                            this.gmailReq(acc.email, '/threads?labelIds=SENT&maxResults=45').catch(() => ({ threads: [] })),
                            this.gmailReq(acc.email, `/threads?maxResults=35&q=${encodeURIComponent('in:inbox subject:Re:')}`).catch(() => ({ threads: [] }))
                        ]);
                        const stubMap = new Map();
                        [...(sentRes.threads || []), ...(inboxReRes.threads || [])].forEach(it => {
                            if (it?.id) stubMap.set(it.id, String(it.historyId || ''));
                        });
                        if (stubMap.size > 0) {
                            await this.fetchThreadsBatchMetadata(acc.email, [...stubMap.keys()], true, stubMap);
                            this.stitchCompanionThreadsInMemory(acc.email);
                        }
                    } catch (_) {}
                }));
                if (this.currentFolder === 'sent' && !this.searchQuery) {
                    const projected = this.projectThreadsFromMemory(this.accountScope, 'sent', 'ALL');
                    this.threads = projected;
                    this.viewMap.set(this.getViewCacheKey(), projected);
                    this.renderThreadList();
                }
            },

            normalizeRawThreadObject(email, raw, format = 'metadata', stubHistoryId = '') {
                if (!raw?.id) return null;
                const ck = `${email}::${raw.id}`;
                const cached = this.threadCache.get(ck);
                const msgs = raw.messages || [];
                if (!msgs.length) return null;

                const allLabels = new Set();
                const allAtts = [];
                let maxMsgHistoryId = '';
                const parsedMsgs = msgs.map(m => {
                    (m.labelIds || []).forEach(l => allLabels.add(l));
                    if (m.historyId && (!maxMsgHistoryId || BigInt(m.historyId) > BigInt(maxMsgHistoryId))) {
                        try { maxMsgHistoryId = String(m.historyId); } catch (_) { maxMsgHistoryId = String(m.historyId); }
                    }
                    const hdr = (n) => (m.payload?.headers || []).find(h => h.name.toLowerCase() === n.toLowerCase())?.value || '';
                    const fromRaw = hdr('From');
                    const parsedFrom = extractEmailsFromHeader(fromRaw)[0];
                    const senderEmail = (parsedFrom?.email || fromRaw).trim();
                    const senderName = (parsedFrom?.name || (senderEmail.includes('@') ? senderEmail.split('@')[0] : fromRaw) || 'Unknown').replace(/"/g, '').trim();
                    const mAtts = [];
                    const attNamesFromMime = [];
                    const docFlagObj = { hasBinaryDoc: false };
                    const plainBodyText = format === 'full'
                        ? extractSearchablePayloadText(m.payload, attNamesFromMime, docFlagObj)
                        : '';
                    const bodyHtml = format === 'full'
                        ? parseGmailBody(m.payload, m.id, mAtts)
                        : `<p>${esc(m.snippet || '')}</p>`;
                    if (format === 'full') {
                        this.rescueMissingMimeAttachments(m.payload, m.id, bodyHtml, mAtts);
                    }
                    const metaHasMimeAtt = format !== 'full' && this.payloadHasAttachmentPart(m.payload);
                    if (metaHasMimeAtt) docFlagObj.hasBinaryDoc = true;
                    allAtts.push(...mAtts);
                    const dt = Number(m.internalDate || Date.now());
                    const msgLabelIds = m.labelIds || [];
                    return {
                        id: m.id,
                        isDraft: msgLabelIds.includes('DRAFT'),
                        labelIds: msgLabelIds,
                        senderName,
                        senderEmail,
                        to: hdr('To'),
                        cc: hdr('Cc'),
                        bcc: hdr('Bcc'),
                        replyTo: hdr('Reply-To'),
                        subject: hdr('Subject'),
                        messageIdHeader: hdr('Message-ID'),
                        inReplyToHeader: hdr('In-Reply-To'),
                        referencesHeader: hdr('References'),
                        internalDate: dt,
                        timestamp: new Date(dt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
                        snippet: decodeHtmlEntities(m.snippet || ''),
                        plainBodyText,
                        attNames: mAtts.length ? mAtts.map(a => a.name) : attNamesFromMime,
                        hasBinaryDoc: docFlagObj.hasBinaryDoc || mAtts.length > 0,
                        bodyHtml,
                        attachments: mAtts
                    };
                });

                this.meta.customFolders.forEach(cf => {
                    const gid = cf.gmailLabelIds?.[email];
                    if (gid && gid !== '__pending__' && allLabels.has(gid) && !this.isFolderLabelSuppressed(ck, cf.id)) {
                        const set = new Set(this.meta.threadFolders[ck] || []);
                        set.add(cf.id);
                        this.meta.threadFolders[ck] = [...set];
                    }
                });

                const last = parsedMsgs[parsedMsgs.length - 1];
                let labelArr = [...allLabels];
                const hasAttIndexed = Boolean(this.attachmentIdsByAcc[email]?.has(raw.id));
                const resolvedHistId = String(stubHistoryId || raw.historyId || maxMsgHistoryId || cached?.historyId || '');

                // Prevent in-flight metadata/full fetches from reverting a conversation that was just opened or marked read/unread
                if (!this._optimisticReadState) this._optimisticReadState = new Map();
                const optRead = this._optimisticReadState.get(ck);
                let resolvedUnread = labelArr.includes('UNREAD');
                if (optRead) {
                    const sameLatestMsg = !optRead.lastMsgId || !last?.id || optRead.lastMsgId === last.id;
                    if (Date.now() < optRead.until && (sameLatestMsg || this.activeKey === ck)) {
                        resolvedUnread = optRead.unread;
                    } else if (Date.now() >= optRead.until) {
                        this._optimisticReadState.delete(ck);
                    }
                }
                if (this.activeKey === ck) {
                    resolvedUnread = false;
                }
                if (!resolvedUnread) {
                    labelArr = labelArr.filter(l => l !== 'UNREAD');
                    parsedMsgs.forEach(pm => {
                        pm.labelIds = (pm.labelIds || []).filter(l => l !== 'UNREAD');
                    });
                } else if (!labelArr.includes('UNREAD')) {
                    labelArr.push('UNREAD');
                }

                const sameMessageIds = Boolean(
                    cached?.fullLoaded &&
                    cached.schemaV === 2 &&
                    cached.messages?.length === parsedMsgs.length &&
                    cached.messages.every((cm, idx) => cm.id === parsedMsgs[idx]?.id && !parsedMsgs[idx]?.isDraft)
                );

                // Preserve already-parsed full message bodies & attachments on existing messages when a new reply/forward is appended during metadata polls
                const cachedFullMsgMap = new Map();
                if (format === 'metadata' && cached?.messages?.length) {
                    cached.messages.forEach(cm => {
                        if (cm?.id && !cm.isDraft && !cm.isOptimistic && (cm.attachments?.length > 0 || cached.fullLoaded)) {
                            cachedFullMsgMap.set(cm.id, cm);
                        }
                    });
                }

                const mergedMessages = format === 'metadata'
                    ? (sameMessageIds
                        ? cached.messages.map((cm, idx) => ({
                            ...cm,
                            isDraft: parsedMsgs[idx]?.isDraft ?? cm.isDraft ?? false,
                            labelIds: parsedMsgs[idx]?.labelIds || cm.labelIds || [],
                            snippet: parsedMsgs[idx]?.snippet || cm.snippet
                        }))
                        : parsedMsgs.map(pm => {
                            const prevCm = !pm.isDraft ? cachedFullMsgMap.get(pm.id) : null;
                            if (!prevCm) return pm;
                            return {
                                ...pm,
                                bodyHtml: prevCm.bodyHtml || pm.bodyHtml,
                                plainBodyText: prevCm.plainBodyText || pm.plainBodyText,
                                attachments: Array.isArray(prevCm.attachments) ? prevCm.attachments : pm.attachments,
                                attNames: prevCm.attNames?.length ? prevCm.attNames : pm.attNames,
                                hasBinaryDoc: Boolean(prevCm.hasBinaryDoc || pm.hasBinaryDoc)
                            };
                        }))
                    : parsedMsgs;

                // Preserve any previously stitched companion messages (e.g. split Sent initiating mail + Inbox reply) across refreshes
                if (cached?._stitchedCompanion && Array.isArray(cached.messages)) {
                    const presentIds = new Set(mergedMessages.map(mm => mm.id));
                    cached.messages.forEach(cm => {
                        if (cm?.id && !cm.isDraft && !cm.isOptimistic && !presentIds.has(cm.id)) {
                            mergedMessages.push(cm);
                            presentIds.add(cm.id);
                        }
                    });
                }

                // Always keep messages ordered chronologically: initiating message FIRST (index 0), then step-by-step!
                mergedMessages.sort((a, b) => Number(a.internalDate || 0) - Number(b.internalDate || 0));
                const firstChrono = mergedMessages[0] || parsedMsgs[0] || last;
                const lastChrono = mergedMessages[mergedMessages.length - 1] || last;

                const mergedAllAtts = allAtts.length
                    ? allAtts
                    : mergedMessages.flatMap(mm => Array.isArray(mm.attachments) ? mm.attachments : []);
                const anyMsgHasBinaryAtt = mergedMessages.some(mm => Boolean(mm.hasBinaryDoc || (mm.attachments && mm.attachments.some(a => !a.usedInline))));
                const hasLinkedOriginAtts = Boolean(this.meta?.forwardedOrigins?.[ck]);

                const threadObj = {
                    compositeKey: ck,
                    id: raw.id,
                    accountEmail: email,
                    subject: (firstChrono.subject || lastChrono.subject || '').trim() || '(No Subject)',
                    snippet: lastChrono.snippet || '',
                    unread: resolvedUnread,
                    starred: labelArr.includes('STARRED'),
                    important: labelArr.includes('IMPORTANT'),
                    isDraft: labelArr.includes('DRAFT'),
                    inTrash: labelArr.includes('TRASH'),
                    inSpam: labelArr.includes('SPAM'),
                    labelIds: labelArr,
                    category: this.detectThreadCategory(labelArr, ck),
                    hasAttachment: format === 'full'
                        ? (mergedAllAtts.some(a => !a.usedInline) || anyMsgHasBinaryAtt || hasLinkedOriginAtts)
                        : (mergedAllAtts.length > 0 || anyMsgHasBinaryAtt || hasLinkedOriginAtts || (cached?.fullLoaded ? Boolean(cached.attachments?.length || cached.hasAttachment) : (hasAttIndexed || cached?.hasAttachment || false))),
                    firstDate: firstChrono.internalDate,
                    lastDate: lastChrono.internalDate,
                    timeShort: formatInboxDateTime(lastChrono.internalDate),
                    historyId: resolvedHistId,
                    messages: mergedMessages,
                    _stitchedCompanion: Boolean(cached?._stitchedCompanion),
                    attachments: mergedAllAtts.length ? mergedAllAtts : (sameMessageIds ? (cached?.attachments || []) : []),
                    fullLoaded: format === 'full' || sameMessageIds,
                    schemaV: (format === 'full' || sameMessageIds) ? 2 : 1,
                    _fullVerifiedAt: format === 'full' ? Date.now() : (sameMessageIds ? (cached?._fullVerifiedAt || 0) : 0),
                    _archivedLocally: Boolean(cached?._archivedLocally && !labelArr.includes('INBOX') && !labelArr.includes('TRASH') && !labelArr.includes('SPAM'))
                };
                this.threadCache.set(ck, threadObj);

                // Keep in-memory list & cached views synchronized when background prewarm upgrades a thread
                const listIdx = this.threads.findIndex(x => x.compositeKey === ck);
                if (listIdx >= 0) {
                    const prevListObj = this.threads[listIdx];
                    if (prevListObj._searchScore !== undefined) {
                        threadObj._searchScore = prevListObj._searchScore;
                        threadObj._searchSnippet = prevListObj._searchSnippet;
                        threadObj._searchMatchedMsgIds = prevListObj._searchMatchedMsgIds;
                        threadObj._searchMatchedAttName = prevListObj._searchMatchedAttName;
                        threadObj._searchInsideAttOnly = prevListObj._searchInsideAttOnly;
                    }
                    this.threads[listIdx] = threadObj;
                }
                this.viewMap.forEach((arr) => {
                    const vIdx = arr.findIndex(x => x.compositeKey === ck);
                    if (vIdx >= 0) arr[vIdx] = threadObj;
                });

                this.harvestContactsFromThread(threadObj);
                return threadObj;
            },

            async fetchThreadsBatchMetadata(email, threadIds, forceRefresh = false, stubHistoryMap = null) {
                if (!threadIds.length) return [];
                const acc = this.accounts.find(a => a.email === email);
                if (!acc) return [];

                const results = [];
                const toFetch = [];
                for (const tid of threadIds) {
                    const cached = this.threadCache.get(`${email}::${tid}`);
                    const stubHist = stubHistoryMap?.get?.(tid) || '';
                    // Smart historyId Delta Hit: even on manual Refresh, if Gmail's historyId on the thread stub matches our cached thread, 0 bytes need re-fetching!
                    const unchangedOnServer = Boolean(cached && cached.historyId && stubHist && String(cached.historyId) === String(stubHist));
                    if (cached && (!forceRefresh || unchangedOnServer)) {
                        results.push(cached);
                    } else {
                        toFetch.push(tid);
                    }
                }
                if (!toFetch.length) return results;

                const metaQuery = 'format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Bcc&metadataHeaders=Reply-To&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References';

                const chunks = [];
                for (let i = 0; i < toFetch.length; i += 80) {
                    chunks.push(toFetch.slice(i, i + 80));
                }

                await batchRun(chunks, 4, async (chunkIds) => {
                    const boundary = `pm_batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
                    const bodyParts = chunkIds.map((tid, idx) =>
                        [
                            `--${boundary}`,
                            'Content-Type: application/http',
                            `Content-ID: <item${idx}>`,
                            '',
                            `GET /gmail/v1/users/me/threads/${tid}?${metaQuery}`,
                            ''
                        ].join('\r\n')
                    ).join('\r\n') + `\r\n--${boundary}--`;

                    const missingInChunk = new Set(chunkIds);
                    try {
                        const res = await fetch('https://www.googleapis.com/batch/gmail/v1', {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${acc.accessToken}`,
                                'Content-Type': `multipart/mixed; boundary=${boundary}`
                            },
                            body: bodyParts
                        });
                        if (res.ok) {
                            const ct = res.headers.get('content-type') || '';
                            const bMatch = ct.match(/boundary=([^;]+)/i);
                            const respBoundary = bMatch ? bMatch[1].replace(/^"|"$/g, '').trim() : '';
                            const rawText = await res.text();
                            if (respBoundary && rawText.includes(`--${respBoundary}`)) {
                                const parts = rawText.split(`--${respBoundary}`);
                                for (const part of parts) {
                                    const jsonStart = part.indexOf('{');
                                    const jsonEnd = part.lastIndexOf('}');
                                    if (jsonStart !== -1 && jsonEnd > jsonStart) {
                                        try {
                                            const obj = JSON.parse(part.slice(jsonStart, jsonEnd + 1));
                                            if (obj?.id && obj?.messages) {
                                                const stubH = stubHistoryMap?.get?.(obj.id) || '';
                                                const th = this.normalizeRawThreadObject(email, obj, 'metadata', stubH);
                                                if (th) {
                                                    results.push(th);
                                                    missingInChunk.delete(obj.id);
                                                }
                                            }
                                        } catch (_) {}
                                    }
                                }
                            }
                        }
                    } catch (_) {}

                    if (missingInChunk.size > 0) {
                        const fallbackFetched = await batchRun([...missingInChunk], 16, (tid) =>
                            this.fetchThreadSummary(email, tid, 'metadata', true, stubHistoryMap?.get?.(tid) || '').catch(() => null)
                        );
                        fallbackFetched.filter(Boolean).forEach(th => results.push(th));
                    }
                });

                return results;
            },

            async fetchThreadSummary(email, threadId, format = 'metadata', forceRefresh = false, stubHistoryId = '') {
                const ck = `${email}::${threadId}`;
                const cached = this.threadCache.get(ck);
                if (!forceRefresh && cached && (format === 'metadata' || (cached.fullLoaded && cached.schemaV === 2 && !cached._hasDeferredMedia))) {
                    return cached;
                }

                // In-flight Promise deduplication: hover/pointerdown prefetch + openThread click share ONE single network request!
                if (!this._inFlightFullFetches) this._inFlightFullFetches = new Map();
                const inFlightKey = `${format}::${ck}`;
                if (!forceRefresh && this._inFlightFullFetches.has(inFlightKey)) {
                    return this._inFlightFullFetches.get(inFlightKey);
                }

                const runPromise = (async () => {
                    const qParams = format === 'metadata'
                        ? '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Bcc&metadataHeaders=Reply-To&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References'
                        : '?format=full';
                    const raw = await this.gmailReq(email, `/threads/${threadId}${qParams}`);
                    const msgs = raw.messages || [];
                    if (!msgs.length) return null;

                    let deferredItems = [];
                    if (format === 'full') {
                        const urgentItems = [];
                        msgs.forEach((m, idx) => {
                            const isExpanded = (idx === msgs.length - 1) || Boolean(m.labelIds?.includes('DRAFT'));
                            const { urgent, deferred } = this.collectMessageMimePartRequests(m, isExpanded);
                            urgentItems.push(...urgent);
                            deferredItems.push(...deferred);
                        });
                        if (urgentItems.length) {
                            await this.fetchMessageAttachmentPartsFast(email, urgentItems);
                        }
                    }

                    const normalized = this.normalizeRawThreadObject(email, raw, format, stubHistoryId || cached?.historyId || '');
                    if (normalized && deferredItems.length > 0) {
                        normalized._hasDeferredMedia = true;
                        // Stage 2: Hydrate inline CID screenshots/icons in the background without blocking conversation render or aborting task focus!
                        this.fetchMessageAttachmentPartsFast(email, deferredItems).then(() => {
                            const upgraded = this.normalizeRawThreadObject(email, raw, 'full', normalized.historyId);
                            if (upgraded) {
                                upgraded._hasDeferredMedia = false;
                                upgraded.unread = normalized.unread;
                                this.replaceThreadEverywhere(upgraded);
                                if (this.activeKey === ck) {
                                    const rs = document.getElementById('readerScroll');
                                    const keepTop = rs ? rs.scrollTop : 0;
                                    this.renderReader();
                                    if (this._pendingFocusLock && this._pendingFocusLock.ck === ck && Date.now() < this._pendingFocusLock.until) {
                                        this.scrollReaderToTargetMessage(ck, this._pendingFocusLock.msgId, false);
                                    } else if (rs) {
                                        rs.scrollTop = keepTop;
                                    }
                                    FastDB.set('activeThreadFull_v1', upgraded);
                                    this.schedulePersistFastCache();
                                }
                            }
                        }).catch(() => {});
                    }
                    return normalized;
                })();

                this._inFlightFullFetches.set(inFlightKey, runPromise);
                try {
                    return await runPromise;
                } finally {
                    if (this._inFlightFullFetches.get(inFlightKey) === runPromise) {
                        this._inFlightFullFetches.delete(inFlightKey);
                    }
                }
            },

            buildThreadListParams(email) {
                if (this.searchQuery) {
                    const spamTrashParam = this.searchIncludeSpamTrash ? '&includeSpamTrash=true' : '';
                    return `q=${encodeURIComponent(this.searchQuery)}${spamTrashParam}`;
                }
                const customF = this.meta.customFolders.find(f => f.id === this.currentFolder);
                if (customF) {
                    const gid = customF.gmailLabelIds?.[email];
                    if (gid) return `labelIds=${encodeURIComponent(gid)}`;
                    return `q=${encodeURIComponent(`label:${customF.name.includes(' ') ? `"${customF.name}"` : customF.name}`)}`;
                }
                if (this.currentFolder === 'archived') {
                    return `q=${encodeURIComponent('-in:inbox -in:trash -in:spam -in:drafts -in:chats -in:snoozed')}`;
                }
                if (this.currentFolder === 'allmail') {
                    return `q=${encodeURIComponent('-in:trash -in:spam')}`;
                }
                const sys = SYSTEM_FOLDERS.find(s => s.id === this.currentFolder);
                const labelParams = [];
                if (sys?.labelMatch) labelParams.push(`labelIds=${encodeURIComponent(sys.labelMatch)}`);
                if (this.currentFolder === 'inbox' && this.currentCategory !== 'ALL') {
                    const catMeta = CATEGORIES.find(c => c.id === this.currentCategory);
                    if (catMeta?.gmailLabel) labelParams.push(`labelIds=${encodeURIComponent(catMeta.gmailLabel)}`);
                }
                if (labelParams.length) return labelParams.join('&');
                return `q=${encodeURIComponent(sys?.q || 'in:inbox')}`;
            },

            stopPagination() {
                this.loadReqId++;
                this.isPaginating = false;
                document.getElementById('listLoadingBar')?.classList.add('hidden');
                document.getElementById('streamStatusChip')?.classList.add('hidden');
                document.getElementById('paginationFooter')?.classList.add('hidden');
            },

            onThreadListScroll(el) {
                if (!el) return;
                if (el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
                    const visibleTotal = this.getVisibleThreads().length;
                    if (this.renderLimit < visibleTotal) {
                        this.renderLimit += 80;
                        this.renderThreadList();
                    } else if (!this.searchQuery && !this.isPaginating && !this.loadingMorePage) {
                        const viewKey = this.getViewCacheKey();
                        const tokens = this.nextPageTokens[viewKey];
                        if (tokens && Object.values(tokens).some(tok => Boolean(tok))) {
                            this.loadNextMailboxPage(viewKey);
                        }
                    }
                }
            },

            async loadNextMailboxPage(viewKey) {
                if (this.loadingMorePage || this.isPaginating) return;
                const tokens = this.nextPageTokens[viewKey];
                if (!tokens) return;
                const activeAccs = this.getTargetAccounts().filter(a => Boolean(tokens[a.email]));
                if (!activeAccs.length) return;

                this.loadingMorePage = true;
                const pagFooter = document.getElementById('paginationFooter');
                const pagFooterText = document.getElementById('paginationFooterText');
                if (pagFooter && pagFooterText) {
                    pagFooterText.textContent = 'Loading older conversations…';
                    pagFooter.classList.remove('hidden');
                }

                try {
                    const collected = new Map(this.threads.map(t => [t.compositeKey, t]));
                    await Promise.all(activeAccs.map(async (acc) => {
                        const tok = tokens[acc.email];
                        if (!tok) return;
                        try {
                            const listParams = this.buildThreadListParams(acc.email);
                            const res = await this.gmailReq(acc.email, `/threads?maxResults=120&${listParams}&pageToken=${encodeURIComponent(tok)}`);
                            tokens[acc.email] = res.nextPageToken || null;
                            const ids = (res.threads || []).map(x => x.id);
                            const fetched = await this.fetchThreadsBatchMetadata(acc.email, ids, false);
                            fetched.forEach(th => {
                                if (this.currentFolder === 'archived' && !this.isThreadArchived(th)) return;
                                collected.set(th.compositeKey, th);
                            });
                        } catch (_) {
                            tokens[acc.email] = null;
                        }
                    }));
                    if (this.getViewCacheKey() === viewKey) {
                        const merged = [...collected.values()].sort((a, b) => b.lastDate - a.lastDate);
                        this.threads = merged;
                        this.viewMap.set(viewKey, merged);
                        this.folderCache.set(viewKey, merged.map(x => x.compositeKey));
                        this.renderLimit += 80;
                        this.renderThreadList();
                        this.schedulePersistFastCache();
                    }
                } finally {
                    this.loadingMorePage = false;
                    pagFooter?.classList.add('hidden');
                }
            },

            prefetchThreadOnHover(ck, immediate = false) {
                this.cancelHoverPrefetch();
                const t = this.threadCache.get(ck);
                if (!t || (t.fullLoaded && t.schemaV === 2)) return;
                if (immediate) {
                    this.fetchThreadSummary(t.accountEmail, t.id, 'full').catch(() => {});
                    return;
                }
                this.hoverTimer = setTimeout(() => {
                    this.fetchThreadSummary(t.accountEmail, t.id, 'full').catch(() => {});
                }, 55);
            },

            schedulePrewarmTopThreads() {
                if (this._prewarmTimer) clearTimeout(this._prewarmTimer);
                const gen = ++this._prewarmGen || (this._prewarmGen = 1);
                this._prewarmTimer = setTimeout(() => {
                    const runWarm = async () => {
                        if (this._prewarmGen !== gen || !this.accounts.length) return;
                        await this.waitForUserPriorityClear();
                        if (this._prewarmGen !== gen) return;
                        const vis = this.getVisibleThreads();
                        // Also prewarm open Work Task linked threads so clicking any task opens in 0ms!
                        const taskSpecs = (this.meta.tasks || [])
                            .filter(tk => !tk.done && tk.threadKey && tk.threadKey.includes('::'))
                            .map(tk => {
                                const existing = this.threadCache.get(tk.threadKey);
                                if (existing) return existing;
                                const sep = tk.threadKey.indexOf('::');
                                const accEmail = tk.threadKey.slice(0, sep);
                                const tid = tk.threadKey.slice(sep + 2);
                                if (!this.accounts.some(a => a.email === accEmail) || !tid) return null;
                                return { compositeKey: tk.threadKey, accountEmail: accEmail, id: tid, fullLoaded: false, schemaV: 0 };
                            })
                            .filter(Boolean);
                        const candidates = [
                            ...taskSpecs.slice(0, 6),
                            ...vis.slice(0, 15).filter(t => t.unread),
                            ...vis.slice(0, 10)
                        ].filter((t, idx, arr) =>
                            t && (!t.fullLoaded || t.schemaV !== 2) && arr.findIndex(x => x.compositeKey === t.compositeKey) === idx
                        ).slice(0, 12);
                        if (!candidates.length) return;
                        await batchRun(candidates, 2, async (t) => {
                            if (this._prewarmGen !== gen) return;
                            await this.waitForUserPriorityClear();
                            if (this._prewarmGen !== gen) return;
                            await this.fetchThreadSummary(t.accountEmail, t.id, 'full').catch(() => {});
                        });
                        this.schedulePersistFastCache();
                    };
                    if (window.requestIdleCallback) window.requestIdleCallback(() => runWarm(), { timeout: 1200 });
                    else runWarm();
                }, 220);
            },

            cancelHoverPrefetch() {
                if (this.hoverTimer) { clearTimeout(this.hoverTimer); this.hoverTimer = null; }
            },

            saveQuickSnapshot(viewKey, threadsArr) {
                if (this._snapTimer) clearTimeout(this._snapTimer);
                const slice = (threadsArr || []).slice(0, 20);
                this._snapTimer = setTimeout(() => {
                    const writeSnap = () => {
                        try {
                            const snap = JSON.parse(localStorage.getItem('pm_quick_snap_v1') || '{}');
                            delete snap[viewKey];
                            snap[viewKey] = slice.map(t => ({
                                ...t,
                                fullLoaded: false,
                                attachments: [],
                                messages: (t.messages || []).slice(-1).map(m => ({ ...m, plainBodyText: '', bodyHtml: `<p>${esc(m.snippet || '')}</p>`, attachments: [] }))
                            }));
                            const keys = Object.keys(snap);
                            while (keys.length > 4) {
                                delete snap[keys.shift()];
                            }
                            safeSetLocalStorage('pm_quick_snap_v1', JSON.stringify(snap));
                        } catch (_) {}
                    };
                    if (window.requestIdleCallback) window.requestIdleCallback(writeSnap, { timeout: 2000 });
                    else writeSnap();
                }, 400);
            },

            getSearchTargetAccounts() {
                if (this.searchQuery) {
                    if (Array.isArray(this.activeSearchAccounts) && this.activeSearchAccounts.length > 0) {
                        if (this.activeSearchAccounts.includes('ALL')) {
                            return this.accounts;
                        }
                        const allowed = new Set(this.activeSearchAccounts.map(e => String(e || '').toLowerCase()));
                        const picked = this.accounts.filter(a => allowed.has((a.email || '').toLowerCase()));
                        if (picked.length > 0) return picked;
                    }
                    return this.getTargetAccounts();
                }
                return this.getTargetAccounts();
            },

            buildCompiledSearchQueriesForAccount(ast, email, useExact) {
                let locClause = '';
                let includeSpamTrash = false;

                if (ast.hasExplicitLocation) {
                    includeSpamTrash = ast.explicitSpamOrTrash;
                } else if (this.searchScopeMode === 'anywhere') {
                    locClause = '';
                    includeSpamTrash = true;
                } else if (this.searchScopeMode === 'nospamtrash') {
                    locClause = '-in:spam -in:trash';
                    includeSpamTrash = false;
                } else if (this.searchScopeMode === 'folder') {
                    const customF = this.meta.customFolders.find(f => f.id === this.currentFolder);
                    if (customF) {
                        locClause = customF.name.includes(' ') ? `label:"${customF.name}"` : `label:${customF.name}`;
                    } else {
                        const sys = SYSTEM_FOLDERS.find(s => s.id === this.currentFolder);
                        locClause = sys?.q || 'in:inbox';
                        if (this.currentFolder === 'trash' || this.currentFolder === 'spam') includeSpamTrash = true;
                    }
                }

                const qParts = [];
                if (locClause) qParts.push(locClause);

                if (ast.tokens?.length) {
                    ast.tokens.forEach(tk => {
                        if (tk.kind === 'or') {
                            qParts.push('OR');
                        } else if (tk.kind === 'neg') {
                            qParts.push(tk.val.includes(' ') ? `-"${tk.val.replace(/"/g, '')}"` : `-${tk.val}`);
                        } else if (tk.kind === 'op') {
                            const op = tk.op;
                            if (op.opName === 'in' && op.cleanVal.toLowerCase() === 'anywhere' && !op.isNeg) {
                                includeSpamTrash = true;
                            } else if (op.opName === 'subject' && !op.isNeg && useExact && op.cleanVal) {
                                const subWords = op.cleanVal.match(/"[^"]+"|\S+/g) || [op.cleanVal];
                                const wrapped = subWords.map(w => /^".*"$/.test(w) || w === 'OR' ? w : `"${w.replace(/"/g, '')}"`).join(' ');
                                qParts.push(`subject:(${wrapped})`);
                            } else {
                                qParts.push(op.rawToken);
                            }
                        } else if (tk.kind === 'phrase') {
                            qParts.push(`"${tk.val.replace(/"/g, '')}"`);
                        } else if (tk.kind === 'word') {
                            const safeW = tk.val.replace(/"/g, '');
                            qParts.push(useExact ? `"${safeW}"` : safeW);
                        }
                    });
                }

                const primaryQuery = qParts.join(' ').replace(/\bOR\s+$/i, '').replace(/^\s*OR\b/i, '').trim();

                let headerBoostQuery = '';
                const boostTerms = [...ast.quotedPhrases, ...ast.plainWords].map(x => x.replace(/"/g, '').trim()).filter(Boolean);
                if (boostTerms.length > 0 && boostTerms.length <= 4 && !ast.operators.length) {
                    const phraseJoined = boostTerms.map(w => useExact ? `"${w}"` : w).join(' ');
                    const firstW = useExact ? `"${boostTerms[0]}"` : boostTerms[0];
                    const boostClauses = [
                        `subject:(${phraseJoined})`,
                        boostTerms.length === 1 ? `from:(${firstW})` : `(from:(${firstW}) ${phraseJoined})`,
                        boostTerms.length === 1 ? `to:(${firstW})` : `(to:(${firstW}) ${phraseJoined})`,
                        `filename:(${firstW})`
                    ];

                    const fullNeedle = boostTerms.join(' ').toLowerCase();
                    const selfLow = String(email || '').toLowerCase();
                    const matchedContactEmails = this.getUnifiedContacts(email)
                        .filter(c => (c.email || '').toLowerCase() !== selfLow && ((c.name || '').toLowerCase().includes(fullNeedle) || boostTerms.every(bt => (c.name || '').toLowerCase().includes(bt.toLowerCase()))))
                        .slice(0, 4)
                        .map(c => c.email);
                    matchedContactEmails.forEach(em => {
                        boostClauses.push(`from:${em}`, `to:${em}`);
                    });

                    const negSuffix = ast.excludedTerms.map(ex => ex.includes(' ') ? `-"${ex}"` : `-${ex}`).join(' ');
                    headerBoostQuery = [locClause, `(${boostClauses.join(' OR ')})`, negSuffix].filter(Boolean).join(' ').trim();
                }

                let recentNewestQuery = '';
                const hasDateConstraint = ast.operators.some(o => ['newer_than', 'older_than', 'after', 'before', 'newer', 'older'].includes(o.opName));
                if (primaryQuery && !hasDateConstraint) {
                    recentNewestQuery = `${primaryQuery} newer_than:60d`.trim();
                }

                return { primaryQuery, recentNewestQuery, headerBoostQuery, includeSpamTrash };
            },

            async fetchThreadsSearchBodiesBatch(email, threadIds) {
                if (!threadIds.length) return;
                const acc = this.accounts.find(a => a.email === email);
                if (!acc) return;

                const needIds = threadIds.filter(tid => {
                    const cached = this.threadCache.get(`${email}::${tid}`);
                    return !cached || (!cached.fullLoaded && !cached._searchBodyHydrated);
                });
                if (!needIds.length) return;

                await batchRun(needIds, 10, async (tid) => {
                    try {
                        const raw = await this.gmailReq(email, `/threads/${tid}?format=full`);
                        if (raw?.id) await this.enrichThreadWithRawSearchPayload(email, raw);
                    } catch (_) {}
                });
            },

            async enrichThreadWithRawSearchPayload(email, rawThread) {
                const ck = `${email}::${rawThread.id}`;
                let th = this.threadCache.get(ck);
                if (!th) {
                    th = this.normalizeRawThreadObject(email, rawThread, 'metadata');
                }
                if (!th) return null;

                const rawMsgs = rawThread.messages || [];
                const largeBodyParts = [];
                rawMsgs.forEach(rm => {
                    function findLargeTextBody(p) {
                        if (!p) return;
                        const mime = (p.mimeType || '').toLowerCase();
                        if (!p.filename && (mime === 'text/plain' || mime === 'text/html') && !p.body?.data && p.body?.attachmentId) {
                            largeBodyParts.push({ msgId: rm.id, part: p });
                        }
                        if (p.parts?.length) p.parts.forEach(findLargeTextBody);
                    }
                    findLargeTextBody(rm?.payload);
                });
                if (largeBodyParts.length > 0) {
                    await batchRun(largeBodyParts, 6, async ({ msgId, part }) => {
                        try {
                            const attRes = await this.gmailReq(email, `/messages/${msgId}/attachments/${part.body.attachmentId}`);
                            if (attRes?.data) part.body.data = attRes.data;
                        } catch (_) {}
                    });
                }

                let anyDoc = false;
                const allAttNames = new Set();

                th.messages.forEach((m, idx) => {
                    const rm = rawMsgs.find(x => x.id === m.id) || rawMsgs[idx];
                    if (!rm?.payload) return;
                    const names = [];
                    const docFlag = { hasBinaryDoc: false };
                    const visibleTxt = extractSearchablePayloadText(rm.payload, names, docFlag);
                    m.plainBodyText = visibleTxt || m.snippet || '';
                    m.attNames = names;
                    if (docFlag.hasBinaryDoc) anyDoc = true;
                    names.forEach(n => allAttNames.add(n));
                });

                if (allAttNames.size > 0) th.hasAttachment = true;
                th._hasBinaryDoc = anyDoc;
                th._allAttNames = [...allAttNames];
                th._searchBodyHydrated = true;
                this.threadCache.set(ck, th);
                return th;
            },

            threadSatisfiesSingleOperator(t, op, senderText, recipText, subjectText, attText, useExact) {
                const v = (op.cleanVal || '').trim();
                const vLow = v.toLowerCase();
                const lbls = t.labelIds || [];
                let matched = true;

                if (op.opName === 'from') {
                    const alts = v.split(/\s+OR\s+/i).map(s => s.replace(/^"+|"+$/g, '').trim()).filter(Boolean);
                    matched = alts.some(a => hasTermMatch(senderText, a, false));
                } else if (['to', 'cc', 'bcc'].includes(op.opName)) {
                    const alts = v.split(/\s+OR\s+/i).map(s => s.replace(/^"+|"+$/g, '').trim()).filter(Boolean);
                    matched = alts.some(a => hasTermMatch(recipText, a, false));
                } else if (op.opName === 'subject') {
                    const words = v.split(/\s+OR\s+|\s+/i).map(s => s.replace(/^"+|"+$/g, '').trim()).filter(Boolean);
                    matched = v.includes(' OR ')
                        ? words.some(w => hasTermMatch(subjectText, w, useExact))
                        : words.every(w => hasTermMatch(subjectText, w, useExact));
                } else if (op.opName === 'filename') {
                    matched = hasTermMatch(attText, v, false) || Boolean(t._fromPrimaryGmailSearch && t.hasAttachment);
                } else if (op.opName === 'is') {
                    if (vLow === 'unread') matched = Boolean(t.unread);
                    else if (vLow === 'read') matched = !t.unread;
                    else if (vLow === 'starred') matched = Boolean(t.starred || lbls.includes('STARRED'));
                    else if (vLow === 'important') matched = Boolean(t.important || lbls.includes('IMPORTANT'));
                    else if (vLow === 'draft' || vLow === 'drafts') matched = Boolean(t.isDraft || lbls.includes('DRAFT'));
                    else if (vLow === 'sent') matched = this.threadHasSentMessage(t);
                } else if (op.opName === 'has') {
                    if (vLow === 'attachment') matched = Boolean(t.hasAttachment || attText.length > 0);
                    else if (vLow === 'userlabels') matched = this.getThreadCustomFolderIds(t).length > 0;
                    else if (vLow === 'nouserlabels') matched = this.getThreadCustomFolderIds(t).length === 0;
                } else if (op.opName === 'in') {
                    if (vLow === 'inbox') matched = lbls.includes('INBOX');
                    else if (vLow === 'sent') matched = this.threadHasSentMessage(t);
                    else if (vLow === 'draft' || vLow === 'drafts') matched = Boolean(t.isDraft || lbls.includes('DRAFT'));
                    else if (vLow === 'trash') matched = Boolean(t.inTrash || lbls.includes('TRASH'));
                    else if (vLow === 'spam') matched = Boolean(t.inSpam || lbls.includes('SPAM'));
                    else if (vLow === 'starred') matched = Boolean(t.starred || lbls.includes('STARRED'));
                    else if (vLow === 'important') matched = Boolean(t.important || lbls.includes('IMPORTANT'));
                    else if (vLow === 'archive' || vLow === 'archived') matched = this.isThreadArchived(t);
                    else if (vLow === 'anywhere') matched = true;
                } else if (op.opName === 'label') {
                    const folderNames = this.getThreadCustomFolderIds(t)
                        .map(fid => this.meta.customFolders.find(cf => cf.id === fid)?.name?.toLowerCase())
                        .filter(Boolean);
                    matched = folderNames.includes(vLow) || lbls.some(l => l.toLowerCase() === vLow);
                } else if (op.opName === 'category') {
                    matched = (t.category || '').toLowerCase() === vLow || (vLow === 'personal' && t.category === 'PRIMARY');
                } else if (op.opName === 'newer_than' || op.opName === 'older_than') {
                    const dm = vLow.match(/^(\d+)\s*([dmy])$/);
                    if (dm) {
                        const mult = dm[2] === 'y' ? 365 : (dm[2] === 'm' ? 30 : 1);
                        const cutoff = Date.now() - Number(dm[1]) * mult * 86400000;
                        matched = op.opName === 'newer_than' ? (t.lastDate >= cutoff) : (t.lastDate < cutoff);
                    }
                } else if (op.opName === 'after' || op.opName === 'newer') {
                    const ts = Date.parse(v.replace(/\//g, '-'));
                    if (!isNaN(ts)) matched = t.lastDate >= ts;
                } else if (op.opName === 'before' || op.opName === 'older') {
                    const ts = Date.parse(v.replace(/\//g, '-'));
                    if (!isNaN(ts)) matched = t.lastDate < (ts + 86400000);
                } else if (op.opName === 'larger' || op.opName === 'smaller' || op.opName === 'size') {
                    matched = Boolean(t._fromPrimaryGmailSearch);
                }

                return op.isNeg ? !matched : matched;
            },

            evaluateAndScoreThreadForSearch(t, ast, useExact) {
                if (!t) return { valid: false, score: 0 };

                const msgs = t.messages || [];
                const subjectText = `${t.subject || ''} ${msgs.map(m => m.subject || '').join(' ')}`.trim();

                const senderParts = [];
                const recipParts = [];
                msgs.forEach(m => {
                    const sInfo = this.resolveContactDetails?.(m.senderEmail || '', m.senderName || '');
                    senderParts.push(m.senderName || '', m.senderEmail || '', sInfo?.name || '', sInfo?.company || '');
                    const rawR = `${m.to || ''}, ${m.cc || ''}, ${m.bcc || ''}`;
                    recipParts.push(rawR);
                    extractEmailsFromHeader(rawR).forEach(r => {
                        const rInfo = this.resolveContactDetails?.(r.email, r.name);
                        if (rInfo?.name) recipParts.push(rInfo.name);
                    });
                });
                const senderText = senderParts.join(' ');
                const recipText = recipParts.join(' ');

                // Guarantee t.lastDate always reflects the newest message's exact internalDate for 100% accurate Newest-first ranking
                if (msgs.length > 0) {
                    const maxMsgDate = msgs.reduce((mx, m) => Math.max(mx, Number(m.internalDate || 0)), Number(t.lastDate || 0));
                    if (maxMsgDate > 0) t.lastDate = maxMsgDate;
                }

                const folderLabelsText = (this.getThreadCustomFolderIds?.(t) || [])
                    .map(fid => this.meta?.customFolders?.find(cf => cf.id === fid)?.name || '')
                    .filter(Boolean)
                    .join(' ');

                const attNamesArr = [
                    ...(t._allAttNames || []),
                    ...(t.attachments || []).map(a => a.name || ''),
                    ...msgs.flatMap(m => m.attNames || (m.attachments || []).map(a => a.name || ''))
                ].filter(Boolean);
                const attText = attNamesArr.join(' ');
                const msgSearchTexts = msgs.map(m => {
                    if (m.plainBodyText) return `${m.plainBodyText} ${m.snippet || ''}`;
                    if (m.bodyHtml && m.bodyHtml.length > 20) {
                        const stripped = m.bodyHtml.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ');
                        return `${stripped} ${m.snippet || ''}`;
                    }
                    return m.snippet || '';
                });
                const bodyText = msgSearchTexts.join(' \n ');
                const fullVisibleHaystack = `${subjectText} \n ${senderText} \n ${recipText} \n ${attText} \n ${folderLabelsText} \n ${bodyText}`;
                const normPunct = (s) => String(s || '').toLowerCase().replace(/[-_./\\:;()\[\]{}<>,"'`]+/g, ' ').replace(/\s+/g, ' ').trim();
                const normHaystack = normPunct(fullVisibleHaystack);

                const opNegSet = new Set(ast.operators.filter(o => o.isNeg).map(o => o.cleanVal));
                for (const ex of ast.excludedTerms) {
                    if (opNegSet.has(ex)) continue;
                    if (hasTermMatch(fullVisibleHaystack, ex, false)) {
                        return { valid: false, score: 0 };
                    }
                }

                if (ast.operators.length > 0) {
                    const groups = [];
                    ast.operators.forEach(op => {
                        const res = this.threadSatisfiesSingleOperator(t, op, senderText, recipText, subjectText, attText, useExact);
                        if (op.orWithPrev && groups.length > 0) {
                            groups[groups.length - 1].push(res);
                        } else {
                            groups.push([res]);
                        }
                    });
                    const allGroupsPass = groups.every(grp => grp.some(Boolean));
                    if (!allGroupsPass) return { valid: false, score: 0 };
                }

                const contentTerms = [...ast.quotedPhrases, ...ast.plainWords];
                const allowAttachmentBodyMatches = Boolean(this.searchIncludeAttachments);
                let score = 0;
                const matchedMsgIds = new Set();
                let matchedAttName = '';
                let matchedInsideAttachmentOnly = false;

                if (contentTerms.length > 0) {
                    let matchedTermsCount = 0;
                    for (const term of contentTerms) {
                        const isQuoted = ast.quotedPhrases.includes(term);
                        const strictTerm = isQuoted ? true : Boolean(useExact);

                        const inSub = countTermMatches(subjectText, term, strictTerm);
                        const inSubExactBonus = (!strictTerm && countTermMatches(subjectText, term, true) > 0) ? 240 : 0;
                        const inSender = countTermMatches(senderText, term, strictTerm);
                        const inSenderExactBonus = (!strictTerm && countTermMatches(senderText, term, true) > 0) ? 160 : 0;
                        const inAtt = countTermMatches(attText, term, false);
                        const inRecip = countTermMatches(recipText, term, strictTerm);

                        let inBody = 0;
                        let inBodyExact = 0;
                        let inLatestMsg = false;
                        const normTerm = normPunct(term);
                        msgs.forEach((m, mIdx) => {
                            const mTxt = msgSearchTexts[mIdx] || `${m.plainBodyText || ''} ${m.snippet || ''}`;
                            let c = countTermMatches(mTxt, term, strictTerm);
                            if (c === 0 && !strictTerm && normTerm.length >= 2 && normPunct(mTxt).includes(normTerm)) {
                                c = 1;
                            }
                            if (c > 0) {
                                inBody += c;
                                if (!strictTerm && countTermMatches(mTxt, term, true) > 0) inBodyExact++;
                                matchedMsgIds.add(m.id);
                                if (mIdx === msgs.length - 1) inLatestMsg = true;
                            } else if (countTermMatches(`${m.senderName || ''} ${m.senderEmail || ''} ${m.subject || ''}`, term, strictTerm) > 0) {
                                matchedMsgIds.add(m.id);
                            }
                        });

                        if (inAtt > 0 && !matchedAttName) {
                            matchedAttName = attNamesArr.find(n => hasTermMatch(n, term, false)) || '';
                        }

                        const normFallbackHit = (!strictTerm && normTerm.length >= 2 && normHaystack.includes(normTerm)) ? 1 : 0;
                        const termMatchedVisibly = (inSub + inSender + inAtt + inRecip + inBody + normFallbackHit) > 0;
                        if (termMatchedVisibly) {
                            matchedTermsCount++;
                            if (inSub > 0) {
                                score += 620 + inSubExactBonus;
                                const cleanSub = (t.subject || '').trim().toLowerCase();
                                const cleanTerm = term.trim().toLowerCase();
                                if (cleanSub === cleanTerm) score += 260;
                                else if (cleanSub.startsWith(cleanTerm)) score += 140;
                            }
                            if (inSender > 0) score += 480 + inSenderExactBonus;
                            if (inAtt > 0) score += 460;
                            if (inRecip > 0) score += 280;
                            if (inBody > 0 || normFallbackHit > 0) {
                                score += 220 + (inBodyExact > 0 ? 120 : 0) + Math.min(inBody, 5) * 22 + (inLatestMsg ? 65 : 0);
                            }
                        } else if (allowAttachmentBodyMatches && (t._hasBinaryDoc || t.hasAttachment) && t._fromGmailSearch) {
                            matchedTermsCount++;
                            matchedInsideAttachmentOnly = true;
                            score += 130;
                        } else if (!strictTerm && t._fromPrimaryGmailSearch) {
                            // Gmail's live server search index verified this thread matches the query (e.g. stemmed word, MIME entity, or indexed attachment)
                            matchedTermsCount++;
                            if (t.hasAttachment || t._hasBinaryDoc) matchedInsideAttachmentOnly = true;
                            score += 105;
                        }
                    }

                    if (!ast.hasOr && matchedTermsCount < contentTerms.length) {
                        return { valid: false, score: 0 };
                    }
                    if (ast.hasOr && matchedTermsCount === 0 && !(ast.hasOperatorOr && ast.operators.length > 0)) {
                        return { valid: false, score: 0 };
                    }
                    if (contentTerms.length > 1 && matchedTermsCount === contentTerms.length) {
                        score += 320;
                    }
                } else {
                    score += 200;
                }

                const lbls = t.labelIds || [];
                const inSpamOrTrash = t.inTrash || t.inSpam || lbls.includes('TRASH') || lbls.includes('SPAM');
                if (inSpamOrTrash && !ast.explicitSpamOrTrash) {
                    score -= 180;
                } else {
                    if (lbls.includes('INBOX') || lbls.includes('SENT') || this.getThreadCustomFolderIds(t).length > 0) score += 45;
                    if (t.starred || t.important) score += 25;
                }

                const ageDays = Math.max(0, (Date.now() - Number(t.lastDate || 0)) / 86400000);
                score += Math.max(0, 38 - Math.log10(ageDays + 1) * 14);

                const highlightTerms = [
                    ...ast.quotedPhrases,
                    ...(ast.plainWords.length > 1 ? [ast.plainWords.join(' ').trim()] : []),
                    ...ast.positiveTerms
                ].filter(Boolean);
                const chronoMatched = msgs.filter(m => matchedMsgIds.has(m.id));
                const oldestMatchedMsg = chronoMatched[0] || msgs[0] || null;
                const newestMatchedMsg = chronoMatched[chronoMatched.length - 1] || msgs[msgs.length - 1] || null;

                let bestSnippetNewest = t.snippet || '';
                let bestSnippetOldest = oldestMatchedMsg?.snippet || t.snippet || '';
                if (highlightTerms.length > 0) {
                    const getMsgText = (msgObj) => {
                        if (!msgObj) return '';
                        if (msgObj.plainBodyText) return msgObj.plainBodyText;
                        if (msgObj.bodyHtml && msgObj.bodyHtml.length > 20) {
                            return msgObj.bodyHtml.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ');
                        }
                        return msgObj.snippet || '';
                    };
                    const newestSource = getMsgText(newestMatchedMsg) || bodyText || t.snippet || '';
                    const oldestSource = getMsgText(oldestMatchedMsg) || bodyText || oldestMatchedMsg?.snippet || t.snippet || '';
                    bestSnippetNewest = extractAroundMatchSnippet(newestSource, highlightTerms, useExact, newestMatchedMsg?.snippet || t.snippet || '');
                    bestSnippetOldest = extractAroundMatchSnippet(oldestSource, highlightTerms, useExact, oldestMatchedMsg?.snippet || t.snippet || '');
                }

                t.firstDate = Number(msgs[0]?.internalDate || t.firstDate || t.lastDate || 0);
                t._oldestMatchDate = Number(oldestMatchedMsg?.internalDate || t.firstDate || t.lastDate || 0);
                t._newestMatchDate = Number(newestMatchedMsg?.internalDate || t.lastDate || 0);
                t._oldestMatchedMsgId = oldestMatchedMsg?.id || null;
                t._newestMatchedMsgId = newestMatchedMsg?.id || null;
                t._searchScore = Math.round(score);
                t._searchSnippet = bestSnippetNewest;
                t._searchSnippetOldest = bestSnippetOldest;
                t._searchMatchedMsgIds = [...matchedMsgIds];
                t._searchMatchedAttName = matchedAttName;
                t._searchInsideAttOnly = matchedInsideAttachmentOnly;

                return { valid: true, score };
            },

            sortSearchResults(arr) {
                if (this.searchSortBy === 'older') {
                    // Serial ascending order starting from the very oldest matching mail date upward
                    return [...arr].sort((a, b) =>
                        (Number(a._oldestMatchDate || a.firstDate || a.lastDate || 0) - Number(b._oldestMatchDate || b.firstDate || b.lastDate || 0)) ||
                        ((b._searchScore || 0) - (a._searchScore || 0))
                    );
                }
                // Default 'date' (Newest): strict newest-first order with relevance tie-breaking
                return [...arr].sort((a, b) =>
                    (Number(b.lastDate || 0) - Number(a.lastDate || 0)) ||
                    ((b._searchScore || 0) - (a._searchScore || 0))
                );
            },

            async executePrecisionSearch(reqId, viewKey) {
                const statusChip = document.getElementById('streamStatusChip');
                const pagFooter = document.getElementById('paginationFooter');
                const pagFooterText = document.getElementById('paginationFooterText');
                document.getElementById('listLoadingBar')?.classList.remove('hidden');

                const ast = parseSearchQueryAST(this.searchQuery);
                const targetAccs = this.getSearchTargetAccounts();
                this.searchFallbackUsed = false;

                const runPass = async (useExactMode) => {
                    const candidateMap = new Map();
                    const allowedEmails = new Set(targetAccs.map(a => (a.email || '').toLowerCase()));
                    const localPool = [
                        ...this.threadCache.values(),
                        ...Object.values(this.meta.snoozed || {}),
                        ...(this.buildScheduledVirtualThreads ? this.buildScheduledVirtualThreads('ALL') : [])
                    ];

                    localPool.forEach(th => {
                        if (!th || !allowedEmails.has((th.accountEmail || '').toLowerCase())) return;
                        th._fromGmailSearch = false;
                        th._fromPrimaryGmailSearch = false;
                        if (this.searchScopeMode === 'folder') {
                            const customF = this.meta.customFolders.find(f => f.id === this.currentFolder);
                            if (customF) {
                                if (!this.getThreadCustomFolderIds(th).includes(customF.id)) return;
                            } else {
                                const sys = SYSTEM_FOLDERS.find(s => s.id === this.currentFolder);
                                if (this.currentFolder === 'sent') {
                                    if (!this.threadHasSentMessage(th)) return;
                                } else if (this.currentFolder === 'archived') {
                                    if (!this.isThreadArchived(th)) return;
                                } else if (sys?.labelMatch && sys.labelMatch !== 'ALLMAIL' && !(th.labelIds || []).includes(sys.labelMatch)) {
                                    return;
                                }
                            }
                        } else if (this.searchScopeMode === 'nospamtrash') {
                            if (th.inTrash || th.inSpam || (th.labelIds || []).includes('TRASH') || (th.labelIds || []).includes('SPAM')) return;
                        }
                        const ev = this.evaluateAndScoreThreadForSearch(th, ast, useExactMode);
                        if (ev.valid) candidateMap.set(th.compositeKey, th);
                    });

                    if (candidateMap.size > 0 && this.loadReqId === reqId) {
                        this.threads = this.sortSearchResults([...candidateMap.values()]);
                        this.renderCategoryTabs();
                        this.renderThreadList();
                    }

                    await Promise.all(targetAccs.map(async (acc) => {
                        const { primaryQuery, recentNewestQuery, headerBoostQuery, includeSpamTrash } = this.buildCompiledSearchQueriesForAccount(ast, acc.email, useExactMode);
                        const spamParam = includeSpamTrash ? '&includeSpamTrash=true' : '';
                        const qPrimaryStr = primaryQuery || this.searchQuery;

                        const [recentResp, primaryResp, boostResp, topLatestResp] = await Promise.all([
                            recentNewestQuery
                                ? this.gmailReq(acc.email, `/threads?maxResults=120&q=${encodeURIComponent(recentNewestQuery)}${spamParam}`).catch(() => ({ threads: [] }))
                                : Promise.resolve({ threads: [] }),
                            this.gmailReq(acc.email, `/threads?maxResults=350${qPrimaryStr ? `&q=${encodeURIComponent(qPrimaryStr)}` : ''}${spamParam}`).catch(() => ({ threads: [] })),
                            headerBoostQuery
                                ? this.gmailReq(acc.email, `/threads?maxResults=120&q=${encodeURIComponent(headerBoostQuery)}${spamParam}`).catch(() => ({ threads: [] }))
                                : Promise.resolve({ threads: [] }),
                            // Also inspect the 50 very newest threads in the account so brand-new arrivals not yet indexed by Gmail search are caught with zero fault!
                            this.gmailReq(acc.email, `/threads?maxResults=50${spamParam ? '&includeSpamTrash=true' : ''}`).catch(() => ({ threads: [] }))
                        ]);
                        if (this.loadReqId !== reqId) return;

                        this._searchPageTokensByAcc = this._searchPageTokensByAcc || {};
                        this._searchQueryMetaByAcc = this._searchQueryMetaByAcc || {};
                        this._searchPageTokensByAcc[acc.email] = primaryResp?.nextPageToken || null;
                        this._searchQueryMetaByAcc[acc.email] = { qPrimaryStr, spamParam, useExactMode };

                        const serverSearchIdSet = new Set([
                            ...(recentResp?.threads || []).map(it => it?.id),
                            ...(primaryResp?.threads || []).map(it => it?.id),
                            ...(boostResp?.threads || []).map(it => it?.id)
                        ].filter(Boolean));
                        const primaryIdSet = new Set([
                            ...(recentResp?.threads || []).map(it => it?.id),
                            ...(primaryResp?.threads || []).map(it => it?.id)
                        ].filter(Boolean));
                        const stubHistoryMap = new Map();
                        const orderedIds = [];
                        const seenIds = new Set();
                        // Prioritize recentResp, topLatestResp & primaryResp FIRST so newest Gmail matches are always fetched & hydrated first!
                        [...(recentResp?.threads || []), ...(topLatestResp?.threads || []), ...(primaryResp?.threads || []), ...(boostResp?.threads || [])].forEach(it => {
                            if (it?.id) {
                                if (it.historyId && !stubHistoryMap.has(it.id)) {
                                    stubHistoryMap.set(it.id, String(it.historyId));
                                }
                                if (!seenIds.has(it.id)) {
                                    seenIds.add(it.id);
                                    orderedIds.push(it.id);
                                }
                            }
                        });

                        if (!orderedIds.length) return;

                        statusChip.textContent = `Scanning ${orderedIds.length} match(es)…`;
                        statusChip.classList.remove('hidden');

                        // Pass forceRefresh=true + stubHistoryMap so unchanged cached threads cost 0 bytes while ANY updated/newest thread re-fetches live metadata & latest timestamps!
                        const metaThreads = await this.fetchThreadsBatchMetadata(acc.email, orderedIds, true, stubHistoryMap);
                        if (this.loadReqId !== reqId) return;

                        // Sort metaThreads newest-first before body verification so newest candidates always get hydrated first
                        metaThreads.sort((a, b) => Number(b.lastDate || 0) - Number(a.lastDate || 0));

                        if (this.searchSortBy === 'older') {
                            metaThreads.sort((a, b) => Number(a.firstDate || a.lastDate || 0) - Number(b.firstDate || b.lastDate || 0));
                        }

                        const needsBodyIds = [];
                        for (const th of metaThreads) {
                            const fromServerHit = serverSearchIdSet.has(th.id);
                            th._fromGmailSearch = fromServerHit;
                            th._fromPrimaryGmailSearch = primaryIdSet.has(th.id);
                            const quickEv = this.evaluateAndScoreThreadForSearch(th, ast, useExactMode);
                            if (quickEv.valid && !th._searchInsideAttOnly && (th.fullLoaded || th._searchBodyHydrated || (th._searchScore || 0) >= 240)) {
                                candidateMap.set(th.compositeKey, th);
                            } else if (!th.fullLoaded && !th._searchBodyHydrated) {
                                if (quickEv.valid && fromServerHit) candidateMap.set(th.compositeKey, th);
                                needsBodyIds.push(th.id);
                            } else if (quickEv.valid) {
                                candidateMap.set(th.compositeKey, th);
                            }
                        }

                        if (candidateMap.size > 0 && this.loadReqId === reqId) {
                            this.threads = this.sortSearchResults([...candidateMap.values()]);
                            this.renderThreadList();
                        }

                        if (needsBodyIds.length > 0 && this.loadReqId === reqId) {
                            const newestSlice = needsBodyIds.slice(0, 140);
                            const oldestSlice = needsBodyIds.length > 140 ? needsBodyIds.slice(-40) : [];
                            const toHydrate = [...new Set([...newestSlice, ...oldestSlice])];
                            pagFooterText.textContent = `Verifying message bodies (${toHydrate.length})…`;
                            pagFooter.classList.remove('hidden');
                            await this.fetchThreadsSearchBodiesBatch(acc.email, toHydrate);
                            if (this.loadReqId !== reqId) return;

                            for (const tid of toHydrate) {
                                const th = this.threadCache.get(`${acc.email}::${tid}`);
                                if (!th) continue;
                                th._fromGmailSearch = serverSearchIdSet.has(tid);
                                th._fromPrimaryGmailSearch = primaryIdSet.has(tid);
                                const deepEv = this.evaluateAndScoreThreadForSearch(th, ast, useExactMode);
                                if (deepEv.valid) {
                                    candidateMap.set(th.compositeKey, th);
                                } else {
                                    candidateMap.delete(th.compositeKey);
                                }
                            }
                        }
                    }));

                    return candidateMap;
                };

                let verifiedMap = await runPass(this.searchExactMatch);
                if (this.loadReqId !== reqId) return;

                if (verifiedMap.size === 0 && this.searchExactMatch && ast.positiveTerms.length > 0) {
                    this.searchFallbackUsed = true;
                    verifiedMap = await runPass(false);
                    if (this.loadReqId !== reqId) return;
                }

                const strictAllowed = new Set(targetAccs.map(a => (a.email || '').toLowerCase()));
                const finalRanked = this.sortSearchResults(
                    [...verifiedMap.values()].filter(th => th && strictAllowed.has((th.accountEmail || '').toLowerCase()))
                );
                this._searchHasOlderPages = Object.values(this._searchPageTokensByAcc || {}).some(Boolean);
                this._activeSearchViewKey = viewKey;
                this.threads = finalRanked;
                this.viewMap.set(viewKey, finalRanked);
                this.completedViews.add(viewKey);
                this.isPaginating = false;

                if (this.searchSortBy === 'older' && this._searchHasOlderPages) {
                    await this.ensureOldestSearchPagesLoaded();
                    if (this.loadReqId !== reqId) return;
                }

                document.getElementById('listLoadingBar')?.classList.add('hidden');
                statusChip.classList.add('hidden');
                pagFooter.classList.add('hidden');
                this.schedulePersistFastCache();
                this.updateSplitPaneLayout();
                this.renderCategoryTabs();
                this.renderThreadList();
            },

            async ensureOldestSearchPagesLoaded() {
                if (!this.searchQuery || !this._searchHasOlderPages || this._loadingOldestSearchPages) return;
                this._loadingOldestSearchPages = true;
                const statusChip = document.getElementById('streamStatusChip');
                const bar = document.getElementById('listLoadingBar');
                bar?.classList.remove('hidden');
                if (statusChip) {
                    statusChip.textContent = 'Loading very oldest matches…';
                    statusChip.classList.remove('hidden');
                }
                try {
                    const ast = parseSearchQueryAST(this.searchQuery);
                    const effExact = this.searchExactMatch && !this.searchFallbackUsed;
                    const targetAccs = this.getSearchTargetAccounts();
                    const mergedMap = new Map(this.threads.map(t => [t.compositeKey, t]));

                    await Promise.all(targetAccs.map(async (acc) => {
                        let tok = this._searchPageTokensByAcc?.[acc.email] || null;
                        const meta = this._searchQueryMetaByAcc?.[acc.email];
                        if (!tok || !meta) return;
                        const olderStubMap = new Map();
                        const olderIds = [];
                        let pagesWalked = 0;

                        while (tok && pagesWalked < 8) {
                            pagesWalked++;
                            const res = await this.gmailReq(
                                acc.email,
                                `/threads?maxResults=350${meta.qPrimaryStr ? `&q=${encodeURIComponent(meta.qPrimaryStr)}` : ''}${meta.spamParam}&pageToken=${encodeURIComponent(tok)}`
                            ).catch(() => null);
                            if (!res) { tok = null; break; }
                            tok = res.nextPageToken || null;
                            (res.threads || []).forEach(it => {
                                if (it?.id && !olderStubMap.has(it.id)) {
                                    olderStubMap.set(it.id, String(it.historyId || ''));
                                    olderIds.push(it.id);
                                }
                            });
                        }
                        this._searchPageTokensByAcc[acc.email] = tok;

                        if (olderIds.length > 0) {
                            const fetchedMeta = await this.fetchThreadsBatchMetadata(acc.email, olderIds, false, olderStubMap);
                            fetchedMeta.sort((a, b) => Number(a.firstDate || a.lastDate || 0) - Number(b.firstDate || b.lastDate || 0));
                            const oldestBodyIds = fetchedMeta.slice(0, 60).map(x => x.id);
                            if (oldestBodyIds.length) {
                                await this.fetchThreadsSearchBodiesBatch(acc.email, oldestBodyIds);
                            }
                            fetchedMeta.forEach(th => {
                                const liveTh = this.threadCache.get(th.compositeKey) || th;
                                liveTh._fromGmailSearch = true;
                                liveTh._fromPrimaryGmailSearch = true;
                                const ev = this.evaluateAndScoreThreadForSearch(liveTh, ast, effExact);
                                if (ev.valid) {
                                    mergedMap.set(liveTh.compositeKey, liveTh);
                                }
                            });
                        }
                    }));

                    this._searchHasOlderPages = Object.values(this._searchPageTokensByAcc || {}).some(Boolean);
                    const sorted = this.sortSearchResults([...mergedMap.values()]);
                    this.threads = sorted;
                    if (this._activeSearchViewKey) {
                        this.viewMap.set(this._activeSearchViewKey, sorted);
                    }
                    this.renderCategoryTabs();
                    this.renderThreadList();
                } finally {
                    this._loadingOldestSearchPages = false;
                    bar?.classList.add('hidden');
                    statusChip?.classList.add('hidden');
                }
            },

            async loadCurrentMailbox(forceReload = false) {
                if (!this.accounts.length) return;
                const isMobileView = window.innerWidth < 640;
                const defaultLimit = isMobileView ? 45 : 80;
                if (!this._bootRestoringView || (this.renderLimit || 0) < defaultLimit) {
                    this.renderLimit = defaultLimit;
                }
                this.saveViewState();

                if (this.currentFolder === 'snoozed' && !this.searchQuery) {
                    this.stopPagination();
                    this.threads = Object.values(this.meta.snoozed || {}).filter(t =>
                        this.accountScope === 'ALL' || t.accountEmail === this.accountScope
                    );
                    this.renderAll();
                    return;
                }

                if (this.currentFolder === 'scheduled' && !this.searchQuery) {
                    this.stopPagination();
                    await this.ensureScheduledPayloadsHydrated();
                    this.threads = this.buildScheduledVirtualThreads(this.accountScope);
                    this.renderAll();
                    if (this.hasCloudWorkerConfigured?.()) {
                        this.syncScheduledWithCloudWorker(true).catch(() => {});
                    }
                    return;
                }

                if (this.searchQuery) {
                    const searchViewKey = this.getViewCacheKey();
                    if (!forceReload && this.completedViews.has(searchViewKey) && this.viewMap.has(searchViewKey)) {
                        this.stopPagination();
                        this.threads = this.sortSearchResults(this.viewMap.get(searchViewKey));
                        this.renderAll();
                        return;
                    }
                    const sReqId = ++this.loadReqId;
                    this.isPaginating = true;
                    await this.executePrecisionSearch(sReqId, searchViewKey);
                    return;
                }

                const viewKey = this.getViewCacheKey();

                // ONE-TIME COMPLETE LOAD RULE: Restore in 0ms, but NEVER get stuck on an empty cached array for Inbox / Sent / All Mail!
                if (!forceReload && this.completedViews.has(viewKey) && this.viewMap.has(viewKey)) {
                    const cachedList = this.viewMap.get(viewKey) || [];
                    const isPrimarySystemFolder = this.currentFolder === 'inbox' || this.currentFolder === 'sent' || this.currentFolder === 'allmail';
                    if (cachedList.length > 0 || !isPrimarySystemFolder) {
                        this.stopPagination();
                        this.threads = cachedList;
                        this.renderAll();
                        return;
                    }
                    this.completedViews.delete(viewKey);
                }

                const reqId = ++this.loadReqId;
                this.isPaginating = true;

                // Instant 0ms optimistic display from session viewMap, IndexedDB folderCache, or label projection
                const cachedSession = this.viewMap.get(viewKey);
                const cachedKeys = this.folderCache.get(viewKey);
                if (cachedSession?.length) {
                    this.threads = cachedSession;
                } else if (cachedKeys?.length) {
                    this.threads = cachedKeys.map(k => this.threadCache.get(k)).filter(Boolean);
                } else if (!this.searchQuery) {
                    this.threads = this.projectThreadsFromMemory();
                } else {
                    this.threads = [];
                }
                this.renderAll();

                document.getElementById('listLoadingBar').classList.remove('hidden');
                const statusChip = document.getElementById('streamStatusChip');
                const pagFooter = document.getElementById('paginationFooter');
                const pagFooterText = document.getElementById('paginationFooterText');

                const targetAccs = this.getTargetAccounts();
                const customF = this.meta.customFolders.find(f => f.id === this.currentFolder);
                if (this.currentFolder === 'drafts') {
                    targetAccs.forEach(acc => this.syncAccountDraftIds(acc.email).catch(() => {}));
                }
                if (this.currentFolder === 'sent' && !this.searchQuery) {
                    Promise.all(targetAccs.map(acc =>
                        this.gmailReq(acc.email, `/threads?maxResults=30&q=${encodeURIComponent('in:inbox subject:Re:')}`)
                            .then(r => {
                                const sm = new Map((r?.threads || []).map(it => [it.id, String(it.historyId || '')]));
                                return sm.size ? this.fetchThreadsBatchMetadata(acc.email, [...sm.keys()], false, sm) : [];
                            })
                            .catch(() => [])
                    )).then(() => {
                        this.stitchCompanionThreadsInMemory();
                        if (this.currentFolder === 'sent' && !this.searchQuery) {
                            this.renderThreadList();
                        }
                    });
                }

                // Non-blocking historyId & accurate unread count sync for all connected accounts
                this.accounts.forEach(acc => {
                    this.gmailReq(acc.email, '/profile').then(p => { this.lastHistoryId[acc.email] = p.historyId; }).catch(() => {});
                    if (!targetAccs.some(t => t.email === acc.email)) {
                        this.refreshAccurateUnreadCount(acc.email);
                    }
                });

                const pageTokens = {};
                targetAccs.forEach(a => { pageTokens[a.email] = ''; });
                const collectedMap = new Map();

                const isFastDeltaRefresh = Boolean(forceReload && cachedSession?.length > 0);
                const maxPagesToFetch = isFastDeltaRefresh ? 1 : 2;
                let pageNum = 0;
                let hadFetchError = false;
                let lastRenderedTopSignature = '';
                const minFreshWindowDateByAcc = {};

                while (this.loadReqId === reqId && pageNum < maxPagesToFetch) {
                    pageNum++;
                    if (pageNum > 1) {
                        await this.waitForUserPriorityClear();
                        if (this.loadReqId !== reqId) return;
                    }
                    const activeAccs = targetAccs.filter(a => pageTokens[a.email] !== null);
                    if (!activeAccs.length) break;

                    // On manual Refresh of an already-loaded folder, 1 single 60-ID delta request finishes in ~150ms!
                    const pageSize = isFastDeltaRefresh ? 60 : (pageNum === 1 ? 50 : 100);
                    const pageResponses = await Promise.all(activeAccs.map(async (acc) => {
                        for (let attempt = 0; attempt < 2; attempt++) {
                            try {
                                const cfLbl = customF?.gmailLabelIds?.[acc.email];
                                if (customF && !this.searchQuery && (!cfLbl || cfLbl === '__pending__')) {
                                    pageTokens[acc.email] = null;
                                    return { email: acc.email, items: [], hadNext: false };
                                }
                                const listParams = this.buildThreadListParams(acc.email);
                                const tokParam = pageTokens[acc.email] ? `&pageToken=${encodeURIComponent(pageTokens[acc.email])}` : '';
                                const res = await this.gmailReq(acc.email, `/threads?maxResults=${pageSize}&${listParams}${tokParam}`);
                                pageTokens[acc.email] = res.nextPageToken || null;
                                const rawItems = res.threads || [];
                                if (!this.knownIds[acc.email]) this.knownIds[acc.email] = new Set();
                                rawItems.forEach(it => this.knownIds[acc.email].add(it.id));
                                return { email: acc.email, items: rawItems, hadNext: Boolean(res.nextPageToken) };
                            } catch (_) {
                                if (attempt === 0) {
                                    await sleep(220);
                                    continue;
                                }
                                hadFetchError = true;
                                pageTokens[acc.email] = null;
                                return { email: acc.email, items: [], hadNext: false };
                            }
                        }
                    }));

                    if (this.loadReqId !== reqId) return;

                    await Promise.all(pageResponses.map(async (pr) => {
                        if (!pr.items.length || this.loadReqId !== reqId) {
                            if (isFastDeltaRefresh && !pr.hadNext) minFreshWindowDateByAcc[pr.email] = 0;
                            return;
                        }
                        const refreshTopSlice = pageNum === 1 && forceReload;
                        const ids = pr.items.map(x => x.id);
                        const stubHistoryMap = new Map(pr.items.map(x => [x.id, String(x.historyId || '')]));
                        const fetched = await this.fetchThreadsBatchMetadata(pr.email, ids, refreshTopSlice, stubHistoryMap);
                        let anyFilteredFromInbox = false;
                        fetched.forEach(th => {
                            if ((th.labelIds || []).includes('INBOX')) {
                                const skipped = this.enforceFilterRulesOnInboxThread?.(th, { isCurrentlyOpen: this.activeKey === th.compositeKey });
                                if (skipped) anyFilteredFromInbox = true;
                            }
                            if (this.currentFolder === 'inbox' && !this.searchQuery && !(th.labelIds || []).includes('INBOX') && this.activeKey !== th.compositeKey) {
                                return;
                            }
                            if (this.currentFolder === 'archived' && !this.isThreadArchived(th)) return;
                            collectedMap.set(th.compositeKey, th);
                        });
                        if (anyFilteredFromInbox) {
                            this.renderSidebar();
                        }

                        if (isFastDeltaRefresh) {
                            minFreshWindowDateByAcc[pr.email] = pr.hadNext
                                ? fetched.reduce((mn, th) => Math.min(mn, th.lastDate || Infinity), Infinity)
                                : 0;
                        }

                        if (this.loadReqId === reqId && collectedMap.size > 0 && !isFastDeltaRefresh) {
                            const mergedNow = [...collectedMap.values()].sort((a, b) => b.lastDate - a.lastDate);
                            this.threads = mergedNow;
                            this.viewMap.set(viewKey, mergedNow);
                            if (pageNum === 1) this.saveQuickSnapshot(viewKey, mergedNow);

                            statusChip.textContent = `Loading (${mergedNow.length})…`;
                            statusChip.classList.remove('hidden');
                            if (pageNum > 1) {
                                pagFooterText.textContent = `Loaded ${mergedNow.length} conversations…`;
                                pagFooter.classList.remove('hidden');
                            }

                            const visibleNow = this.getVisibleThreads();
                            const topSig = visibleNow.slice(0, this.renderLimit).map(x => `${x.compositeKey}:${x.unread ? 1 : 0}:${x.starred ? 1 : 0}`).join('|');
                            if (topSig !== lastRenderedTopSignature) {
                                lastRenderedTopSignature = topSig;
                                this.renderThreadList();
                            } else {
                                const cntEl = document.getElementById('listCount');
                                if (cntEl) cntEl.textContent = visibleNow.length;
                            }
                        }
                    }));

                    const anyMore = targetAccs.some(a => pageTokens[a.email] !== null);
                    if (!anyMore) break;
                    if (pageNum < maxPagesToFetch) await sleep(0);
                }

                if (this.loadReqId !== reqId) return;

                // Preserve cached older threads below the refreshed top-60 window while automatically dropping any threads deleted/archived from the top window!
                if (isFastDeltaRefresh && cachedSession?.length) {
                    cachedSession.forEach(oldTh => {
                        if (collectedMap.has(oldTh.compositeKey)) return;
                        const liveRef = this.threadCache.get(oldTh.compositeKey) || oldTh;
                        if (this.currentFolder === 'inbox' && !this.searchQuery && !(liveRef.labelIds || []).includes('INBOX') && this.activeKey !== liveRef.compositeKey) {
                            return;
                        }
                        const cutoff = minFreshWindowDateByAcc[oldTh.accountEmail];
                        if (cutoff && cutoff !== Infinity && liveRef.lastDate < cutoff) {
                            collectedMap.set(liveRef.compositeKey, liveRef);
                        }
                    });
                    if (!this.nextPageTokens[viewKey]) {
                        this.nextPageTokens[viewKey] = { ...pageTokens };
                    }
                } else {
                    this.nextPageTokens[viewKey] = { ...pageTokens };
                }

                if (customF && !this.searchQuery) {
                    const missingByAcc = {};
                    Object.entries(this.meta.threadFolders || {}).forEach(([ck, arr]) => {
                        if (!Array.isArray(arr) || !arr.includes(customF.id) || this.isFolderLabelSuppressed(ck, customF.id)) return;
                        const sep = ck.indexOf('::');
                        if (sep <= 0) return;
                        const accEm = ck.slice(0, sep);
                        const tid = ck.slice(sep + 2);
                        if (this.accountScope !== 'ALL' && accEm !== this.accountScope) return;
                        if (collectedMap.has(ck)) return;
                        const cachedTh = this.threadCache.get(ck);
                        if (cachedTh) {
                            collectedMap.set(ck, cachedTh);
                        } else if (tid && targetAccs.some(a => a.email === accEm)) {
                            if (!missingByAcc[accEm]) missingByAcc[accEm] = [];
                            missingByAcc[accEm].push(tid);
                        }
                    });
                    for (const [accEm, tids] of Object.entries(missingByAcc)) {
                        const hydrated = await this.fetchThreadsBatchMetadata(accEm, tids.slice(0, 60), false).catch(() => []);
                        hydrated.forEach(th => { if (th) collectedMap.set(th.compositeKey, th); });
                    }
                }

                if (this.searchQuery && collectedMap.size === 0 && this.advKeywords?.length) {
                    const kws = this.advKeywords.map(w => w.toLowerCase());
                    this.threadCache.forEach((th, ck) => {
                        if (this.accountScope !== 'ALL' && th.accountEmail !== this.accountScope) return;
                        const hay = `${th.subject || ''} ${th.snippet || ''} ${(th.messages || []).map(m => `${m.senderName} ${m.senderEmail} ${m.to} ${m.cc} ${m.snippet}`).join(' ')}`.toLowerCase();
                        if (kws.every(w => hay.includes(w))) collectedMap.set(ck, th);
                    });
                }

                this.stitchCompanionThreadsInMemory();
                let finalSorted = [...collectedMap.values()].sort((a, b) => b.lastDate - a.lastDate);
                if (finalSorted.length === 0 && hadFetchError) {
                    const fallbackProjected = !this.searchQuery ? this.projectThreadsFromMemory() : [];
                    if (cachedSession?.length) finalSorted = cachedSession;
                    else if (this.threads.length > 0) finalSorted = this.threads;
                    else if (fallbackProjected.length > 0) finalSorted = fallbackProjected;
                } else if (!hadFetchError) {
                    this.completedViews.add(viewKey);
                    this.folderCache.set(viewKey, finalSorted.map(x => x.compositeKey));
                    if (finalSorted.length > 0) this.saveQuickSnapshot(viewKey, finalSorted);
                }
                if (this.activeKey) {
                    const cachedAct = this.threadCache.get(this.activeKey);
                    const fIdx = finalSorted.findIndex(x => x.compositeKey === this.activeKey);
                    if (fIdx >= 0 && cachedAct?.fullLoaded && (cachedAct.messages?.length || 0) >= (finalSorted[fIdx].messages?.length || 0)) {
                        cachedAct.unread = false;
                        finalSorted[fIdx] = cachedAct;
                        this.threadCache.set(this.activeKey, cachedAct);
                    } else if (fIdx === -1 && cachedAct && !this.searchQuery && (this.accountScope === 'ALL' || cachedAct.accountEmail === this.accountScope)) {
                        finalSorted = [cachedAct, ...finalSorted].sort((a, b) => b.lastDate - a.lastDate);
                    }
                }
                this.threads = finalSorted;
                this.viewMap.set(viewKey, finalSorted);
                this.isPaginating = false;

                if (this.currentFolder === 'inbox' && this.currentCategory === 'ALL' && !this.searchQuery && !isFastDeltaRefresh) {
                    targetAccs.forEach(acc => {
                        const accInbox = finalSorted.filter(t => t.accountEmail === acc.email);
                        this.reconcileAccountUnreadFromLoadedInbox(acc.email, accInbox);
                    });
                } else {
                    targetAccs.forEach(acc => this.refreshAccurateUnreadCount(acc.email));
                }

                document.getElementById('listLoadingBar').classList.add('hidden');
                statusChip.classList.add('hidden');
                pagFooter.classList.add('hidden');

                this.schedulePersistFastCache();
                this.updateDocTitle();
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.renderSidebar();
                this.renderCategoryTabs();
                this.renderScopeDropdownInSearch();
                this.renderThreadList();
                if (this.activeKey && !this.inlineReplyState?.open) {
                    this.renderReader();
                }
                this.renderMinimizedDock();
                this.renderTasks();
                this.renderSnippetBars();
                this.schedulePrewarmTopThreads();
            },

            startSyncLoop() {
                if (this.syncTimer) clearInterval(this.syncTimer);
                if (this._schedHeartbeatTimer) clearInterval(this._schedHeartbeatTimer);
                if (this.syncWorker) {
                    try { this.syncWorker.terminate(); } catch (_) {}
                    this.syncWorker = null;
                }
                // Independent 5s heartbeat so Scheduled Sends fire on time even if background mail check is paused or set to 5m
                this._schedHeartbeatTimer = setInterval(() => {
                    if (this.accounts.length) this.dispatchDueScheduled();
                }, 5000);
                this.armScheduledSendTimer?.();

                const intervalMs = Math.max(15, Number(this.prefs.intervalSec) || 20) * 1000;
                const runTick = () => {
                    if (!this.accounts.length) return;
                    this.dispatchDueScheduled();
                    this.checkDueTaskReminders();
                    this.accounts.forEach(acc => {
                        if (!acc.expiresAt || acc.expiresAt - Date.now() < 15 * 60 * 1000) this.silentRenewToken(acc);
                    });
                    if (Number(this.prefs.intervalSec) > 0) this.backgroundDeltaCheck();
                };

                // Acquire a non-resolving Web Lock so Chromium keeps background sync active when you switch windows/tabs
                if (!this._bgLockHeld && navigator.locks?.request) {
                    this._bgLockHeld = true;
                    navigator.locks.request('puremail_active_sync_lock', () => new Promise(() => {})).catch(() => {});
                }

                // Use a dedicated Web Worker timer so background desktop & mobile tabs are NOT throttled to 60s+
                if (Number(this.prefs.intervalSec) > 0 && window.Worker && window.Blob) {
                    try {
                        const workerCode = `setInterval(() => postMessage('tick'), ${intervalMs});`;
                        const blobUrl = URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' }));
                        this.syncWorker = new Worker(blobUrl);
                        this.syncWorker.onmessage = runTick;
                    } catch (_) {}
                }

                // Fallback standard timer only if Web Worker could not be created
                if (!this.syncWorker) {
                    this.syncTimer = setInterval(runTick, intervalMs);
                }

                if (!this._syncEventsBound) {
                    this._syncEventsBound = true;
                    const wakeAndSync = async () => {
                        if (!this.accounts.length) return;
                        await Promise.all(this.accounts.map(acc =>
                            (!acc.expiresAt || acc.expiresAt - Date.now() < 15 * 60 * 1000)
                                ? this.silentRenewToken(acc).catch(() => false)
                                : Promise.resolve(true)
                        ));
                        this.armScheduledSendTimer?.();
                        await this.syncScheduledWithCloudWorker?.(true);
                        await this.dispatchDueScheduled();
                        this.backgroundDeltaCheck(true);
                    };
                    window.addEventListener('online', () => { wakeAndSync(); });
                    document.addEventListener('visibilitychange', () => {
                        if (document.visibilityState === 'visible') {
                            this.stopTitleFlash();
                            wakeAndSync();
                        }
                    });
                    window.addEventListener('focus', () => {
                        this.stopTitleFlash();
                        wakeAndSync();
                    });
                    window.addEventListener('blur', () => {
                        if (this.accounts.length) {
                            setTimeout(() => this.backgroundDeltaCheck(true), 2500);
                        }
                    });
                    window.addEventListener('online', () => {
                        wakeAndSync();
                    });
                }
            },

            async verifyAndRefreshOpenThreadIfChanged(ck) {
                const curT = this.threadCache.get(ck) || this.threads.find(x => x.compositeKey === ck);
                if (!curT || this.currentFolder === 'snoozed' || this.currentFolder === 'scheduled' || curT._isScheduled) return;
                try {
                    const minRes = await this.gmailReq(curT.accountEmail, `/threads/${curT.id}?format=minimal`);
                    const remoteMsgs = minRes?.messages || [];
                    const remoteHist = String(minRes?.historyId || remoteMsgs[remoteMsgs.length - 1]?.historyId || '');
                    const sameHist = Boolean(curT.fullLoaded && curT.schemaV === 2 && curT.historyId && remoteHist && String(curT.historyId) === remoteHist && (curT.messages?.length || 0) === remoteMsgs.length);
                    if (sameHist) {
                        curT._fullVerifiedAt = Date.now();
                        return;
                    }
                    const freshOpen = await this.fetchThreadSummary(curT.accountEmail, curT.id, 'full', true, remoteHist).catch(() => null);
                    if (freshOpen) {
                        freshOpen.unread = false;
                        this.replaceThreadEverywhere(freshOpen);
                        if (this.activeKey === ck) {
                            this.renderReaderPreservingComposer();
                            this.renderThreadList();
                        }
                    }
                } catch (_) {}
            },

            async syncNow(manualToast = false) {
                if (this._syncNowInFlight) return this._syncNowInFlight;
                const icon = document.getElementById('syncSpinnerIcon');
                const bar = document.getElementById('listLoadingBar');
                icon?.classList.add('animate-spin');
                bar?.classList.remove('hidden');

                this._syncNowInFlight = (async () => {
                    try {
                        // Run current mailbox delta refresh + active open thread historyId check in PARALLEL (no duplicate waterfalls!)
                        await Promise.all([
                            this.loadCurrentMailbox(true),
                            this.activeKey ? this.verifyAndRefreshOpenThreadIfChanged(this.activeKey) : Promise.resolve()
                        ]);

                        const lbl = document.getElementById('lastSyncLabel');
                        if (lbl) lbl.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                        if (manualToast) this.toast('Mailbox refreshed');

                        // Non-blocking background delta check for other folders/accounts so Refresh completes in ~150-250ms!
                        this.backgroundDeltaCheck(false).catch(() => {});
                    } finally {
                        icon?.classList.remove('animate-spin');
                        bar?.classList.add('hidden');
                        this._syncNowInFlight = null;
                    }
                })();
                return this._syncNowInFlight;
            },

            async backgroundDeltaCheck(force = false) {
                const newArrivals = [];
                let anyMailboxChanged = false;
                let openThreadGotNewReply = false;

                await Promise.all(this.accounts.map(async (acc) => {
                    try {
                        const [prof, inboxList, sentList] = await Promise.all([
                            this.gmailReq(acc.email, '/profile').catch(() => null),
                            this.gmailReq(acc.email, `/threads?labelIds=INBOX&maxResults=${force ? 30 : 20}`).catch(() => ({ threads: [] })),
                            this.gmailReq(acc.email, `/threads?labelIds=SENT&maxResults=${force ? 20 : 15}`).catch(() => ({ threads: [] }))
                        ]);
                        if (prof?.historyId) {
                            this.lastHistoryId[acc.email] = prof.historyId;
                        }

                        // Merge INBOX + SENT stubs so replies on Sent threads update both Sent and Inbox!
                        const stubMap = new Map();
                        [...(inboxList?.threads || []), ...(sentList?.threads || [])].forEach(it => {
                            if (it?.id && !stubMap.has(it.id)) stubMap.set(it.id, it);
                        });
                        const items = [...stubMap.values()];

                        const hadBaseline = Boolean(this.knownIds[acc.email]);
                        if (!this.knownIds[acc.email]) {
                            this.knownIds[acc.email] = new Set();
                        }

                        const idsToInspect = [];
                        const stubHistoryMap = new Map();
                        const prevMap = new Map();
                        const newIdSet = new Set();

                        for (const it of items) {
                            const ck = `${acc.email}::${it.id}`;
                            const prev = this.threadCache.get(ck);
                            const isBrandNewId = hadBaseline && !this.knownIds[acc.email].has(it.id);
                            this.knownIds[acc.email].add(it.id);
                            stubHistoryMap.set(it.id, String(it.historyId || ''));
                            if (isBrandNewId) newIdSet.add(it.id);
                            if (prev) prevMap.set(it.id, prev);

                            if (isBrandNewId || !prev || !prev.historyId || !it.historyId || String(it.historyId) !== String(prev.historyId)) {
                                idsToInspect.push(it.id);
                            }
                        }

                        const fetchedSummaries = idsToInspect.length
                            ? await this.fetchThreadsBatchMetadata(acc.email, idsToInspect, true, stubHistoryMap)
                            : [];
                        if (fetchedSummaries.length > 0) {
                            this.stitchCompanionThreadsInMemory(acc.email);
                        }
                        const updatedThreads = [];

                        for (const summary of fetchedSummaries) {
                            const prev = prevMap.get(summary.id);
                            const isBrandNewId = newIdSet.has(summary.id);
                            const prevLastMsgId = prev?.messages?.[prev.messages.length - 1]?.id || '';
                            const currLastMsgId = summary.messages?.[summary.messages.length - 1]?.id || '';
                            const gotNewerReply = prev && (
                                summary.lastDate > prev.lastDate ||
                                summary.messages.length > prev.messages.length ||
                                (currLastMsgId && prevLastMsgId && currLastMsgId !== prevLastMsgId)
                            );
                            const arrivedRecently = (Date.now() - Number(summary.lastDate || 0)) < 5 * 60 * 1000;
                            const stateChanged = !prev || isBrandNewId || gotNewerReply || summary.unread !== prev.unread || summary.starred !== prev.starred;
                            if (stateChanged) {
                                updatedThreads.push({
                                    summary,
                                    isNewOrReply: isBrandNewId || gotNewerReply || (!prev && arrivedRecently)
                                });
                            }
                        }

                        for (const { summary, isNewOrReply } of updatedThreads) {
                            anyMailboxChanged = true;
                            const isCurrentlyOpen = this.activeKey === summary.compositeKey;

                            const lastMsg = summary.messages[summary.messages.length - 1];
                            const lastMsgId = lastMsg?.id || summary.id;
                            const manuallyKeptInInbox = this.meta.manualInboxMsgIds?.[summary.compositeKey] === lastMsgId;

                            if (!manuallyKeptInInbox && (isNewOrReply || (summary.labelIds || []).includes('INBOX'))) {
                                for (const rule of this.getScopedFilterRules(acc.email)) {
                                    if (!isNewOrReply && rule.applyToExisting === false && rule.createdAt && Number(summary.lastDate || 0) < (Number(rule.createdAt) - 60000)) {
                                        continue;
                                    }
                                    if (this.threadMatchesRule(summary, rule)) {
                                        const safeRule = isCurrentlyOpen ? { ...rule, skipInbox: false } : rule;
                                        await this.applyRuleActionsToThread(summary, safeRule);
                                    }
                                }
                            }

                            if (isNewOrReply) {
                                const msgUniqueKey = `${acc.email}::${lastMsgId}`;
                                const fromOther = (lastMsg?.senderEmail || '').toLowerCase() !== acc.email.toLowerCase();
                                if (summary.unread && fromOther && !this.notifiedMsgIds.has(msgUniqueKey)) {
                                    this.notifiedMsgIds.add(msgUniqueKey);
                                    newArrivals.push(summary);
                                }
                            }

                            const hasSent = this.threadHasSentMessage(summary);
                            if (hasSent && !(summary.labelIds || []).includes('SENT')) {
                                summary.labelIds = [...(summary.labelIds || []), 'SENT'];
                            }
                            const lbls = summary.labelIds || [];
                            const inTrashOrSpam = Boolean(summary.inTrash || summary.inSpam || lbls.includes('TRASH') || lbls.includes('SPAM'));

                            // Update cached Inbox, Sent, and All Mail views so replied threads rise to the top in BOTH Inbox and Sent!
                            ['ALL', acc.email].forEach(sc => {
                                ['ALL', summary.category].forEach(cat => {
                                    const vk = this.getViewCacheKey(sc, 'inbox', cat, '');
                                    if (this.viewMap.has(vk)) {
                                        const cur = this.viewMap.get(vk).filter(x => x.compositeKey !== summary.compositeKey);
                                        if (lbls.includes('INBOX') && (cat === 'ALL' || summary.category === cat)) {
                                            cur.unshift(summary);
                                        }
                                        cur.sort((a, b) => b.lastDate - a.lastDate);
                                        this.viewMap.set(vk, cur);
                                        this.folderCache.set(vk, cur.map(x => x.compositeKey));
                                    }
                                });

                                const sentVk = this.getViewCacheKey(sc, 'sent', 'ALL', '');
                                if (this.viewMap.has(sentVk)) {
                                    const curSent = this.viewMap.get(sentVk).filter(x => x.compositeKey !== summary.compositeKey);
                                    if (hasSent && !inTrashOrSpam) {
                                        curSent.unshift(summary);
                                    }
                                    curSent.sort((a, b) => b.lastDate - a.lastDate);
                                    this.viewMap.set(sentVk, curSent);
                                    this.folderCache.set(sentVk, curSent.map(x => x.compositeKey));
                                }

                                const allVk = this.getViewCacheKey(sc, 'allmail', 'ALL', '');
                                if (this.viewMap.has(allVk)) {
                                    const curAll = this.viewMap.get(allVk).filter(x => x.compositeKey !== summary.compositeKey);
                                    if (!inTrashOrSpam) {
                                        curAll.unshift(summary);
                                    }
                                    curAll.sort((a, b) => b.lastDate - a.lastDate);
                                    this.viewMap.set(allVk, curAll);
                                    this.folderCache.set(allVk, curAll.map(x => x.compositeKey));
                                }

                                (this.getThreadCustomFolderIds(summary) || []).forEach(fid => {
                                    const fVk = this.getViewCacheKey(sc, fid, 'ALL', '');
                                    if (this.viewMap.has(fVk)) {
                                        const curF = this.viewMap.get(fVk).filter(x => x.compositeKey !== summary.compositeKey);
                                        if (!inTrashOrSpam) curF.unshift(summary);
                                        curF.sort((a, b) => b.lastDate - a.lastDate);
                                        this.viewMap.set(fVk, curF);
                                        this.folderCache.set(fVk, curF.map(x => x.compositeKey));
                                    } else {
                                        this.completedViews.delete(fVk);
                                    }
                                });
                            });

                            // Update live visible list without EVER evicting the currently open conversation!
                            if (!this.searchQuery && (this.accountScope === 'ALL' || this.accountScope === acc.email)) {
                                const belongsInCurrentView =
                                    isCurrentlyOpen ||
                                    (this.currentFolder === 'inbox' && lbls.includes('INBOX') && (this.currentCategory === 'ALL' || summary.category === this.currentCategory)) ||
                                    (this.currentFolder === 'sent' && hasSent && !inTrashOrSpam) ||
                                    (this.currentFolder === 'allmail' && !inTrashOrSpam) ||
                                    (this.currentFolder === 'starred' && summary.starred && !inTrashOrSpam) ||
                                    (this.currentFolder === 'important' && summary.important && !inTrashOrSpam) ||
                                    ((this.meta.threadFolders[summary.compositeKey] || []).includes(this.currentFolder));

                                if (belongsInCurrentView) {
                                    const prevCached = this.threadCache.get(summary.compositeKey);
                                    const entryToUse = (isCurrentlyOpen && !isNewOrReply && prevCached?.fullLoaded) ? prevCached : summary;
                                    const filtered = this.threads.filter(x => x.compositeKey !== summary.compositeKey);
                                    filtered.unshift(entryToUse);
                                    this.threads = filtered.sort((a, b) => b.lastDate - a.lastDate);
                                    this.saveQuickSnapshot(this.getViewCacheKey(), this.threads);
                                } else if (this.threads.some(x => x.compositeKey === summary.compositeKey)) {
                                    this.threads = this.threads.filter(x => x.compositeKey !== summary.compositeKey);
                                    this.saveQuickSnapshot(this.getViewCacheKey(), this.threads);
                                }
                            }

                            if (isCurrentlyOpen && isNewOrReply) {
                                const freshFull = await this.fetchThreadSummary(acc.email, summary.id, 'full', true).catch(() => null);
                                if (freshFull) {
                                    freshFull.unread = false;
                                    this.replaceThreadEverywhere(freshFull);
                                    openThreadGotNewReply = true;
                                }
                            }
                        }

                        if (updatedThreads.length > 0 || force) {
                            await this.refreshAccurateUnreadCount(acc.email);
                            this.refreshCustomFolderUnreadCounts?.(acc.email).catch(() => {});
                        }
                    } catch (_) {}
                }));

                const lbl = document.getElementById('lastSyncLabel');
                if (lbl) lbl.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

                if (newArrivals.length > 0) {
                    try {
                        localStorage.setItem('pm_notified_ids_v1', JSON.stringify([...this.notifiedMsgIds].slice(-500)));
                    } catch (_) {}
                    this.saveMeta();
                    this.schedulePersistFastCache();
                    this.notifyNewMessages(newArrivals);
                } else if (anyMailboxChanged) {
                    this.schedulePersistFastCache();
                }

                // Surgical UI refresh: NEVER close/reset #composeModal or #inlineReplyBox when new mail arrives!
                this.renderAccountControls();
                this.renderSidebar();
                if (anyMailboxChanged || newArrivals.length > 0) {
                    this.renderCategoryTabs();
                    this.renderThreadList();
                    if (openThreadGotNewReply && this.activeKey) {
                        this.renderReaderPreservingComposer();
                    }
                }
                this.updateDocTitle();
            },

            getAppIconPngUri() {
                if (this._cachedPngIcon) return this._cachedPngIcon;
                try {
                    const c = document.createElement('canvas');
                    c.width = 96;
                    c.height = 96;
                    const ctx = c.getContext('2d');
                    ctx.fillStyle = '#059669';
                    ctx.beginPath();
                    ctx.roundRect(0, 0, 96, 96, 22);
                    ctx.fill();
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(18, 28, 60, 40);
                    ctx.strokeStyle = '#059669';
                    ctx.lineWidth = 4;
                    ctx.beginPath();
                    ctx.moveTo(18, 30);
                    ctx.lineTo(48, 52);
                    ctx.lineTo(78, 30);
                    ctx.stroke();
                    this._cachedPngIcon = c.toDataURL('image/png');
                    return this._cachedPngIcon;
                } catch (_) {
                    return '';
                }
            },

            async initStrongNotificationSystem() {
                // 1. Inject dynamic Web App Manifest with real PNG icon for Desktop & Mobile PWA OS Alerts
                try {
                    if (!document.querySelector('link[rel="manifest"]')) {
                        const pngIcon = this.getAppIconPngUri();
                        const manifest = {
                            name: 'PureMail Workspace',
                            short_name: 'PureMail',
                            start_url: location.href,
                            display: 'standalone',
                            background_color: '#000000',
                            theme_color: '#059669',
                            icons: pngIcon ? [{ src: pngIcon, sizes: '96x96', type: 'image/png', purpose: 'any maskable' }] : []
                        };
                        const mLink = document.createElement('link');
                        mLink.rel = 'manifest';
                        mLink.href = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }));
                        document.head.appendChild(mLink);
                    }
                } catch (_) {}

                // 2. Check for any existing same-origin Service Worker registration (avoid invalid blob: SW URLs)
                if ('serviceWorker' in navigator) {
                    try {
                        this.swReg = await navigator.serviceWorker.getRegistration().catch(() => null);
                    } catch (_) {}
                }

                // 3. Auto-request OS Notification permission on user click/tap AND show clear top banner if still 'default'
                if ('Notification' in window && this.prefs.desktopAlerts !== false) {
                    if (Notification.permission === 'default') {
                        const requestPermHandler = async () => {
                            if (Notification.permission === 'default' && this.prefs.desktopAlerts !== false) {
                                try {
                                    const p = await Notification.requestPermission();
                                    this.syncNotificationButtonsUI();
                                    if (p === 'granted') {
                                        document.getElementById('topAlertBanner')?.classList.add('hidden');
                                        window.removeEventListener('click', requestPermHandler);
                                    }
                                } catch (_) {}
                            }
                        };
                        window.addEventListener('click', requestPermHandler);
                        if (this.accounts.length > 0) {
                            this.showTopBanner(
                                'Enable Desktop & Mobile OS Popups so PureMail alerts you even when working in another app.',
                                'Allow Popups',
                                async () => {
                                    await this.setDesktopAlertsEnabled(true);
                                    if (Notification.permission === 'granted') {
                                        document.getElementById('topAlertBanner')?.classList.add('hidden');
                                    }
                                }
                            );
                        }
                    }
                }

                this.syncNotificationButtonsUI();
            },

            startTitleFlash(sender, subject) {
                this.stopTitleFlash();
                let toggle = false;
                const alertTitle = `🔔 ${sender}: ${subject}`;
                document.title = alertTitle;
                this.titleFlashTimer = setInterval(() => {
                    if (document.visibilityState === 'visible' && document.hasFocus()) {
                        this.stopTitleFlash();
                        return;
                    }
                    toggle = !toggle;
                    if (toggle) {
                        document.title = alertTitle;
                    } else {
                        this.updateDocTitle();
                    }
                }, 1300);
            },

            stopTitleFlash() {
                if (this.titleFlashTimer) {
                    clearInterval(this.titleFlashTimer);
                    this.titleFlashTimer = null;
                    this.updateDocTitle();
                }
            },

            async toggleFloatingMonitor() {
                if (this._pipWin && !this._pipWin.closed) {
                    this._pipWin.close();
                    this._pipWin = null;
                    this.toast('Closed floating monitor');
                    return;
                }
                const totalUnread = this.accounts.reduce((s, a) => s + (Number(a.unread) || 0), 0);
                const initHtml = `<!DOCTYPE html><html><head><title>PureMail Live Alerts</title><style>
                    body{margin:0;padding:12px;font-family:system-ui,-apple-system,sans-serif;background:#000000;color:#f5f5f5;display:flex;flex-direction:column;gap:8px;}
                    .hdr{display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:700;color:#34d399;}
                    .card{background:#111111;border:1px solid #10b981;border-radius:12px;padding:10px;font-size:12px;}
                    .sub{font-weight:700;color:#fff;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
                    .snip{color:#94a3b8;font-size:11px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
                    button{margin-top:8px;width:100%;padding:6px;border:0;border-radius:8px;background:#059669;color:#fff;font-weight:600;cursor:pointer;}
                </style></head><body>
                    <div class="hdr"><span>🔔 PureMail Live Monitor</span><span id="cnt">${totalUnread} unread</span></div>
                    <div id="box" class="card"><div style="color:#94a3b8">Watching ${this.accounts.length} account(s) in background…</div></div>
                </body></html>`;

                try {
                    if (window.documentPictureInPicture?.requestWindow) {
                        this._pipWin = await window.documentPictureInPicture.requestWindow({ width: 320, height: 175 });
                        this._pipWin.document.write(initHtml);
                        this._pipWin.document.close();
                        this.toast('Always-on-top mini monitor active');
                        return;
                    }
                } catch (_) {}

                const pop = window.open('', 'PureMailLiveMonitor', 'width=340,height=195,left=24,top=24');
                if (pop) {
                    this._pipWin = pop;
                    pop.document.write(initHtml);
                    pop.document.close();
                    this.toast('Floating alert window opened');
                } else {
                    this.toast('Allow popups in browser bar to open floating monitor');
                }
            },

            pushToFloatingMonitor(sender, subject, snippet, accountEmail, compositeKey) {
                if (!this._pipWin || this._pipWin.closed) return;
                try {
                    const doc = this._pipWin.document;
                    const totalUnread = this.accounts.reduce((s, a) => s + (Number(a.unread) || 0), 0);
                    const cnt = doc.getElementById('cnt');
                    if (cnt) cnt.textContent = `${totalUnread} unread`;
                    const box = doc.getElementById('box');
                    if (box) {
                        box.innerHTML = `
                            <div style="font-size:10px;color:#34d399;font-weight:700;">NEW MAIL • ${esc(accountEmail)}</div>
                            <div class="sub">${esc(sender)} — ${esc(subject)}</div>
                            <div class="snip">${esc(snippet || '')}</div>
                            <button id="openBtn">Open in PureMail</button>
                        `;
                        doc.getElementById('openBtn').onclick = () => {
                            try { window.focus(); } catch (_) {}
                            if (compositeKey) this.openThread(compositeKey);
                        };
                    }
                    this._pipWin.focus();
                } catch (_) {}
            },

            async fireNativeOSNotification(title, body, compositeKey = '', tag = '') {
                if (this.prefs.desktopAlerts === false || !('Notification' in window)) return false;

                if (Notification.permission === 'default') {
                    try {
                        await Notification.requestPermission();
                        this.syncNotificationButtonsUI();
                    } catch (_) {}
                }
                if (Notification.permission !== 'granted') return false;

                const uniqueTag = tag || `pm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

                // 1. Primary Desktop OS Notification (omit data: URI icon so Windows Action Center & Chrome never drop it)
                try {
                    const n = new Notification(title, {
                        body,
                        tag: uniqueTag,
                        renotify: true,
                        requireInteraction: true,
                        silent: false
                    });
                    n.onclick = () => {
                        try { window.focus(); } catch (_) {}
                        if (compositeKey) this.openThread(compositeKey);
                        try { n.close(); } catch (_) {}
                    };
                    return true;
                } catch (_) {}

                // 2. Mobile / PWA ServiceWorkerRegistration fallback
                try {
                    const reg = this.swReg || await navigator.serviceWorker?.getRegistration?.();
                    if (reg && typeof reg.showNotification === 'function') {
                        await reg.showNotification(title, {
                            body,
                            tag: uniqueTag,
                            renotify: true,
                            requireInteraction: true,
                            vibrate: [250, 100, 250, 100, 350],
                            data: { compositeKey }
                        });
                        return true;
                    }
                } catch (_) {}

                return false;
            },

            async notifyNewMessages(arr) {
                if (this.prefs.notifications === false) return;
                if (this.prefs.sound !== false) playChime();

                const first = arr[0];
                const lastM = first.messages[first.messages.length - 1];
                const senderLabel = lastM?.senderName || lastM?.senderEmail || first.accountEmail;
                const osTitle = arr.length > 1
                    ? `${arr.length} New Emails — ${senderLabel}`
                    : `New Mail from ${senderLabel}`;
                const osBody = `${first.subject}
${(first.snippet || '').slice(0, 110)}`;

                if (document.visibilityState !== 'visible') {
                    this.startTitleFlash(senderLabel, first.subject);
                }

                // High-visibility In-App Floating Banner (visible on Desktop & Mobile even if OS permissions are blocked)
                const stack = document.getElementById('newMailStack');
                const card = document.createElement('div');
                card.className = 'pointer-events-auto p-3.5 rounded-2xl bg-slate-900 text-white shadow-2xl border-2 border-emerald-500 animate-slide-up space-y-1.5 text-xs';
                card.innerHTML = `
                    <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-emerald-400 flex items-center gap-1.5"><i class="ph-bold ph-bell-ringing text-sm"></i> ${arr.length > 1 ? `${arr.length} New Messages` : 'Incoming Mail'}</span>
                        <span class="text-[10px] text-slate-400 truncate max-w-[120px]">${esc(first.accountEmail)}</span>
                        <button type="button" class="close-notif text-slate-400 hover:text-white p-0.5"><i class="ph-bold ph-x"></i></button>
                    </div>
                    <div class="font-bold text-white truncate">${esc(senderLabel)}</div>
                    <div class="text-slate-200 font-medium truncate">${esc(first.subject)}</div>
                    <div class="text-[11px] text-slate-400 truncate">${esc(first.snippet || '')}</div>
                    <button type="button" class="open-btn mt-1 w-full py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm">Open Conversation</button>
                `;
                card.querySelector('.close-notif').onclick = () => card.remove();
                card.querySelector('.open-btn').onclick = () => {
                    if (first.compositeKey) this.openThread(first.compositeKey);
                    card.remove();
                };
                stack.appendChild(card);
                setTimeout(() => card.remove(), 12000);

                // Update Floating Always-On-Top Monitor if open
                this.pushToFloatingMonitor(senderLabel, first.subject, first.snippet || '', first.accountEmail, first.compositeKey || '');

                // Fire Native Desktop & Mobile OS Notification
                const osSent = await this.fireNativeOSNotification(osTitle, osBody, first.compositeKey || '', `pm-${first.id || Date.now()}`);
                if (!osSent && document.visibilityState === 'visible') {
                    const reason = location.protocol === 'file:'
                        ? 'Opened as a local file:// — host on localhost/HTTPS or click "Open Mini Monitor" in the bell menu for cross-window popups.'
                        : (Notification.permission !== 'granted'
                            ? 'Browser OS notification permission is blocked. Click the lock/tune icon in your address bar → Allow Notifications.'
                            : 'OS notification suppressed by browser/OS — use "Open Mini Monitor" in the bell menu.');
                    this.toast(reason);
                }
            },

            testNotification() {
                this.notifyNewMessages([{
                    compositeKey: this.activeKey || this.threads[0]?.compositeKey || '',
                    accountEmail: this.accounts[0]?.email || 'you@gmail.com',
                    subject: 'PureMail Live Notification & Chime Test',
                    snippet: 'If you see a system toast outside the browser, OS popups are working!',
                    messages: [{ senderName: 'PureMail Workspace' }]
                }]);
            },

            testBackgroundNotification() {
                this.toast('Switch to another window or tab now — alert fires in 3 seconds…');
                setTimeout(() => this.testNotification(), 3000);
            },

            updateDocTitle() {
                const total = this.accounts.reduce((s, a) => s + (Number(a.unread) || 0), 0);
                document.title = total > 0 ? `(${total}) PureMail — Live Gmail` : 'PureMail — Live Gmail Workspace';
            },

};
