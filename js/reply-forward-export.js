// PureMail v45 — Inline Reply, Forward Chain Editor, Document Viewer & History Export
import { doc, esc, formatInboxDateTime, sleep, extractCleanEmailList, formatEmailsOnly, b64EncodeUtf8, encodeMimeSubject, encodeStandardBase64Wrapped, serializeGmailMimePartToEml, normalizeInlineBodyAttachmentChips } from './shared.js?v=58';

export const replyForwardExportMethods = {
            // =====================================================================
            // REPLY, FORWARD, DRAFTS, SIGNATURES & SEND PIPELINE
            // =====================================================================
            getInlineTargetMessage(t) {
                if (!t?.messages?.length) return {};
                if (this.inlineReplyState?.msgId) {
                    const found = t.messages.find(m => m.id === this.inlineReplyState.msgId);
                    if (found) return found;
                }
                return [...t.messages].reverse().find(m => !m.isDraft) || t.messages[t.messages.length - 1] || {};
            },

            canReplyAllToMessage(msg) {
                if (!msg || msg.isDraft) return false;
                const recipients = extractCleanEmailList([msg.to, msg.cc, msg.bcc].filter(Boolean).join(', '));
                return recipients.length > 1;
            },

            extractOwnReplyBodyHtml(rawBodyHtml, stripTrailingThreadQuotes = false) {
                if (!rawBodyHtml) return '<p></p>';
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const root = doc.querySelector('.gmail-html-body') || doc.body;
                    if (stripTrailingThreadQuotes) {
                        const clone = root.cloneNode(true);

                        // 0. Plain-text email quote tail stripping (e.g. "On ... wrote:\n> ...", "---------- Forwarded message ---------", or "-----Original Message-----")
                        const plainPre = clone.children.length === 1 && clone.firstElementChild?.classList?.contains('whitespace-pre-wrap')
                            ? clone.firstElementChild
                            : null;
                        if (plainPre) {
                            let txt = plainPre.textContent || '';
                            const patterns = [
                                /\r?\n\s*On\s+[\s\S]{3,280}?wrote:\s*\r?\n[\s\S]*$/i,
                                /\r?\n\s*-{4,}\s*(?:Forwarded message|Original Message)\s*-{4,}[\s\S]*$/i,
                                /\r?\n\s*Begin forwarded message:\s*\r?\n[\s\S]*$/i,
                                /\r?\n\s*_{8,}\s*\r?\n\s*From:\s+[\s\S]*$/i
                            ];
                            for (const rx of patterns) {
                                const stripped = txt.replace(rx, '').trimEnd();
                                if (stripped.trim().length > 0 && stripped.length < txt.length) {
                                    txt = stripped;
                                    break;
                                }
                            }
                            plainPre.textContent = txt;
                            return clone.innerHTML;
                        }

                        // 1. Remove standard Gmail, Yahoo, ProtonMail, Zoho & PureMail trailing thread-quote / step-history containers
                        clone.querySelectorAll('.gmail_quote, .gmail_quote_container, .gmail_extra, .yahoo_quoted, .protonmail_quote, .zoho_quote, blockquote.iosymail, .pm-fwd-history, .pm-step-history').forEach(q => q.remove());

                        // 2. Remove Outlook #appendonsend / #divRplyFwdMsg / Word MSO border-top From:/Sent: or inline Forwarded Message markers
                        let outlookMarker = clone.querySelector('#divRplyFwdMsg, #appendonsend');
                        if (!outlookMarker) {
                            outlookMarker = [...clone.querySelectorAll('div[style*="border-top"], hr, div, p')].find(el => {
                                if (el === clone) return false;
                                const checkTxt = ((el.tagName === 'HR' ? el.nextElementSibling?.textContent : el.textContent) || '').trim();
                                if (el.tagName === 'HR' || (el.getAttribute('style') || '').includes('border-top')) {
                                    return /^From:\s+.+(Sent|Date):\s+/is.test(checkTxt);
                                }
                                return /^(?:-{4,}\s*(?:Forwarded message|Original Message)\s*-{4,}|Begin forwarded message:)/i.test(checkTxt) && checkTxt.length < 600;
                            }) || null;
                        }
                        if (outlookMarker && outlookMarker.parentElement) {
                            let cur = outlookMarker;
                            if (cur.previousElementSibling?.tagName === 'HR') cur.previousElementSibling.remove();
                            while (cur) {
                                const nxt = cur.nextSibling;
                                cur.remove();
                                cur = nxt;
                            }
                        }

                        // 3. Remove trailing Apple Mail / Thunderbird blockquote[type="cite"] OR blockquote/div preceded by "On ... wrote:"
                        [...clone.querySelectorAll('blockquote')].forEach(bq => {
                            const isCite = bq.getAttribute('type') === 'cite';
                            const prev = bq.previousElementSibling;
                            const prevTxt = (prev?.textContent || '').trim();
                            const hasWroteIntro = /wrote:\s*$/i.test(prevTxt) && prevTxt.length < 300;
                            const prevIsQuoteSubj = Boolean(prev?.classList?.contains('pm-quote-subj'));
                            if (isCite || hasWroteIntro || prevIsQuoteSubj) {
                                if (prevIsQuoteSubj) {
                                    const beforeSubj = prev.previousElementSibling;
                                    if (beforeSubj && /wrote:\s*$/i.test((beforeSubj.textContent || '').trim())) beforeSubj.remove();
                                    prev.remove();
                                } else if (hasWroteIntro && prev) {
                                    prev.remove();
                                }
                                bq.remove();
                            }
                        });

                        // Trim trailing empty <br> or empty wrapper divs left behind
                        while (clone.lastElementChild && (clone.lastElementChild.tagName === 'BR' || (!(clone.lastElementChild.textContent || '').trim() && !clone.lastElementChild.querySelector('img, table, hr')))) {
                            clone.lastElementChild.remove();
                        }
                        const hasOwnVisibleContent = (clone.textContent || '').replace(/\u00a0/g, ' ').trim().length > 0 || Boolean(clone.querySelector('img, table, hr'));
                        if (hasOwnVisibleContent) {
                            return clone.innerHTML;
                        }
                    }

                    // For single-message threads or messages whose only content is a quoted chain, make nested quote blocks individually crossable too!
                    root.querySelectorAll('.gmail_quote, blockquote[type="cite"]').forEach(qEl => {
                        if (qEl.tagName === 'BLOCKQUOTE' && qEl.parentElement?.classList?.contains('gmail_quote')) return;
                        qEl.classList.add('pm-fwd-nested-quote');
                        if (!qEl.style.position) qEl.style.position = 'relative';
                        if (!qEl.querySelector(':scope > [data-pm-remove-nested-quote]')) {
                            const btn = doc.createElement('span');
                            btn.className = 'pm-fwd-ctrl';
                            btn.setAttribute('contenteditable', 'false');
                            btn.setAttribute('data-pm-remove-nested-quote', '1');
                            btn.setAttribute('title', 'Cross out this quoted reply from forward');
                            btn.style.cssText = 'float:right;margin:0 0 4px 8px;padding:1px 7px;border-radius:9999px;font-size:10.5px;font-weight:600;line-height:1.4;display:inline-flex;align-items:center;gap:3px;';
                            btn.innerHTML = '&times; Remove quote';
                            qEl.insertBefore(btn, qEl.firstChild);
                        }
                    });
                    return root.innerHTML;
                } catch (_) {
                    return rawBodyHtml;
                }
            },

            extractEmbeddedQuotedStepsFromBody(rawBodyHtml, defaultSubject = '') {
                if (!rawBodyHtml) return [];
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const root = doc.querySelector('.gmail-html-body') || doc.body;
                    const steps = [];
                    const seenBodySigs = new Set();

                    // Collect nested quote blocks from deepest (earliest message) to shallowest (most recent quoted message)
                    const bqs = [...root.querySelectorAll('blockquote.gmail_quote, blockquote[type="cite"], .pm-step-history-card')];
                    if (!bqs.length) return [];

                    const orderedOldestFirst = [...bqs].reverse();
                    orderedOldestFirst.forEach((node) => {
                        const clone = node.cloneNode(true);
                        clone.querySelectorAll('blockquote, .gmail_quote, .gmail_quote_container, .pm-step-history-card, .pm-fwd-history').forEach(sub => sub.remove());
                        const cleanTxt = (clone.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                        if (!cleanTxt && !clone.querySelector('img, table')) return;
                        const sig = cleanTxt.slice(0, 180).toLowerCase();
                        if (sig && seenBodySigs.has(sig)) return;
                        if (sig) seenBodySigs.add(sig);

                        let attrLine = '';
                        let subjLine = defaultSubject;
                        const prev = node.previousElementSibling;
                        if (prev?.classList?.contains('pm-quote-subj')) {
                            subjLine = (prev.querySelector('.pm-quote-subj-val')?.textContent || prev.textContent || '').replace(/^Subject:\s*/i, '').trim() || defaultSubject;
                            const beforePrev = prev.previousElementSibling;
                            if (beforePrev) attrLine = (beforePrev.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                        } else if (prev && (prev.classList?.contains('gmail_attr') || /wrote:\s*$/i.test((prev.textContent || '').trim()))) {
                            attrLine = (prev.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                        }

                        steps.push({
                            attrLine: attrLine || 'Earlier message in chain:',
                            subject: subjLine || defaultSubject || '(No Subject)',
                            bodyHtml: clone.innerHTML.trim()
                        });
                    });
                    return steps;
                } catch (_) {
                    return [];
                }
            },

            buildSingleForwardItemHtml(t, m, orderIdx, stepNumber, totalVisibleSteps) {
                // Always strip trailing quoted/forwarded echoes so each step shows ONLY its own message content (zero repetition!)
                const cleanMsgHtml = this.extractOwnReplyBodyHtml(m.bodyHtml, true);
                const senderLabel = m.senderName || m.senderEmail || 'Sender';
                const isFirstStep = stepNumber === 1;
                const circleBadgeHtml = `<span class="pm-step-badge" data-pm-step-circle="1" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;min-width:20px;border-radius:9999px;border:1.5px solid #6366f1;background-color:#eef2ff;color:#4338ca;font-size:10.5px;font-weight:700;line-height:1;margin-right:6px;">${stepNumber}</span>`;
                const headingText = isFirstStep
                    ? `Original Message`
                    : `Reply from ${senderLabel}`;
                const genuineMsgAtts = (m.attachments || []).filter(a => a && !a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/')));
                const origAttsHtml = genuineMsgAtts.length ? `
                    <div class="pm-fwd-orig-atts" style="margin-top:4px;line-height:1.6;">
                        <strong style="font-weight:600;color:#64748b;">Attachments:</strong>
                        ${genuineMsgAtts.map(a => `<span class="pm-fwd-hist-att-chip" data-pm-hist-att="${esc(a.name)}" data-pm-hist-mid="${esc(m.id)}" style="display:inline-block;margin:1px 4px 1px 0;padding:1px 7px;border-radius:6px;border:1px solid #cbd5e1;background-color:#f8fafc;color:#334155;font-size:11px;font-weight:600;">&#128206; ${esc(a.name)}${a.size ? ` <span style="font-weight:400;color:#64748b;">(${esc(a.size)})</span>` : ''}</span>`).join('')}
                    </div>
                ` : '';
                const removeBtnHtml = `
                    <span class="pm-fwd-ctrl" contenteditable="false" data-pm-remove-fwd="${esc(m.id)}" title="Remove this step from the forwarded chain" style="float:right;margin:0 0 4px 8px;padding:2px 8px;border-radius:9999px;font-size:11px;font-weight:600;line-height:1.35;display:inline-flex;align-items:center;gap:4px;">
                        <span style="font-size:13px;line-height:1;">&times;</span><span>Remove</span>
                    </span>
                `;
                return `
                    <div class="pm-fwd-item" data-pm-fwd-id="${esc(m.id)}" data-pm-fwd-order="${orderIdx}" data-pm-fwd-sender="${esc(senderLabel)}" style="margin-top:${isFirstStep ? '6px' : '12px'};padding:10px 12px;border-radius:10px;border:1px solid #e2e8f0;border-left:3px solid #6366f1;background-color:#f8fafc;">
                        <div style="font-size:12px;color:#475569;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid #e2e8f0;line-height:1.45;">
                            ${removeBtnHtml}
                            <div style="margin-bottom:3px;display:flex;align-items:center;">${circleBadgeHtml}<strong data-pm-fwd-heading="1" style="color:#4338ca;font-size:11.5px;font-weight:700;">${esc(headingText)}</strong></div>
                            <div><strong style="color:#64748b;">From:</strong> <strong>${esc(m.senderName)}</strong>${m.senderEmail ? ` &lt;${esc(m.senderEmail)}&gt;` : ''}</div>
                            <div><strong style="color:#64748b;">Date:</strong> ${esc(m.timestamp)}</div>
                            <div><strong style="color:#64748b;">Subject:</strong> <span style="font-weight:600;color:#1e293b;">${esc(m.subject || t.subject)}</span></div>
                            <div><strong style="color:#64748b;">To:</strong> ${esc(m.to || t.accountEmail)}</div>
                            ${m.cc ? `<div><strong style="color:#64748b;">Cc:</strong> ${esc(m.cc)}</div>` : ''}
                            ${origAttsHtml}
                        </div>
                        <div class="pm-fwd-item-body" style="clear:both;color:#0f172a;">${cleanMsgHtml}</div>
                    </div>
                `;
            },

            buildForwardedThreadHtml(t, upToMsg = null) {
                const fullList = (t.messages || []).filter(m => !m.isDraft);
                let list = fullList.length ? [...fullList] : [...(t.messages || [])];

                // If forwarding a single message that itself contains nested reply history, expand those embedded quotes into clean step-by-step cards!
                if (list.length === 1 && list[0]?.bodyHtml) {
                    const embeddedSteps = this.extractEmbeddedQuotedStepsFromBody(list[0].bodyHtml, list[0].subject || t.subject);
                    if (embeddedSteps.length > 0) {
                        const syntheticEarlier = embeddedSteps.map((st, sIdx) => ({
                            id: `${list[0].id}_hist_${sIdx}`,
                            senderName: st.attrLine.replace(/^On\s+.+?\s+at\s+.+?\s+/i, '').replace(/\s*wrote:\s*$/i, '').trim() || 'Sender',
                            senderEmail: '',
                            timestamp: (st.attrLine.match(/^On\s+(.+?)\s+(?:at\s+.+?\s+)?[^<]+wrote:/i)?.[1] || st.attrLine),
                            subject: st.subject || list[0].subject || t.subject,
                            to: list[0].senderEmail || t.accountEmail,
                            cc: '',
                            bodyHtml: st.bodyHtml,
                            attachments: []
                        }));
                        list = [...syntheticEarlier, list[0]];
                    }
                }

                const targetIdx = upToMsg ? list.findIndex(m => m.id === upToMsg.id) : -1;
                const initialRemoved = new Set();
                if (targetIdx >= 0 && targetIdx < list.length - 1) {
                    list.slice(targetIdx + 1).forEach(laterM => initialRemoved.add(laterM.id));
                }

                const totalKept = list.filter(m => !initialRemoved.has(m.id)).length;
                const cachedHtml = {};
                let keptVisibleIdx = 0;
                const itemsMeta = list.map((m, idx) => {
                    const isInitiallyKept = !initialRemoved.has(m.id);
                    const stepNum = isInitiallyKept ? (++keptVisibleIdx) : (idx + 1);
                    const itemHtml = this.buildSingleForwardItemHtml(t, m, idx, stepNum, totalKept);
                    cachedHtml[m.id] = itemHtml;
                    return {
                        id: m.id,
                        order: idx,
                        sender: m.senderName || m.senderEmail || `Message ${idx + 1}`,
                        timestamp: m.timestamp || '',
                        attachments: (m.attachments || []).filter(a => a && !a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/')))
                    };
                });
                this.inlineFwdChain = {
                    threadKey: t.compositeKey,
                    items: itemsMeta,
                    removedIds: initialRemoved,
                    cachedHtml
                };
                const blocks = itemsMeta.filter(it => !initialRemoved.has(it.id)).map(it => cachedHtml[it.id]).join('');
                const hdrBanner = `<div class="pm-fwd-chain-title" style="font-size:11.5px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">---------- Forwarded Conversation History ---------</div>`;
                return `<p><br></p>${this.getSignatureBlockHtml(t.accountEmail, 'reply')}<div class="pm-fwd-history" style="margin-top:16px;">${hdrBanner}${blocks}</div>`;
            },

            getFwdChainStateForEditor(editorId) {
                return editorId === 'composeEditor' ? this.composeFwdChain : this.inlineFwdChain;
            },

            refreshForwardedChainHeaders(editorEl) {
                if (!editorEl) return;
                const hist = editorEl.querySelector('.pm-fwd-history');
                if (!hist) return;
                const remaining = [...hist.querySelectorAll(':scope > .pm-fwd-item')];
                if (remaining.length === 0) {
                    hist.style.display = 'none';
                    return;
                }
                hist.style.display = '';
                remaining.forEach((itemEl, idx) => {
                    itemEl.style.marginTop = idx === 0 ? '6px' : '12px';
                    const circleEl = itemEl.querySelector('[data-pm-step-circle]');
                    if (circleEl) circleEl.textContent = String(idx + 1);
                    const headingEl = itemEl.querySelector('[data-pm-fwd-heading]');
                    if (headingEl) {
                        const sender = itemEl.getAttribute('data-pm-fwd-sender') || 'Sender';
                        headingEl.textContent = idx === 0
                            ? 'Original Message'
                            : `Reply from ${sender}`;
                    }
                });
            },

            syncFwdAttachmentsAfterChainChange(editorId) {
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!chain) return;
                const keptAttKeys = new Set();
                const allChainAttKeys = new Set();
                chain.items.forEach(it => {
                    (it.attachments || []).forEach(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        allChainAttKeys.add(key);
                        if (!chain.removedIds.has(it.id)) keptAttKeys.add(key);
                    });
                });
                if (editorId === 'inlineReplyEditor') {
                    const removedInlineSet = this.inlineRemovedAttKeys instanceof Set ? this.inlineRemovedAttKeys : new Set();
                    this.inlineFwdAtts = this.inlineFwdAtts.filter(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        if (removedInlineSet.has(key) || (a._attUid && removedInlineSet.has(a._attUid))) return false;
                        return !allChainAttKeys.has(key) || keptAttKeys.has(key);
                    });
                    // Re-add any restored message attachments not currently in inlineFwdAtts (unless user explicitly deleted that file)
                    const existingKeys = new Set(this.inlineFwdAtts.map(a => `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`));
                    chain.items.forEach(it => {
                        if (!chain.removedIds.has(it.id)) {
                            (it.attachments || []).forEach(a => {
                                const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                                if (!existingKeys.has(key) && !removedInlineSet.has(key) && !(a._attUid && removedInlineSet.has(a._attUid))) {
                                    existingKeys.add(key);
                                    this.inlineFwdAtts.push({ ...a });
                                }
                            });
                        }
                    });
                    this.renderInlineFwdAtts();
                } else if (editorId === 'composeEditor') {
                    const removedSet = this.composeRemovedAttKeys instanceof Set ? this.composeRemovedAttKeys : new Set();
                    const chainAcc = chain.threadKey?.includes('::') ? chain.threadKey.split('::')[0] : '';
                    this.composeAtts = this.composeAtts.filter(a => {
                        const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                        if (removedSet.has(key) || (a._attUid && removedSet.has(a._attUid))) return false;
                        return !allChainAttKeys.has(key) || keptAttKeys.has(key);
                    });
                    const existingCompKeys = new Set(this.composeAtts.map(a => `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`));
                    chain.items.forEach(it => {
                        if (!chain.removedIds.has(it.id)) {
                            (it.attachments || []).forEach(a => {
                                const key = `${a.messageId || ''}::${a.attachmentId || ''}::${a.name || ''}`;
                                if (!existingCompKeys.has(key) && !removedSet.has(key) && !(a._attUid && removedSet.has(a._attUid))) {
                                    existingCompKeys.add(key);
                                    this.composeAtts.push({
                                        ...a,
                                        _attUid: a._attUid || `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                                        sourceAccountEmail: a.sourceAccountEmail || chainAcc || document.getElementById('compFrom')?.value || ''
                                    });
                                }
                            });
                        }
                    });
                    this.renderCompAtts();
                }
            },

            removeForwardedChainMessage(editorId, msgId) {
                const ed = document.getElementById(editorId);
                if (!ed || !msgId) return;
                const chain = this.getFwdChainStateForEditor(editorId);
                const itemEl = ed.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(msgId)}"]`);
                if (itemEl) {
                    if (chain) {
                        chain.cachedHtml[msgId] = itemEl.outerHTML;
                        chain.removedIds.add(msgId);
                    }
                    itemEl.remove();
                } else if (chain) {
                    chain.removedIds.add(msgId);
                }
                this.refreshForwardedChainHeaders(ed);
                this.syncFwdAttachmentsAfterChainChange(editorId);
                this.renderForwardChainBar(editorId);
                this.syncEditorContentBuffer(editorId);
                this.toast('Removed reply from forwarded chain');
            },

            restoreForwardedChainMessage(editorId, msgId) {
                const ed = document.getElementById(editorId);
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!ed || !chain || !msgId) return;
                const meta = chain.items.find(it => it.id === msgId);
                const html = chain.cachedHtml[msgId];
                if (!meta || !html) return;

                let hist = ed.querySelector('.pm-fwd-history');
                if (!hist) {
                    hist = document.createElement('div');
                    hist.className = 'pm-fwd-history';
                    hist.style.marginTop = '16px';
                    ed.appendChild(hist);
                }
                hist.style.display = '';

                if (!hist.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(msgId)}"]`)) {
                    const temp = document.createElement('div');
                    temp.innerHTML = html.trim();
                    const newNode = temp.firstElementChild;
                    if (newNode) {
                        const nextSiblingNode = [...hist.querySelectorAll(':scope > .pm-fwd-item')].find(el => {
                            const ord = Number(el.getAttribute('data-pm-fwd-order') || 0);
                            return ord > meta.order;
                        });
                        if (nextSiblingNode) hist.insertBefore(newNode, nextSiblingNode);
                        else hist.appendChild(newNode);
                    }
                }

                chain.removedIds.delete(msgId);
                this.refreshForwardedChainHeaders(ed);
                this.syncFwdAttachmentsAfterChainChange(editorId);
                this.renderForwardChainBar(editorId);
                this.syncEditorContentBuffer(editorId);
                this.toast(`Restored reply from ${meta.sender}`);
            },

            restoreAllForwardedChainMessages(editorId) {
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!chain) return;
                [...chain.removedIds].forEach(mid => this.restoreForwardedChainMessage(editorId, mid));
            },

            removeNestedQuoteBlock(editorId, btnEl) {
                const ed = document.getElementById(editorId);
                const quoteWrap = btnEl?.closest?.('.pm-fwd-nested-quote, .gmail_quote, blockquote');
                if (!ed || !quoteWrap || !ed.contains(quoteWrap)) return;
                const prev = quoteWrap.previousElementSibling;
                if (prev && /wrote:\s*$/i.test((prev.textContent || '').trim()) && (prev.textContent || '').length < 220) {
                    prev.remove();
                }
                quoteWrap.remove();
                this.syncEditorContentBuffer(editorId);
                this.toast('Removed quoted reply from forward');
            },

            renderForwardChainBar(editorId) {
                const isComp = editorId === 'composeEditor';
                const barEl = document.getElementById(isComp ? 'compFwdChainBar' : 'inlineFwdChainBar');
                const chain = this.getFwdChainStateForEditor(editorId);
                if (!barEl) return;

                if (!chain || !chain.items?.length || (chain.items.length <= 1 && chain.removedIds.size === 0)) {
                    barEl.innerHTML = '';
                    barEl.classList.add('hidden');
                    return;
                }

                const ed = document.getElementById(editorId);
                // Reconcile removedIds in case user deleted a block manually with Backspace
                if (ed) {
                    chain.items.forEach(it => {
                        const present = Boolean(ed.querySelector(`.pm-fwd-item[data-pm-fwd-id="${CSS.escape(it.id)}"]`));
                        if (!present && chain.cachedHtml[it.id]) chain.removedIds.add(it.id);
                    });
                }

                const keptCount = chain.items.filter(it => !chain.removedIds.has(it.id)).length;
                const hasRemoved = chain.removedIds.size > 0;

                const pillsHtml = chain.items.map((it, idx) => {
                    const removed = chain.removedIds.has(it.id);
                    const shortSender = (it.sender || '').split('@')[0].slice(0, 18);
                    if (removed) {
                        return `
                            <button type="button" onclick="app.restoreForwardedChainMessage('${editorId}', '${esc(it.id)}')" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-500/15 border border-dashed border-slate-300 dark:border-slate-700 text-[11px] text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors" title="Removed from forward — click to restore">
                                <span class="line-through">#${idx + 1} ${esc(shortSender)}</span>
                                <i class="ph-bold ph-arrow-counter-clockwise text-[10px] text-emerald-600 dark:text-emerald-400"></i>
                            </button>
                        `;
                    }
                    return `
                        <span class="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-indigo-50/80 dark:bg-emerald-500/15 border border-indigo-200/80 dark:border-emerald-500/30 text-[11px] font-medium text-brand-700 dark:text-emerald-300">
                            <span>#${idx + 1} ${esc(shortSender)}</span>
                            <button type="button" onclick="app.removeForwardedChainMessage('${editorId}', '${esc(it.id)}')" class="w-4 h-4 rounded-full hover:bg-rose-500 hover:text-white text-slate-400 inline-flex items-center justify-center transition-colors" title="Cross out this reply from forward">
                                <i class="ph-bold ph-x text-[9px]"></i>
                            </button>
                        </span>
                    `;
                }).join('');

                barEl.innerHTML = `
                    <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span class="font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1 mr-0.5">
                            <i class="ph-bold ph-git-commit text-brand-600 dark:text-brand-400"></i>
                            <span>Chain (${keptCount}/${chain.items.length}):</span>
                        </span>
                        ${pillsHtml}
                        ${hasRemoved ? `<button type="button" onclick="app.restoreAllForwardedChainMessages('${editorId}')" class="ml-auto text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline">Restore all</button>` : ''}
                    </div>
                `;
                barEl.classList.remove('hidden');
            },

            setReplyMode(mode) {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                const targetMsg = t ? this.getInlineTargetMessage(t) : null;
                const allowReplyAll = this.canReplyAllToMessage(targetMsg);
                if (mode === 'replyAll' && !allowReplyAll) {
                    mode = 'reply';
                }
                this.replyMode = mode;

                const rmReplyAllBtn = document.getElementById('inlineRmReplyAllBtn');
                if (rmReplyAllBtn) {
                    rmReplyAllBtn.classList.toggle('hidden', !allowReplyAll);
                }

                document.querySelectorAll('.rm-btn').forEach(b => {
                    if (b.id === 'inlineRmReplyAllBtn' && !allowReplyAll) return;
                    const on = b.dataset.rm === mode;
                    b.className = on
                        ? 'rm-btn px-2.5 py-1 rounded-lg font-semibold bg-brand-600 text-white inline-flex items-center gap-1'
                        : 'rm-btn px-2.5 py-1 rounded-lg font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 inline-flex items-center gap-1';
                });

                if (!t) return;
                const isMsgScoped = this.inlineReplyState?.scope === 'msg' && Boolean(targetMsg?.id);
                const fwdFields = document.getElementById('inlineFwdFields');
                const ed = document.getElementById('inlineReplyEditor');
                const sendLbl = document.getElementById('inlineSendLabel');
                const targetHint = document.getElementById('inlineReplyTargetHint');
                document.getElementById('inlineFromHint').textContent = `From: ${t.accountEmail}`;

                if (mode === 'forward') {
                    this.inlineRemovedAttKeys = new Set();
                    fwdFields.classList.remove('hidden');
                    sendLbl.textContent = isMsgScoped ? 'Forward Message' : 'Forward Conversation';
                    if (targetHint) targetHint.textContent = isMsgScoped ? `Forwarding message from ${targetMsg.senderName || targetMsg.senderEmail}` : 'Forwarding conversation';
                    ed.innerHTML = this.buildForwardedThreadHtml(t, isMsgScoped ? targetMsg : null);
                    this.inlineFwdAtts = [];
                    this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                    this.inlineFwdAtts = this.inlineFwdAtts.map(a => ({ ...a, sourceAccountEmail: a.sourceAccountEmail || t.accountEmail }));
                    this.renderInlineFwdAtts();
                    this.renderForwardChainBar('inlineReplyEditor');

                    if (!t.fullLoaded || t.schemaV !== 2) {
                        this.fetchThreadSummary(t.accountEmail, t.id, 'full', true).then(fullT => {
                            if (!fullT || this.replyMode !== 'forward' || this.activeKey !== fullT.compositeKey) return;
                            this.replaceThreadEverywhere(fullT);
                            const freshTarget = this.getInlineTargetMessage(fullT);
                            // Preserve any intro text typed above .pm-fwd-history before full thread finished hydrating
                            const typedLeadDoc = new DOMParser().parseFromString(ed.innerHTML, 'text/html');
                            typedLeadDoc.querySelectorAll('[data-pm-sig], .pm-fwd-history').forEach(n => n.remove());
                            const hasTypedIntro = Boolean(typedLeadDoc.body.textContent?.trim() || typedLeadDoc.body.querySelector('img, table'));
                            const rebuiltHtml = this.buildForwardedThreadHtml(fullT, isMsgScoped ? freshTarget : null);
                            if (hasTypedIntro) {
                                const rDoc = new DOMParser().parseFromString(rebuiltHtml, 'text/html');
                                const firstP = rDoc.body.firstElementChild;
                                if (firstP && firstP.tagName === 'P' && !firstP.textContent.trim()) firstP.remove();
                                ed.innerHTML = typedLeadDoc.body.innerHTML + rDoc.body.innerHTML;
                            } else {
                                ed.innerHTML = rebuiltHtml;
                            }
                            this.inlineFwdAtts = [];
                            this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                            this.inlineFwdAtts = this.inlineFwdAtts.map(a => ({ ...a, sourceAccountEmail: a.sourceAccountEmail || fullT.accountEmail }));
                            this.renderInlineFwdAtts();
                            this.renderForwardChainBar('inlineReplyEditor');
                        }).catch(() => {});
                    }
                } else {
                    fwdFields.classList.add('hidden');
                    this.inlineFwdChain = null;
                    this.renderForwardChainBar('inlineReplyEditor');
                    sendLbl.textContent = mode === 'replyAll' ? 'Send Reply All' : 'Send Reply';
                    const isOwnSent = (targetMsg.senderEmail || '').toLowerCase() === (t.accountEmail || '').toLowerCase();
                    if (mode === 'replyAll') {
                        const baseTo = isOwnSent ? (formatEmailsOnly(targetMsg.to) || t.accountEmail) : (formatEmailsOnly(targetMsg.replyTo || targetMsg.senderEmail) || targetMsg.senderEmail || '');
                        const extraCc = extractCleanEmailList(`${targetMsg.to || ''}, ${targetMsg.cc || ''}`)
                            .filter(em => em !== (t.accountEmail || '').toLowerCase() && !extractCleanEmailList(baseTo).includes(em));
                        if (targetHint) targetHint.textContent = [baseTo ? `To: ${baseTo}` : '', extraCc.length ? `Cc: ${extraCc.join(', ')}` : ''].filter(Boolean).join(' • ');
                    } else {
                        const singleOwnTo = extractCleanEmailList(targetMsg.to || '')[0] || targetMsg.to || targetMsg.senderEmail || '';
                        const recipPreview = isOwnSent ? singleOwnTo : (targetMsg.senderName || targetMsg.senderEmail || '');
                        if (targetHint) targetHint.textContent = recipPreview ? `To: ${recipPreview}` : '';
                    }
                    this.inlineFwdAtts = [];
                    this.renderInlineFwdAtts();
                    if (!ed.innerText.trim() || ed.querySelector('.pm-fwd-history')) {
                        ed.innerHTML = `<p><br></p>${this.getSignatureBlockHtml(t.accountEmail, 'reply')}`;
                    }
                }
                this.updateInlineSigButtonLabel();
            },

            attachInlineFiles(event) {
                const files = Array.from(event.target.files || []);
                if (!files.length) return;
                let remaining = files.length;
                files.forEach(f => {
                    const r = new FileReader();
                    r.onload = () => {
                        const b64 = String(r.result).split(',')[1] || '';
                        const kb = Math.max(1, Math.round(f.size / 1024));
                        this.inlineAtts.push({
                            name: f.name,
                            size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                            mimeType: f.type || 'application/octet-stream',
                            base64Data: b64
                        });
                        remaining--;
                        this.renderInlineFwdAtts({ focusLatest: remaining <= 0 });
                    };
                    r.readAsDataURL(f);
                });
                event.target.value = '';
            },

            removeInlineAttachment(kind, idx) {
                if (kind === 'fwd') {
                    const removed = this.inlineFwdAtts[idx];
                    if (removed) {
                        if (!(this.inlineRemovedAttKeys instanceof Set)) this.inlineRemovedAttKeys = new Set();
                        if (removed._attUid) this.inlineRemovedAttKeys.add(removed._attUid);
                        if (removed.messageId || removed.attachmentId || removed.name) {
                            this.inlineRemovedAttKeys.add(`${removed.messageId || ''}::${removed.attachmentId || ''}::${removed.name || ''}`);
                        }
                        this.inlineFwdAtts.splice(idx, 1);
                    }
                } else {
                    this.inlineAtts.splice(idx, 1);
                }
                this.renderInlineFwdAtts();
            },

            renderInlineFwdAtts(opts = {}) {
                const wrap = document.getElementById('inlineFwdAtts');
                if (!wrap) return;
                const combined = [
                    ...this.inlineFwdAtts.map((a, i) => ({ a, kind: 'fwd', idx: i })),
                    ...this.inlineAtts.map((a, i) => ({ a, kind: 'new', idx: i }))
                ];
                const lastCombIdx = combined.length - 1;
                wrap.innerHTML = combined.map(({ a, kind, idx }, cIdx) => `
                    <span tabindex="-1" data-inline-att-idx="${cIdx}" class="${(opts.focusLatest && cIdx === lastCombIdx) ? 'pm-att-just-added ' : ''}inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs outline-none">
                        <i class="ph ph-paperclip text-brand-600"></i>
                        <button type="button" onclick="app.previewDraftAttachment('${kind}', ${idx})" class="truncate max-w-[170px] font-medium hover:underline text-left">${esc(a.name)}</button>
                        <span class="text-[10px] text-slate-400">(${esc(a.size || '')})</span>
                        <button type="button" onclick="app.previewDraftAttachment('${kind}', ${idx})" class="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold">Show</button>
                        <button type="button" onclick="app.removeInlineAttachment('${kind}', ${idx})" class="text-slate-400 hover:text-rose-500 ml-0.5" title="Remove"><i class="ph-bold ph-x text-[10px]"></i></button>
                    </span>
                `).join('');

                if (opts.focusLatest && combined.length > 0) {
                    const jumpInlineAtt = () => {
                        const chip = wrap.querySelector(`[data-inline-att-idx="${lastCombIdx}"]`);
                        (chip || wrap).scrollIntoView({ behavior: 'smooth', block: 'center' });
                        chip?.focus({ preventScroll: true });
                    };
                    requestAnimationFrame(() => {
                        jumpInlineAtt();
                        setTimeout(jumpInlineAtt, 70);
                    });
                }
            },

            decodeBase64SafeToBytes(rawB64) {
                const clean = String(rawB64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
                if (!clean) return new Uint8Array(0);
                const stripped = clean.replace(/=+$/, '');
                const padLen = (4 - (stripped.length % 4)) % 4;
                const padded = stripped + '='.repeat(padLen);
                const bin = atob(padded);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                return bytes;
            },

            bytesToDataUri(bytes, mimeType = 'application/octet-stream') {
                let bin = '';
                const chunk = 0x8000;
                for (let i = 0; i < bytes.length; i += chunk) {
                    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
                }
                return `data:${mimeType};base64,${btoa(bin)}`;
            },

            async hydrateAttachmentBase64(email, att) {
                if (!att) return null;
                const normalizeB64 = (s) => {
                    const clean = String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
                    if (!clean) return '';
                    const stripped = clean.replace(/=+$/, '');
                    const padLen = (4 - (stripped.length % 4)) % 4;
                    return stripped + '='.repeat(padLen);
                };
                if (att.base64Data) return { ...att, base64Data: normalizeB64(att.base64Data) };
                if (att.inlineData) return { ...att, base64Data: normalizeB64(att.inlineData) };
                const primaryOwner = att.sourceAccountEmail || email || this.accounts[0]?.email || '';
                const candidateEmails = [...new Set([primaryOwner, email, ...(this.accounts || []).map(a => a.email)].filter(Boolean))];

                if (att.attachmentId && att.messageId && candidateEmails.length) {
                    const msgEnc = encodeURIComponent(att.messageId);
                    const attEnc = encodeURIComponent(att.attachmentId);
                    let lastErr = null;
                    for (const accEm of candidateEmails) {
                        try {
                            const d = await this.gmailReq(accEm, `/messages/${msgEnc}/attachments/${attEnc}`, { timeoutMs: 45000 });
                            if (d?.data) {
                                return { ...att, sourceAccountEmail: accEm, base64Data: normalizeB64(d.data) };
                            }
                        } catch (err) {
                            lastErr = err;
                        }
                    }
                    if (lastErr) throw lastErr;
                }
                if (att.rfc822Part) {
                    const ownerEmail = candidateEmails[0] || '';
                    if (att.messageId && ownerEmail) {
                        const subRequests = [];
                        const collectMissing = (node) => {
                            if (!node) return;
                            if (node.body?.attachmentId && !node.body?.data) subRequests.push(node);
                            if (node.parts?.length) node.parts.forEach(collectMissing);
                        };
                        collectMissing(att.rfc822Part);
                        if (subRequests.length) {
                            const msgEnc = encodeURIComponent(att.messageId);
                            await Promise.all(subRequests.map(async (node) => {
                                try {
                                    const d = await this.gmailReq(ownerEmail, `/messages/${msgEnc}/attachments/${encodeURIComponent(node.body.attachmentId)}`, { timeoutMs: 45000 });
                                    if (d?.data) node.body.data = d.data;
                                } catch (_) {}
                            }));
                        }
                    }
                    const rawEml = serializeGmailMimePartToEml(att.rfc822Part);
                    const b64 = normalizeB64(b64EncodeUtf8(rawEml));
                    return { ...att, sourceAccountEmail: ownerEmail, base64Data: b64 };
                }
                return att;
            },

            getAttachmentIconMeta(filename = '', mimeType = '') {
                const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
                const m = String(mimeType || '').toLowerCase();
                if (ext === 'eml' || m === 'message/rfc822') return { icon: 'ph-envelope-open', color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-500/15', label: 'EML Mail' };
                if (ext === 'pdf' || m === 'application/pdf') return { icon: 'ph-file-pdf', color: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-500/15', label: 'PDF' };
                if (['doc', 'docx', 'rtf', 'odt'].includes(ext) || m.includes('word')) return { icon: 'ph-file-doc', color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-50 dark:bg-sky-500/15', label: 'Word' };
                if (['xls', 'xlsx', 'csv', 'tsv', 'ods'].includes(ext) || m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return { icon: 'ph-file-xls', color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-500/15', label: 'Spreadsheet' };
                if (['ppt', 'pptx', 'odp'].includes(ext) || m.includes('presentation')) return { icon: 'ph-file-ppt', color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-500/15', label: 'Slides' };
                if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext) || m.startsWith('image/')) return { icon: 'ph-file-image', color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-500/15', label: 'Image' };
                if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || m.includes('zip') || m.includes('compressed')) return { icon: 'ph-file-zip', color: 'text-amber-700 dark:text-amber-300', bg: 'bg-amber-50 dark:bg-amber-500/15', label: 'Archive' };
                if (['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(ext) || m.startsWith('video/')) return { icon: 'ph-file-video', color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-500/15', label: 'Video' };
                if (['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext) || m.startsWith('audio/')) return { icon: 'ph-file-audio', color: 'text-pink-600 dark:text-pink-400', bg: 'bg-pink-50 dark:bg-pink-500/15', label: 'Audio' };
                if (['json', 'xml', 'html', 'htm', 'js', 'ts', 'py', 'sql', 'css', 'yaml', 'yml', 'sh'].includes(ext)) return { icon: 'ph-file-code', color: 'text-slate-700 dark:text-slate-200', bg: 'bg-slate-200/70 dark:bg-slate-700', label: ext.toUpperCase() };
                return { icon: 'ph-file-text', color: 'text-brand-600 dark:text-emerald-400', bg: 'bg-brand-50 dark:bg-emerald-500/15', label: (ext && ext.length <= 5) ? ext.toUpperCase() : 'Document' };
            },

            inferViewableMime(att) {
                const rawMime = String(att.mimeType || '').toLowerCase().trim();
                const ext = (String(att.name || '').split('.').pop() || '').toLowerCase();
                const map = {
                    pdf: 'application/pdf',
                    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    docm: 'application/vnd.ms-word.document.macroenabled.12',
                    dotx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
                    doc: 'application/msword',
                    rtf: 'application/rtf',
                    odt: 'application/vnd.oasis.opendocument.text',
                    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    xls: 'application/vnd.ms-excel',
                    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                    ppt: 'application/vnd.ms-powerpoint',
                    png: 'image/png',
                    jpg: 'image/jpeg',
                    jpeg: 'image/jpeg',
                    gif: 'image/gif',
                    webp: 'image/webp',
                    svg: 'image/svg+xml',
                    bmp: 'image/bmp',
                    avif: 'image/avif',
                    ico: 'image/x-icon',
                    txt: 'text/plain;charset=utf-8',
                    log: 'text/plain;charset=utf-8',
                    md: 'text/plain;charset=utf-8',
                    csv: 'text/csv;charset=utf-8',
                    tsv: 'text/tab-separated-values;charset=utf-8',
                    json: 'application/json;charset=utf-8',
                    xml: 'text/xml;charset=utf-8',
                    eml: 'message/rfc822',
                    html: 'text/html;charset=utf-8',
                    htm: 'text/html;charset=utf-8',
                    js: 'text/plain;charset=utf-8',
                    py: 'text/plain;charset=utf-8',
                    sql: 'text/plain;charset=utf-8',
                    mp4: 'video/mp4',
                    webm: 'video/webm',
                    mp3: 'audio/mpeg',
                    wav: 'audio/wav',
                    ogg: 'audio/ogg'
                };
                const genericOrMislabeled = new Set([
                    '', 'application/octet-stream', 'binary/octet-stream', 'application/binary',
                    'application/x-unknown', 'application/zip', 'application/x-zip-compressed', 'text/plain'
                ]);
                if (map[ext] && (!rawMime || genericOrMislabeled.has(rawMime.split(';')[0].trim()))) {
                    return map[ext];
                }
                if (rawMime && rawMime !== 'application/octet-stream') return rawMime;
                return map[ext] || rawMime || 'application/octet-stream';
            },

            async previewDraftAttachment(sourceKind, idx) {
                let att = null;
                let accountEmail = this.accounts[0]?.email || '';
                if (sourceKind === 'compose') {
                    att = this.composeAtts[idx];
                    accountEmail = document.getElementById('compFrom')?.value || accountEmail;
                } else if (sourceKind === 'fwd') {
                    att = this.inlineFwdAtts[idx];
                    accountEmail = this.getActiveThreadAccountEmail() || accountEmail;
                } else {
                    att = this.inlineAtts[idx];
                    accountEmail = this.getActiveThreadAccountEmail() || accountEmail;
                }
                if (!att) return;
                await this.openDocumentViewerForAtt(accountEmail, att);
            },

            async viewAttachment(compositeKey, msgId, attIdx) {
                const t = this.threads.find(x => x.compositeKey === compositeKey)
                    || this.threadCache.get(compositeKey)
                    || this.meta.snoozed?.[compositeKey]
                    || (compositeKey?.includes('::sched_') ? (this.buildScheduledVirtualThreads?.('ALL') || []).find(x => x.compositeKey === compositeKey) : null);
                const msg = t?.messages.find(m => m.id === msgId);
                const att = msg?.attachments?.[attIdx];
                if (!t || !att) return;
                await this.openDocumentViewerForAtt(t.accountEmail, att);
            },

            getInlineBodyChipExportCss() {
                return `
        .pm-inline-body-chip, .gmail_chip, .gmail_drive_chip {
            display: inline-flex !important;
            align-items: center !important;
            gap: 8px !important;
            width: auto !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 36px !important;
            max-height: none !important;
            padding: 7px 13px !important;
            margin: 5px 6px 6px 0 !important;
            border-radius: 10px !important;
            background-color: #f1f5f9 !important;
            border: 1px solid #cbd5e1 !important;
            color: #0f172a !important;
            line-height: 1.4 !important;
            vertical-align: middle !important;
            overflow: visible !important;
            box-sizing: border-box !important;
        }
        .pm-inline-body-chip a, .gmail_chip a, .gmail_drive_chip a {
            display: inline-flex !important;
            align-items: center !important;
            gap: 8px !important;
            width: auto !important;
            max-width: 100% !important;
            height: auto !important;
            max-height: none !important;
            line-height: 1.4 !important;
            text-decoration: none !important;
            font-weight: 600 !important;
            font-size: 12.5px !important;
            color: #1e293b !important;
            white-space: normal !important;
            word-break: break-word !important;
            overflow: visible !important;
        }
        .pm-inline-body-chip a:hover, .gmail_chip a:hover, .gmail_drive_chip a:hover {
            text-decoration: underline !important;
            color: #2563eb !important;
        }
        .pm-inline-body-chip span, .gmail_chip span, .gmail_drive_chip span {
            color: #1e293b !important;
            height: auto !important;
            max-height: none !important;
            line-height: 1.4 !important;
            white-space: normal !important;
            overflow: visible !important;
        }
        .pm-inline-body-chip img, .gmail_chip img, .gmail_drive_chip img {
            width: 16px !important;
            height: 16px !important;
            min-width: 16px !important;
            max-height: 16px !important;
            margin: 0 !important;
            padding: 0 !important;
            border: 0 !important;
            flex-shrink: 0 !important;
            vertical-align: middle !important;
        }`;
            },

            prepareHtmlAttachmentForViewer(rawHtml) {
                if (!rawHtml) return '<!DOCTYPE html><html><body><p>(Empty HTML document)</p></body></html>';
                try {
                    const docP = new DOMParser().parseFromString(rawHtml, 'text/html');
                    docP.querySelectorAll('script, object, embed, base').forEach(e => e.remove());
                    normalizeInlineBodyAttachmentChips(docP.body, { applyLightPaperInline: true });
                    const extraStyle = docP.createElement('style');
                    extraStyle.textContent = `
                        html, body { background: #ffffff; color: #0f172a; margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
                        ${this.getInlineBodyChipExportCss()}
                    `;
                    (docP.head || docP.documentElement).appendChild(extraStyle);
                    return '<!DOCTYPE html>\n' + docP.documentElement.outerHTML;
                } catch (_) {
                    return rawHtml;
                }
            },

            decodeRfc2047MimeWords(str) {
                return String(str || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
                    try {
                        if (enc.toUpperCase() === 'B') {
                            const bytes = this.decodeBase64SafeToBytes(txt);
                            return new TextDecoder(cs || 'utf-8').decode(bytes);
                        }
                        const q = txt.replace(/_/g, ' ');
                        const out = [];
                        for (let i = 0; i < q.length; i++) {
                            if (q[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(q.slice(i + 1, i + 3))) {
                                out.push(parseInt(q.slice(i + 1, i + 3), 16));
                                i += 2;
                            } else {
                                out.push(q.charCodeAt(i) & 0xff);
                            }
                        }
                        return new TextDecoder(cs || 'utf-8').decode(new Uint8Array(out));
                    } catch (_) {
                        return txt;
                    }
                });
            },

            parseRawEmlForViewer(rawEml, fallbackName = 'Attached_Email.eml') {
                const cidDataUris = {};
                const files = [];
                const htmlParts = [];
                const plainParts = [];

                const decodePartBody = (rawBody, cte, charset) => {
                    const mode = String(cte || '').trim().toLowerCase();
                    try {
                        if (mode === 'base64') {
                            const bytes = this.decodeBase64SafeToBytes(rawBody);
                            return { bytes, text: new TextDecoder(charset || 'utf-8').decode(bytes) };
                        }
                        if (mode === 'quoted-printable') {
                            const soft = rawBody.replace(/=\r?\n/g, '');
                            const out = [];
                            for (let i = 0; i < soft.length; i++) {
                                if (soft[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
                                    out.push(parseInt(soft.slice(i + 1, i + 3), 16));
                                    i += 2;
                                } else {
                                    out.push(soft.charCodeAt(i) & 0xff);
                                }
                            }
                            const bytes = new Uint8Array(out);
                            return { bytes, text: new TextDecoder(charset || 'utf-8').decode(bytes) };
                        }
                    } catch (_) {}
                    const bytes = new TextEncoder().encode(rawBody);
                    return { bytes, text: rawBody };
                };

                const splitHdrBody = (raw) => {
                    const m = raw.match(/\r?\n\r?\n/);
                    if (!m) return { hdrStr: raw, bodyStr: '' };
                    return { hdrStr: raw.slice(0, m.index), bodyStr: raw.slice(m.index + m[0].length) };
                };

                const parseHeaders = (hdrStr) => {
                    const unfolded = hdrStr.replace(/\r?\n[ \t]+/g, ' ');
                    const map = {};
                    unfolded.split(/\r?\n/).forEach(line => {
                        const idx = line.indexOf(':');
                        if (idx > 0) {
                            const k = line.slice(0, idx).trim().toLowerCase();
                            const v = line.slice(idx + 1).trim();
                            map[k] = map[k] ? `${map[k]}, ${v}` : v;
                        }
                    });
                    return map;
                };

                const walkEntity = (rawEntity, isTop) => {
                    const { hdrStr, bodyStr } = splitHdrBody(rawEntity);
                    const h = parseHeaders(hdrStr);
                    const ct = h['content-type'] || (isTop ? 'text/plain; charset=utf-8' : 'text/plain');
                    const ctMime = ct.split(';')[0].trim().toLowerCase();
                    const cte = h['content-transfer-encoding'] || '';
                    const disp = (h['content-disposition'] || '').toLowerCase();
                    const cid = (h['content-id'] || '').replace(/^<|>$/g, '').trim();
                    const csMatch = ct.match(/charset=["']?([^"';\s]+)/i);
                    const charset = csMatch ? csMatch[1] : 'utf-8';
                    const fnMatch = (h['content-disposition'] || '').match(/filename\*?=(?:"([^"]+)"|([^;\r\n]+))/i)
                        || ct.match(/name=(?:"([^"]+)"|([^;\r\n]+))/i);
                    const rawFn = fnMatch ? (fnMatch[1] || fnMatch[2] || '').trim().replace(/^"+|"+$/g, '') : '';
                    const fname = rawFn ? this.decodeRfc2047MimeWords(decodeURIComponent(rawFn.replace(/^UTF-8''/i, ''))) : '';

                    if (ctMime.startsWith('multipart/')) {
                        const bMatch = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
                        const bnd = bMatch ? (bMatch[1] || bMatch[2]) : '';
                        if (bnd) {
                            const parts = bodyStr.split(`--${bnd}`);
                            for (let i = 1; i < parts.length; i++) {
                                const seg = parts[i];
                                if (seg.startsWith('--')) break;
                                const trimmed = seg.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
                                if (trimmed) walkEntity(trimmed, false);
                            }
                        }
                        return h;
                    }

                    const decoded = decodePartBody(bodyStr, cte, charset);
                    if (cid && ctMime.startsWith('image/')) {
                        const uri = this.bytesToDataUri(decoded.bytes, ctMime);
                        cidDataUris[cid] = uri;
                        cidDataUris[cid.toLowerCase()] = uri;
                        cidDataUris[cid.split('@')[0]] = uri;
                    }
                    if (disp.startsWith('attachment') || (fname && !cid && !ctMime.startsWith('text/'))) {
                        files.push({
                            name: fname || 'attachment',
                            mime: ctMime || 'application/octet-stream',
                            sizeKb: Math.max(1, Math.round(decoded.bytes.length / 1024)),
                            bytes: decoded.bytes
                        });
                    } else if (ctMime === 'text/html') {
                        htmlParts.push(decoded.text);
                    } else if (ctMime === 'text/plain') {
                        plainParts.push(decoded.text);
                    }
                    return h;
                };

                const topHeaders = walkEntity(String(rawEml || ''), true) || {};
                let bodyHtml = htmlParts.length
                    ? htmlParts.join('<hr style="border:0;border-top:1px solid #e2e8f0;margin:16px 0;">')
                    : `<div style="white-space:pre-wrap;font-family:inherit;">${esc(plainParts.join('\n\n') || '(No content)')}</div>`;

                bodyHtml = bodyHtml.replace(/cid:([^"'\s)>]+)/gi, (full, key) => {
                    const k = key.replace(/^<|>$/g, '').trim();
                    return cidDataUris[k] || cidDataUris[k.toLowerCase()] || cidDataUris[k.split('@')[0]] || full;
                });

                try {
                    const cleanDoc = new DOMParser().parseFromString(bodyHtml, 'text/html');
                    cleanDoc.querySelectorAll('script, iframe, object, embed, base').forEach(e => e.remove());
                    normalizeInlineBodyAttachmentChips(cleanDoc.body, { applyLightPaperInline: true });
                    bodyHtml = cleanDoc.body.innerHTML;
                } catch (_) {}

                return {
                    subject: this.decodeRfc2047MimeWords(topHeaders['subject'] || String(fallbackName || '').replace(/\.eml$/i, '') || '(No Subject)'),
                    from: this.decodeRfc2047MimeWords(topHeaders['from'] || ''),
                    to: this.decodeRfc2047MimeWords(topHeaders['to'] || ''),
                    cc: this.decodeRfc2047MimeWords(topHeaders['cc'] || ''),
                    date: this.decodeRfc2047MimeWords(topHeaders['date'] || ''),
                    cleanBodyHtml: bodyHtml,
                    files
                };
            },

            async inflateZipDeflateRaw(compBytes) {
                if (!compBytes || !compBytes.length) return new Uint8Array(0);
                if (typeof DecompressionStream === 'undefined') return null;
                try {
                    const ds = new DecompressionStream('deflate-raw');
                    const writer = ds.writable.getWriter();
                    writer.write(compBytes).catch(() => {});
                    writer.close().catch(() => {});
                    const reader = ds.readable.getReader();
                    const chunks = [];
                    let total = 0;
                    while (true) {
                        const { value, done } = await reader.read();
                        if (value && value.byteLength) {
                            chunks.push(value);
                            total += value.byteLength;
                        }
                        if (done) break;
                    }
                    const out = new Uint8Array(total);
                    let off = 0;
                    for (const ch of chunks) {
                        out.set(ch, off);
                        off += ch.byteLength;
                    }
                    return out;
                } catch (_) {
                    return null;
                }
            },

            async extractZipEntriesMap(bytes) {
                const entries = new Map();
                if (!bytes || bytes.length < 22) return entries;
                const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                if (view.getUint32(0, true) !== 0x04034b50) return entries;

                const dec = new TextDecoder('utf-8');
                const records = [];

                // 1. Locate End of Central Directory (0x06054b50) so streamed Data-Descriptor DOCX/ODT files unzip 100% accurately
                let eocdPos = -1;
                const minScan = Math.max(0, bytes.length - 65558);
                for (let p = bytes.length - 22; p >= minScan; p--) {
                    if (view.getUint32(p, true) === 0x06054b50) {
                        eocdPos = p;
                        break;
                    }
                }

                if (eocdPos >= 0) {
                    const cdCount = view.getUint16(eocdPos + 10, true);
                    const cdOffset = view.getUint32(eocdPos + 16, true);
                    let ptr = cdOffset;
                    for (let i = 0; i < cdCount && ptr + 46 <= bytes.length; i++) {
                        if (view.getUint32(ptr, true) !== 0x02014b50) break;
                        const method = view.getUint16(ptr + 10, true);
                        const compSize = view.getUint32(ptr + 20, true);
                        const nameLen = view.getUint16(ptr + 28, true);
                        const extraLen = view.getUint16(ptr + 30, true);
                        const commentLen = view.getUint16(ptr + 32, true);
                        const localHdrOff = view.getUint32(ptr + 42, true);
                        const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/\\/g, '/');
                        ptr += 46 + nameLen + extraLen + commentLen;

                        if (localHdrOff + 30 <= bytes.length && view.getUint32(localHdrOff, true) === 0x04034b50) {
                            const lNameLen = view.getUint16(localHdrOff + 26, true);
                            const lExtraLen = view.getUint16(localHdrOff + 28, true);
                            const dataStart = localHdrOff + 30 + lNameLen + lExtraLen;
                            if (!name.endsWith('/') && dataStart + compSize <= bytes.length) {
                                records.push({ name, method, dataStart, compSize });
                            }
                        }
                    }
                }

                // 2. Fallback sequential Local File Header walk if EOCD was absent
                if (!records.length) {
                    let ptr = 0;
                    while (ptr + 30 <= bytes.length && view.getUint32(ptr, true) === 0x04034b50) {
                        const method = view.getUint16(ptr + 8, true);
                        const compSize = view.getUint32(ptr + 18, true);
                        const nameLen = view.getUint16(ptr + 26, true);
                        const extraLen = view.getUint16(ptr + 28, true);
                        const name = dec.decode(bytes.subarray(ptr + 30, ptr + 30 + nameLen)).replace(/\\/g, '/');
                        const dataStart = ptr + 30 + nameLen + extraLen;
                        if (compSize === 0 && (view.getUint16(ptr + 6, true) & 0x08)) break;
                        if (!name.endsWith('/') && dataStart + compSize <= bytes.length) {
                            records.push({ name, method, dataStart, compSize });
                        }
                        ptr = dataStart + compSize;
                    }
                }

                for (const rec of records) {
                    const slice = bytes.subarray(rec.dataStart, rec.dataStart + rec.compSize);
                    if (rec.method === 0) {
                        entries.set(rec.name, slice);
                    } else if (rec.method === 8) {
                        const inflated = await this.inflateZipDeflateRaw(slice);
                        if (inflated) entries.set(rec.name, inflated);
                    }
                }
                return entries;
            },

            renderWordXmlDocumentToHtml(docXmlStr, { stylesXmlStr = '', numberingXmlStr = '', headerXmlStrs = [], footerXmlStrs = [], mediaDataUris = new Map(), relsMap = new Map() } = {}) {
                const parser = new DOMParser();
                const xmlDoc = parser.parseFromString(docXmlStr, 'application/xml');
                if (!xmlDoc || xmlDoc.querySelector('parsererror')) return '';

                const ln = (node) => (node?.localName || (node?.nodeName || '').split(':').pop() || '');
                const wAttr = (el, name) => el?.getAttribute?.(`w:${name}`) ?? el?.getAttribute?.(name) ?? '';
                const rAttr = (el, name) => el?.getAttribute?.(`r:${name}`) ?? el?.getAttribute?.(name) ?? '';
                const findChild = (parent, local) => {
                    if (!parent?.children) return null;
                    for (let i = 0; i < parent.children.length; i++) {
                        if (ln(parent.children[i]) === local) return parent.children[i];
                    }
                    return null;
                };
                const findChildren = (parent, local) => {
                    const out = [];
                    if (!parent?.children) return out;
                    for (let i = 0; i < parent.children.length; i++) {
                        if (ln(parent.children[i]) === local) out.push(parent.children[i]);
                    }
                    return out;
                };

                // 1. Parse styles.xml for headings, alignments & run defaults
                const styleMap = new Map();
                if (stylesXmlStr) {
                    try {
                        const stDoc = parser.parseFromString(stylesXmlStr, 'application/xml');
                        const stNodes = stDoc.getElementsByTagName('*');
                        for (let i = 0; i < stNodes.length; i++) {
                            const sEl = stNodes[i];
                            if (ln(sEl) !== 'style') continue;
                            const sid = wAttr(sEl, 'styleId');
                            if (!sid) continue;
                            const nameEl = findChild(sEl, 'name');
                            const sName = (wAttr(nameEl, 'val') || '').toLowerCase();
                            const basedEl = findChild(sEl, 'basedOn');
                            const basedOn = wAttr(basedEl, 'val');
                            const pPr = findChild(sEl, 'pPr');
                            const rPr = findChild(sEl, 'rPr');
                            let headingLvl = 0;
                            const hm = sName.match(/^heading\s*([1-6])$/i) || sid.match(/^Heading([1-6])$/i);
                            if (hm) headingLvl = Number(hm[1]);
                            else if (sName === 'title' || sid === 'Title') headingLvl = 1;
                            else if (sName === 'subtitle' || sid === 'Subtitle') headingLvl = 2;
                            const outLvl = findChild(pPr, 'outlineLvl');
                            if (!headingLvl && outLvl) {
                                const lv = parseInt(wAttr(outLvl, 'val'), 10);
                                if (!isNaN(lv) && lv >= 0 && lv <= 5) headingLvl = lv + 1;
                            }
                            const jcVal = wAttr(findChild(pPr, 'jc'), 'val');
                            const szVal = parseInt(wAttr(findChild(rPr, 'sz'), 'val'), 10);
                            const colVal = wAttr(findChild(rPr, 'color'), 'val');
                            const bEl = findChild(rPr, 'b');
                            const iEl = findChild(rPr, 'i');
                            styleMap.set(sid, {
                                basedOn,
                                headingLvl,
                                align: jcVal,
                                bold: Boolean(bEl && wAttr(bEl, 'val') !== '0' && wAttr(bEl, 'val') !== 'false'),
                                italic: Boolean(iEl && wAttr(iEl, 'val') !== '0' && wAttr(iEl, 'val') !== 'false'),
                                sizePt: (!isNaN(szVal) && szVal > 0) ? (szVal / 2) : 0,
                                color: (colVal && colVal.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(colVal)) ? `#${colVal}` : ''
                            });
                        }
                    } catch (_) {}
                }

                const resolveStyle = (sid) => {
                    const merged = { headingLvl: 0, align: '', bold: false, italic: false, sizePt: 0, color: '' };
                    const chain = [];
                    let cur = sid;
                    const seen = new Set();
                    while (cur && styleMap.has(cur) && !seen.has(cur)) {
                        seen.add(cur);
                        chain.unshift(styleMap.get(cur));
                        cur = styleMap.get(cur).basedOn;
                    }
                    chain.forEach(s => {
                        if (s.headingLvl) merged.headingLvl = s.headingLvl;
                        if (s.align) merged.align = s.align;
                        if (s.bold) merged.bold = true;
                        if (s.italic) merged.italic = true;
                        if (s.sizePt) merged.sizePt = s.sizePt;
                        if (s.color) merged.color = s.color;
                    });
                    return merged;
                };

                // 2. Parse numbering.xml so bulleted vs numbered lists match
                const numFmtMap = new Map();
                if (numberingXmlStr) {
                    try {
                        const nDoc = parser.parseFromString(numberingXmlStr, 'application/xml');
                        const absMap = new Map();
                        const allEls = nDoc.getElementsByTagName('*');
                        for (let i = 0; i < allEls.length; i++) {
                            const el = allEls[i];
                            if (ln(el) === 'abstractNum') {
                                const aid = wAttr(el, 'abstractNumId');
                                findChildren(el, 'lvl').forEach(lvEl => {
                                    const ilvl = wAttr(lvEl, 'ilvl') || '0';
                                    const fmt = wAttr(findChild(lvEl, 'numFmt'), 'val') || 'bullet';
                                    absMap.set(`${aid}:${ilvl}`, fmt);
                                });
                            }
                        }
                        for (let i = 0; i < allEls.length; i++) {
                            const el = allEls[i];
                            if (ln(el) === 'num') {
                                const nid = wAttr(el, 'numId');
                                const aid = wAttr(findChild(el, 'abstractNumId'), 'val');
                                for (let lv = 0; lv <= 8; lv++) {
                                    const fmt = absMap.get(`${aid}:${lv}`);
                                    if (fmt) numFmtMap.set(`${nid}:${lv}`, fmt);
                                }
                            }
                        }
                    } catch (_) {}
                }

                // Also extract any embedded Word 2003 XML binaryData (<pkg:binaryData> / <w:binData>)
                const allDocNodes = xmlDoc.getElementsByTagName('*');
                for (let i = 0; i < allDocNodes.length; i++) {
                    const nd = allDocNodes[i];
                    const lName = ln(nd);
                    if (lName === 'binData') {
                        const bName = (wAttr(nd, 'name') || '').replace(/^wordml:\/\//i, '');
                        const b64 = (nd.textContent || '').replace(/\s+/g, '');
                        if (bName && b64) {
                            const ext = (bName.split('.').pop() || 'png').toLowerCase();
                            const m = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : (ext === 'gif' ? 'image/gif' : 'image/png');
                            mediaDataUris.set(bName, `data:${m};base64,${b64}`);
                        }
                    } else if (lName === 'part' && (nd.getAttribute('pkg:contentType') || '').startsWith('image/')) {
                        const pName = (nd.getAttribute('pkg:name') || '').replace(/^\/+/, '');
                        const binChild = findChild(nd, 'binaryData');
                        const b64 = (binChild?.textContent || '').replace(/\s+/g, '');
                        if (pName && b64) {
                            const uri = `data:${nd.getAttribute('pkg:contentType')};base64,${b64}`;
                            mediaDataUris.set(pName, uri);
                            mediaDataUris.set(pName.replace(/^word\//i, ''), uri);
                        }
                    }
                }

                const highlightColors = {
                    yellow: '#fef08a', green: '#bbf7d0', cyan: '#a5f3fc', magenta: '#f5d0fe',
                    blue: '#bfdbfe', red: '#fecaca', darkBlue: '#1e3a8a', darkCyan: '#155e75',
                    darkGreen: '#166534', darkMagenta: '#86198f', darkRed: '#991b1b', darkYellow: '#ca8a04',
                    darkGray: '#9ca3af', lightGray: '#e5e7eb', black: '#111827'
                };

                const lookupImageUri = (relId, activeRels) => {
                    if (!relId) return '';
                    const cleanKey = relId.replace(/^wordml:\/\//i, '');
                    if (mediaDataUris.has(cleanKey)) return mediaDataUris.get(cleanKey);
                    const rel = (activeRels || relsMap).get(relId) || relsMap.get(relId);
                    if (!rel?.target) return '';
                    if (rel.external || /^https?:\/\/|^data:/i.test(rel.target)) return rel.target;
                    const tClean = rel.target.replace(/^\/+/, '').replace(/^\.\.\//, '');
                    return mediaDataUris.get(tClean) || mediaDataUris.get(`word/${tClean}`) || mediaDataUris.get(tClean.replace(/^word\//i, '')) || '';
                };

                const renderDrawingOrPict = (el, activeRels) => {
                    let imgSrc = '';
                    let wPx = 0;
                    const sub = el.getElementsByTagName('*');
                    for (let i = 0; i < sub.length; i++) {
                        const s = sub[i];
                        const sl = ln(s);
                        if (sl === 'extent') {
                            const cx = parseInt(s.getAttribute('cx') || '0', 10);
                            if (cx > 0) wPx = Math.round(cx / 9525);
                        } else if (sl === 'blip' && !imgSrc) {
                            const emb = rAttr(s, 'embed') || rAttr(s, 'link');
                            imgSrc = lookupImageUri(emb, activeRels);
                        } else if (sl === 'imagedata' && !imgSrc) {
                            const rid = rAttr(s, 'id') || wAttr(s, 'src') || s.getAttribute('src') || '';
                            imgSrc = lookupImageUri(rid, activeRels);
                        }
                    }
                    if (!imgSrc) return '';
                    const widthStyle = (wPx > 12 && wPx < 760) ? `width:${wPx}px;max-width:100%;height:auto;` : 'max-width:100%;height:auto;';
                    return `<img src="${esc(imgSrc)}" alt="" style="${widthStyle}vertical-align:middle;border-radius:4px;margin:4px 0;">`;
                };

                const renderRunChildren = (rEl, inheritedStyle, activeRels) => {
                    const rPr = findChild(rEl, 'rPr');
                    let inner = '';
                    for (let i = 0; i < (rEl.childNodes?.length || 0); i++) {
                        const ch = rEl.childNodes[i];
                        if (ch.nodeType !== 1) continue;
                        const cl = ln(ch);
                        if (cl === 't' || cl === 'delText' || cl === 'instrText') {
                            if (cl === 't') inner += esc(ch.textContent || '');
                        } else if (cl === 'tab') {
                            inner += '&emsp;';
                        } else if (cl === 'br' || cl === 'cr') {
                            const bType = wAttr(ch, 'type');
                            inner += bType === 'page' ? '<hr class="pm-word-pagebreak">' : '<br>';
                        } else if (cl === 'drawing' || cl === 'pict' || cl === 'object') {
                            inner += renderDrawingOrPict(ch, activeRels);
                        } else if (cl === 'sym') {
                            const chHex = wAttr(ch, 'char');
                            if (chHex) {
                                const code = parseInt(chHex, 16);
                                if (!isNaN(code)) inner += esc(String.fromCodePoint(code > 0xF020 ? code - 0xF000 : code));
                            }
                        }
                    }
                    if (!inner) return '';

                    const bEl = findChild(rPr, 'b');
                    const iEl = findChild(rPr, 'i');
                    const uEl = findChild(rPr, 'u');
                    const strikeEl = findChild(rPr, 'strike') || findChild(rPr, 'dstrike');
                    const vertEl = findChild(rPr, 'vertAlign');
                    const colVal = wAttr(findChild(rPr, 'color'), 'val');
                    const szVal = parseInt(wAttr(findChild(rPr, 'sz'), 'val'), 10);
                    const hlVal = wAttr(findChild(rPr, 'highlight'), 'val');
                    const shdFill = wAttr(findChild(rPr, 'shd'), 'fill');

                    const isBold = bEl ? (wAttr(bEl, 'val') !== '0' && wAttr(bEl, 'val') !== 'false') : Boolean(inheritedStyle?.bold && !inheritedStyle?.headingLvl);
                    const isItalic = iEl ? (wAttr(iEl, 'val') !== '0' && wAttr(iEl, 'val') !== 'false') : Boolean(inheritedStyle?.italic);
                    const isUnderline = Boolean(uEl && wAttr(uEl, 'val') !== 'none' && wAttr(uEl, 'val') !== '0');
                    const isStrike = Boolean(strikeEl && wAttr(strikeEl, 'val') !== '0' && wAttr(strikeEl, 'val') !== 'false');
                    const vertVal = wAttr(vertEl, 'val');

                    const css = [];
                    if (colVal && colVal.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(colVal)) {
                        css.push(`color:#${colVal}`);
                    } else if (inheritedStyle?.color) {
                        css.push(`color:${inheritedStyle.color}`);
                    }
                    if (!isNaN(szVal) && szVal > 0 && !inheritedStyle?.headingLvl) {
                        css.push(`font-size:${(szVal / 2).toFixed(1).replace(/\.0$/, '')}pt`);
                    }
                    if (hlVal && highlightColors[hlVal]) {
                        css.push(`background-color:${highlightColors[hlVal]};padding:0 2px;border-radius:2px`);
                    } else if (shdFill && shdFill.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(shdFill) && shdFill.toUpperCase() !== 'FFFFFF') {
                        css.push(`background-color:#${shdFill};padding:0 2px;border-radius:2px`);
                    }
                    if (isUnderline && isStrike) css.push('text-decoration:underline line-through');
                    else if (isUnderline) css.push('text-decoration:underline');
                    else if (isStrike) css.push('text-decoration:line-through');

                    if (vertVal === 'superscript') inner = `<sup>${inner}</sup>`;
                    else if (vertVal === 'subscript') inner = `<sub>${inner}</sub>`;
                    if (isItalic) inner = `<em>${inner}</em>`;
                    if (isBold) inner = `<strong>${inner}</strong>`;
                    if (css.length) inner = `<span style="${css.join(';')}">${inner}</span>`;
                    return inner;
                };

                const renderInlineNodes = (container, inheritedStyle, activeRels) => {
                    let out = '';
                    if (!container?.childNodes) return out;
                    for (let i = 0; i < container.childNodes.length; i++) {
                        const nd = container.childNodes[i];
                        if (nd.nodeType !== 1) continue;
                        const nl = ln(nd);
                        if (nl === 'r') {
                            out += renderRunChildren(nd, inheritedStyle, activeRels);
                        } else if (nl === 'hyperlink') {
                            const rid = rAttr(nd, 'id');
                            const anchor = wAttr(nd, 'anchor');
                            const rel = (activeRels || relsMap).get(rid) || relsMap.get(rid);
                            const href = rel?.target || (anchor ? `#${anchor}` : '');
                            const linkInner = renderInlineNodes(nd, inheritedStyle, activeRels);
                            if (href && linkInner) {
                                out += `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${linkInner}</a>`;
                            } else {
                                out += linkInner;
                            }
                        } else if (nl === 'fldSimple' || nl === 'smartTag' || nl === 'ins' || nl === 'customXml') {
                            out += renderInlineNodes(nd, inheritedStyle, activeRels);
                        } else if (nl === 'sdt') {
                            const sdtC = findChild(nd, 'sdtContent');
                            if (sdtC) out += renderInlineNodes(sdtC, inheritedStyle, activeRels);
                        } else if (nl === 'drawing' || nl === 'pict') {
                            out += renderDrawingOrPict(nd, activeRels);
                        } else if (nl === 'oMath' || nl === 'oMathPara') {
                            out += `<span style="font-family:'Cambria Math',serif;font-style:italic;">${esc(nd.textContent || '')}</span>`;
                        }
                    }
                    return out;
                };

                const renderParagraph = (pEl, activeRels) => {
                    const pPr = findChild(pEl, 'pPr');
                    const pStyleId = wAttr(findChild(pPr, 'pStyle'), 'val');
                    const stInfo = pStyleId ? resolveStyle(pStyleId) : { headingLvl: 0, align: '', bold: false, italic: false, sizePt: 0, color: '' };

                    const jcVal = wAttr(findChild(pPr, 'jc'), 'val') || stInfo.align;
                    const indEl = findChild(pPr, 'ind');
                    const leftTwips = parseInt(wAttr(indEl, 'left') || wAttr(indEl, 'start') || '0', 10);
                    const shdFill = wAttr(findChild(pPr, 'shd'), 'fill');
                    const pBdr = findChild(pPr, 'pBdr');
                    const bottomBdr = findChild(pBdr, 'bottom');

                    const numPr = findChild(pPr, 'numPr');
                    const numId = wAttr(findChild(numPr, 'numId'), 'val');
                    const ilvl = parseInt(wAttr(findChild(numPr, 'ilvl'), 'val') || '0', 10) || 0;
                    const isListItem = Boolean(numPr && numId && numId !== '0');
                    const numFmt = isListItem ? (numFmtMap.get(`${numId}:${ilvl}`) || 'bullet') : '';
                    const listKind = isListItem ? (numFmt === 'bullet' ? 'ul' : 'ol') : '';

                    const pCss = [];
                    if (jcVal === 'center') pCss.push('text-align:center');
                    else if (jcVal === 'right' || jcVal === 'end') pCss.push('text-align:right');
                    else if (jcVal === 'both' || jcVal === 'distribute') pCss.push('text-align:justify');

                    if (!isListItem && leftTwips > 0) {
                        pCss.push(`margin-left:${Math.min(240, Math.round(leftTwips / 20))}pt`);
                    }
                    if (shdFill && shdFill.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(shdFill) && shdFill.toUpperCase() !== 'FFFFFF') {
                        pCss.push(`background-color:#${shdFill};padding:6px 10px;border-radius:6px`);
                    }
                    if (bottomBdr && wAttr(bottomBdr, 'val') !== 'none') {
                        pCss.push('border-bottom:1px solid #cbd5e1;padding-bottom:4px');
                    }

                    const innerHtml = renderInlineNodes(pEl, stInfo, activeRels);
                    const styleAttr = pCss.length ? ` style="${pCss.join(';')}"` : '';

                    if (isListItem) {
                        const padLeft = ilvl > 0 ? ` style="margin-left:${ilvl * 18}px;${pCss.join(';')}"` : styleAttr;
                        return { isList: true, listKind, html: `<li${padLeft}>${innerHtml || '&nbsp;'}</li>` };
                    }
                    if (stInfo.headingLvl >= 1 && stInfo.headingLvl <= 6 && innerHtml.trim()) {
                        const tag = `h${stInfo.headingLvl}`;
                        return { isList: false, html: `<${tag}${styleAttr}>${innerHtml}</${tag}>` };
                    }
                    if (!innerHtml) {
                        return { isList: false, html: '<p class="pm-word-empty-p">&nbsp;</p>' };
                    }
                    return { isList: false, html: `<p${styleAttr}>${innerHtml}</p>` };
                };

                const renderTable = (tblEl, activeRels) => {
                    const tblPr = findChild(tblEl, 'tblPr');
                    const tblBdrs = findChild(tblPr, 'tblBorders');
                    let borderlessTbl = false;
                    if (tblBdrs) {
                        const topB = wAttr(findChild(tblBdrs, 'top'), 'val');
                        const inHB = wAttr(findChild(tblBdrs, 'insideH'), 'val');
                        const inVB = wAttr(findChild(tblBdrs, 'insideV'), 'val');
                        if (topB === 'none' && inHB === 'none' && inVB === 'none') borderlessTbl = true;
                    }

                    const rows = findChildren(tblEl, 'tr');
                    if (!rows.length) return '';

                    // Pre-build grid matrix to compute exact vMerge rowspans
                    const matrix = rows.map(tr => {
                        const cells = [];
                        const scanRowCells = (container) => {
                            for (let i = 0; i < (container.children?.length || 0); i++) {
                                const ch = container.children[i];
                                const cl = ln(ch);
                                if (cl === 'tc') cells.push(ch);
                                else if (cl === 'sdt') {
                                    const sc = findChild(ch, 'sdtContent');
                                    if (sc) scanRowCells(sc);
                                }
                            }
                        };
                        scanRowCells(tr);
                        return cells.map(tc => {
                            const tcPr = findChild(tc, 'tcPr');
                            const colspan = Math.max(1, parseInt(wAttr(findChild(tcPr, 'gridSpan'), 'val') || '1', 10) || 1);
                            const vMergeEl = findChild(tcPr, 'vMerge');
                            const vMerge = vMergeEl ? (wAttr(vMergeEl, 'val') === 'restart' ? 'restart' : 'continue') : '';
                            return { tc, tcPr, colspan, vMerge, rowspan: 1, skip: false };
                        });
                    });

                    // Resolve vMerge vertical spans by column offset
                    for (let r = 0; r < matrix.length; r++) {
                        let colCursor = 0;
                        for (const cell of matrix[r]) {
                            if (cell.vMerge === 'restart' || (cell.vMerge === 'continue' && !cell.skip)) {
                                if (cell.vMerge === 'restart') {
                                    let span = 1;
                                    for (let nr = r + 1; nr < matrix.length; nr++) {
                                        let nCol = 0;
                                        let matched = null;
                                        for (const nc of matrix[nr]) {
                                            if (nCol === colCursor) { matched = nc; break; }
                                            nCol += nc.colspan;
                                        }
                                        if (matched && matched.vMerge === 'continue') {
                                            matched.skip = true;
                                            span++;
                                        } else {
                                            break;
                                        }
                                    }
                                    cell.rowspan = span;
                                }
                            }
                            colCursor += cell.colspan;
                        }
                    }

                    const trsHtml = matrix.map((rowCells, rIdx) => {
                        const isHeaderRow = Boolean(findChild(findChild(rows[rIdx], 'trPr'), 'tblHeader'));
                        const tds = rowCells.filter(c => !c.skip).map(c => {
                            const shdFill = wAttr(findChild(c.tcPr, 'shd'), 'fill');
                            const tcBdrs = findChild(c.tcPr, 'tcBorders');
                            const cellCss = ['vertical-align:top'];
                            if (borderlessTbl && !tcBdrs) cellCss.push('border:none');
                            if (shdFill && shdFill.toLowerCase() !== 'auto' && /^[0-9a-fA-F]{6}$/.test(shdFill) && shdFill.toUpperCase() !== 'FFFFFF') {
                                cellCss.push(`background-color:#${shdFill}`);
                            }
                            const spanAttrs = `${c.colspan > 1 ? ` colspan="${c.colspan}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}`;
                            const tag = isHeaderRow ? 'th' : 'td';
                            const cellInner = renderBlockSequence(c.tc, activeRels);
                            return `<${tag}${spanAttrs} style="${cellCss.join(';')}">${cellInner || '&nbsp;'}</${tag}>`;
                        }).join('');
                        return `<tr>${tds}</tr>`;
                    }).join('');

                    return `<table class="pm-word-tbl"${borderlessTbl ? ' style="border:none;"' : ''}><tbody>${trsHtml}</tbody></table>`;
                };

                const renderBlockSequence = (container, activeRels) => {
                    if (!container?.children) return '';
                    const blocks = [];
                    let openList = null;

                    const flushList = () => {
                        if (openList) {
                            blocks.push(`<${openList.kind}>${openList.items.join('')}</${openList.kind}>`);
                            openList = null;
                        }
                    };

                    for (let i = 0; i < container.children.length; i++) {
                        const ch = container.children[i];
                        const cl = ln(ch);
                        if (cl === 'p') {
                            const pRes = renderParagraph(ch, activeRels);
                            if (pRes.isList) {
                                if (!openList || openList.kind !== pRes.listKind) {
                                    flushList();
                                    openList = { kind: pRes.listKind, items: [] };
                                }
                                openList.items.push(pRes.html);
                            } else {
                                flushList();
                                blocks.push(pRes.html);
                            }
                        } else if (cl === 'tbl') {
                            flushList();
                            blocks.push(renderTable(ch, activeRels));
                        } else if (cl === 'sdt') {
                            flushList();
                            const sc = findChild(ch, 'sdtContent');
                            if (sc) blocks.push(renderBlockSequence(sc, activeRels));
                        }
                    }
                    flushList();
                    return blocks.join('\n');
                };

                // Find <w:body> (supports both standalone document.xml and Word 2003 <w:wordDocument> / <pkg:package>)
                let bodyEl = null;
                for (let i = 0; i < allDocNodes.length; i++) {
                    if (ln(allDocNodes[i]) === 'body') {
                        bodyEl = allDocNodes[i];
                        break;
                    }
                }
                if (!bodyEl) return '';

                let headerBlock = '';
                for (const hObj of headerXmlStrs) {
                    try {
                        const hDoc = parser.parseFromString(hObj.xml, 'application/xml');
                        const hRoot = hDoc.documentElement;
                        if (hRoot && !hDoc.querySelector('parsererror')) {
                            const hHtml = renderBlockSequence(hRoot, hObj.rels || relsMap).replace(/<p class="pm-word-empty-p">&nbsp;<\/p>/g, '').trim();
                            if (hHtml) {
                                headerBlock = `<div class="pm-word-hdr">${hHtml}</div>`;
                                break;
                            }
                        }
                    } catch (_) {}
                }

                const mainHtml = renderBlockSequence(bodyEl, relsMap);

                let footerBlock = '';
                for (const fObj of footerXmlStrs) {
                    try {
                        const fDoc = parser.parseFromString(fObj.xml, 'application/xml');
                        const fRoot = fDoc.documentElement;
                        if (fRoot && !fDoc.querySelector('parsererror')) {
                            const fHtml = renderBlockSequence(fRoot, fObj.rels || relsMap).replace(/<p class="pm-word-empty-p">&nbsp;<\/p>/g, '').trim();
                            if (fHtml) {
                                footerBlock = `<div class="pm-word-ftr">${fHtml}</div>`;
                                break;
                            }
                        }
                    } catch (_) {}
                }

                return `${headerBlock}${mainHtml}${footerBlock}`.trim();
            },

            renderOdtZipToHtml(entriesMap) {
                const contentBytes = entriesMap.get('content.xml');
                if (!contentBytes) return '';
                const xmlStr = new TextDecoder('utf-8').decode(contentBytes);
                const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
                if (!doc || doc.querySelector('parsererror')) return '';

                const mediaUris = new Map();
                entriesMap.forEach((b, path) => {
                    if (/^Pictures\//i.test(path)) {
                        const ext = (path.split('.').pop() || 'png').toLowerCase();
                        const m = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : (ext === 'gif' ? 'image/gif' : (ext === 'svg' ? 'image/svg+xml' : 'image/png'));
                        mediaUris.set(path, this.bytesToDataUri(b, m));
                    }
                });

                const ln = (n) => (n?.localName || (n?.nodeName || '').split(':').pop() || '');
                const walk = (node) => {
                    if (!node) return '';
                    if (node.nodeType === 3) return esc(node.nodeValue || '');
                    if (node.nodeType !== 1) return '';
                    const tag = ln(node);
                    const childrenHtml = [...node.childNodes].map(walk).join('');
                    if (tag === 'h') {
                        const lv = Math.min(6, Math.max(1, parseInt(node.getAttribute('text:outline-level') || '2', 10) || 2));
                        return `<h${lv}>${childrenHtml}</h${lv}>`;
                    }
                    if (tag === 'p') return `<p>${childrenHtml || '&nbsp;'}</p>`;
                    if (tag === 'span') return `<span>${childrenHtml}</span>`;
                    if (tag === 's') return '&nbsp;';
                    if (tag === 'tab') return '&emsp;';
                    if (tag === 'line-break') return '<br>';
                    if (tag === 'a') {
                        const href = node.getAttribute('xlink:href') || '';
                        return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${childrenHtml}</a>` : childrenHtml;
                    }
                    if (tag === 'list') return `<ul>${childrenHtml}</ul>`;
                    if (tag === 'list-item') return `<li>${childrenHtml}</li>`;
                    if (tag === 'table') return `<table class="pm-word-tbl"><tbody>${childrenHtml}</tbody></table>`;
                    if (tag === 'table-row') return `<tr>${childrenHtml}</tr>`;
                    if (tag === 'table-cell') return `<td>${childrenHtml}</td>`;
                    if (tag === 'image') {
                        const href = node.getAttribute('xlink:href') || '';
                        const uri = mediaUris.get(href);
                        return uri ? `<img src="${esc(uri)}" alt="" style="max-width:100%;height:auto;">` : '';
                    }
                    return childrenHtml;
                };

                const all = doc.getElementsByTagName('*');
                for (let i = 0; i < all.length; i++) {
                    if (ln(all[i]) === 'text' && (all[i].nodeName || '').startsWith('office:')) {
                        return walk(all[i]);
                    }
                }
                return walk(doc.documentElement);
            },

            convertRtfToHtml(rtfStr) {
                if (!rtfStr) return '';
                const cp1252Extras = {
                    0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
                    0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž', 0x91: '‘',
                    0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
                    0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ'
                };
                const skipDest = new Set([
                    'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
                    'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'footnote',
                    'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'mmathPr',
                    'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl'
                ]);

                const stack = [];
                let state = { bold: false, italic: false, underline: false, uc: 1, skip: false, inTable: false };
                let paragraphs = [];
                let curRuns = [];
                let curTableRows = [];
                let curRowCells = [];

                const pushRun = (txt) => {
                    if (!txt || state.skip) return;
                    let h = esc(txt);
                    if (state.underline) h = `<u>${h}</u>`;
                    if (state.italic) h = `<em>${h}</em>`;
                    if (state.bold) h = `<strong>${h}</strong>`;
                    curRuns.push(h);
                };

                const flushTableIfEnded = () => {
                    if (curTableRows.length) {
                        const rowsH = curTableRows.map(cells => `<tr>${cells.map(c => `<td>${c || '&nbsp;'}</td>`).join('')}</tr>`).join('');
                        paragraphs.push(`<table class="pm-word-tbl"><tbody>${rowsH}</tbody></table>`);
                        curTableRows = [];
                    }
                };

                const flushPara = () => {
                    const joined = curRuns.join('');
                    curRuns = [];
                    flushTableIfEnded();
                    paragraphs.push(joined ? `<p>${joined}</p>` : '<p class="pm-word-empty-p">&nbsp;</p>');
                };

                let i = 0;
                const len = rtfStr.length;
                while (i < len) {
                    const ch = rtfStr[i];
                    if (ch === '{') {
                        stack.push({ ...state });
                        i++;
                        if (rtfStr[i] === '\\' && rtfStr[i + 1] === '*') {
                            state.skip = true;
                            i += 2;
                        }
                        continue;
                    }
                    if (ch === '}') {
                        if (stack.length) state = stack.pop();
                        i++;
                        continue;
                    }
                    if (ch === '\r' || ch === '\n') {
                        i++;
                        continue;
                    }
                    if (ch === '\\') {
                        i++;
                        if (i >= len) break;
                        const next = rtfStr[i];
                        if (next === '\\' || next === '{' || next === '}') {
                            pushRun(next);
                            i++;
                            continue;
                        }
                        if (next === '~') { pushRun('\u00A0'); i++; continue; }
                        if (next === '-') { i++; continue; }
                        if (next === '_') { pushRun('-'); i++; continue; }
                        if (next === '\n' || next === '\r') {
                            if (!state.skip) curRuns.push('<br>');
                            i++;
                            continue;
                        }
                        if (next === "'") {
                            const hex = rtfStr.slice(i + 1, i + 3);
                            i += 3;
                            if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                                const code = parseInt(hex, 16);
                                pushRun(cp1252Extras[code] || String.fromCharCode(code));
                            }
                            continue;
                        }
                        const m = rtfStr.slice(i).match(/^([a-zA-Z]+)(-?\d+)?[ ]?/);
                        if (!m) { i++; continue; }
                        const word = m[1];
                        const param = m[2] !== undefined ? parseInt(m[2], 10) : null;
                        i += m[0].length;

                        if (skipDest.has(word)) {
                            state.skip = true;
                            continue;
                        }
                        if (state.skip) continue;

                        if (word === 'uc' && param !== null) state.uc = Math.max(0, param);
                        else if (word === 'u' && param !== null) {
                            const code = param < 0 ? param + 65536 : param;
                            pushRun(String.fromCodePoint(code));
                            // Skip ANSI fallback characters following \uN
                            let toSkip = state.uc;
                            while (toSkip > 0 && i < len) {
                                if (rtfStr.slice(i, i + 2) === "\\'") i += 4;
                                else if (rtfStr[i] !== '{' && rtfStr[i] !== '}') i++;
                                else break;
                                toSkip--;
                            }
                        } else if (word === 'par' || word === 'sect') flushPara();
                        else if (word === 'page') { flushPara(); paragraphs.push('<hr class="pm-word-pagebreak">'); }
                        else if (word === 'line') curRuns.push('<br>');
                        else if (word === 'tab') curRuns.push('&emsp;');
                        else if (word === 'bullet') pushRun('•');
                        else if (word === 'endash') pushRun('–');
                        else if (word === 'emdash') pushRun('—');
                        else if (word === 'lquote') pushRun('‘');
                        else if (word === 'rquote') pushRun('’');
                        else if (word === 'ldblquote') pushRun('“');
                        else if (word === 'rdblquote') pushRun('”');
                        else if (word === 'pard') { state.bold = false; state.italic = false; state.underline = false; state.inTable = false; }
                        else if (word === 'intbl') state.inTable = true;
                        else if (word === 'cell') { curRowCells.push(curRuns.join('')); curRuns = []; }
                        else if (word === 'row') {
                            if (curRuns.length) { curRowCells.push(curRuns.join('')); curRuns = []; }
                            if (curRowCells.length) { curTableRows.push(curRowCells); curRowCells = []; }
                        }
                        else if (word === 'b') state.bold = param !== 0;
                        else if (word === 'i') state.italic = param !== 0;
                        else if (word === 'ul') state.underline = param !== 0;
                        else if (word === 'ulnone' || word === 'plain') {
                            if (word === 'plain') { state.bold = false; state.italic = false; }
                            state.underline = false;
                        }
                        continue;
                    }
                    pushRun(ch);
                    i++;
                }
                if (curRuns.length) flushPara();
                flushTableIfEnded();
                return paragraphs.join('\n').trim();
            },

            extractLegacyOleDocToHtml(bytes) {
                if (!bytes || bytes.length < 512) return '';
                const cp1252Decode = (u8) => {
                    const extras = {
                        0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
                        0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž', 0x91: '‘',
                        0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
                        0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ'
                    };
                    let s = '';
                    for (let i = 0; i < u8.length; i++) {
                        const b = u8[i];
                        s += extras[b] || String.fromCharCode(b);
                    }
                    return s;
                };

                const formatWordRawStreamText = (rawTxt) => {
                    if (!rawTxt) return '';
                    // Strip Word field instructions \x13 ... \x14 (keep visible result up to \x15)
                    let cleaned = rawTxt.replace(/\x13[^\x14\x15]*\x14([^\x15]*)\x15/g, '$1');
                    cleaned = cleaned.replace(/\x13[^\x15]*\x15/g, '');
                    cleaned = cleaned.replace(/[\x00-\x06\x08\x0E-\x1F]/g, '');

                    const lines = cleaned.split(/\r|\x0C/);
                    const outBlocks = [];
                    let tblRows = [];
                    let curRow = [];

                    const flushTbl = () => {
                        if (tblRows.length) {
                            outBlocks.push(`<table class="pm-word-tbl"><tbody>${tblRows.map(r => `<tr>${r.map(c => `<td>${c || '&nbsp;'}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
                            tblRows = [];
                        }
                    };

                    for (const line of lines) {
                        if (line.includes('\x07')) {
                            const segs = line.split('\x07');
                            for (let k = 0; k < segs.length - 1; k++) {
                                const cellTxt = esc(segs[k].replace(/\x0B/g, '\n')).replace(/\n/g, '<br>').replace(/\t/g, '&emsp;').trim();
                                curRow.push(cellTxt);
                            }
                            // In MS-DOC, a line consisting solely of \x07 (or trailing empty cell marker) terminates the table row
                            if (line === '\x07' || (segs.length >= 2 && segs[0] === '' && curRow.length > 1)) {
                                if (line === '\x07' && curRow.length > 0) {
                                    // Drop the extra empty trailing row-end marker cell if needed
                                    if (curRow[curRow.length - 1] === '' && curRow.length > 1) curRow.pop();
                                    tblRows.push(curRow);
                                    curRow = [];
                                }
                            }
                            continue;
                        }
                        if (curRow.length) {
                            tblRows.push(curRow);
                            curRow = [];
                        }
                        flushTbl();
                        const pHtml = esc(line).replace(/\x0B/g, '<br>').replace(/\t/g, '&emsp;').trim();
                        if (pHtml) outBlocks.push(`<p>${pHtml}</p>`);
                    }
                    if (curRow.length) tblRows.push(curRow);
                    flushTbl();
                    return outBlocks.join('\n');
                };

                try {
                    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                    const secShift = view.getUint16(30, true);
                    const sectorSize = 1 << secShift;
                    if (sectorSize >= 512 && sectorSize <= 4096) {
                        const firstDirSec = view.getInt32(48, true);
                        const difat = [];
                        for (let i = 0; i < 109; i++) {
                            const sid = view.getInt32(76 + i * 4, true);
                            if (sid >= 0) difat.push(sid);
                        }
                        const fat = [];
                        const intsPerSec = sectorSize >> 2;
                        for (const fSec of difat) {
                            const off = (fSec + 1) * sectorSize;
                            if (off + sectorSize > bytes.length) break;
                            for (let j = 0; j < intsPerSec; j++) {
                                fat.push(view.getInt32(off + j * 4, true));
                            }
                        }
                        const readChain = (startSec, maxLen = 0) => {
                            const chunks = [];
                            let total = 0;
                            let cur = startSec;
                            const visited = new Set();
                            while (cur >= 0 && cur < fat.length && !visited.has(cur)) {
                                visited.add(cur);
                                const off = (cur + 1) * sectorSize;
                                if (off + sectorSize > bytes.length) break;
                                chunks.push(bytes.subarray(off, off + sectorSize));
                                total += sectorSize;
                                if (maxLen > 0 && total >= maxLen) break;
                                cur = fat[cur];
                            }
                            const out = new Uint8Array(total);
                            let p = 0;
                            for (const c of chunks) { out.set(c, p); p += c.length; }
                            return maxLen > 0 ? out.subarray(0, Math.min(maxLen, out.length)) : out;
                        };

                        const dirBytes = readChain(firstDirSec);
                        const streams = new Map();
                        const utf16Dec = new TextDecoder('utf-16le');
                        for (let dOff = 0; dOff + 128 <= dirBytes.length; dOff += 128) {
                            const dView = new DataView(dirBytes.buffer, dirBytes.byteOffset + dOff, 128);
                            const nameBytesLen = dView.getUint16(64, true);
                            if (nameBytesLen < 2 || nameBytesLen > 64) continue;
                            const entryName = utf16Dec.decode(dirBytes.subarray(dOff, dOff + nameBytesLen - 2));
                            const startSec = dView.getInt32(116, true);
                            const size = dView.getUint32(120, true);
                            if (entryName && startSec >= 0 && size > 0) {
                                streams.set(entryName, { startSec, size });
                            }
                        }

                        const wdMeta = streams.get('WordDocument');
                        if (wdMeta) {
                            const wdStream = readChain(wdMeta.startSec, wdMeta.size);
                            if (wdStream.length >= 0x01AA) {
                                const wdView = new DataView(wdStream.buffer, wdStream.byteOffset, wdStream.byteLength);
                                const flags = wdView.getUint16(0x000A, true);
                                const tblName = (flags & 0x0200) ? '1Table' : '0Table';
                                const ccpText = wdView.getInt32(0x004C, true);
                                const fcClx = wdView.getUint32(0x01A2, true);
                                const lcbClx = wdView.getUint32(0x01A6, true);
                                const tblMeta = streams.get(tblName);

                                if (tblMeta && lcbClx > 0) {
                                    const tblStream = readChain(tblMeta.startSec, tblMeta.size);
                                    if (fcClx + lcbClx <= tblStream.length) {
                                        const clx = tblStream.subarray(fcClx, fcClx + lcbClx);
                                        const clxView = new DataView(clx.buffer, clx.byteOffset, clx.byteLength);
                                        let pos = 0;
                                        while (pos < clx.length && clx[pos] === 1) {
                                            const cbGrpprl = clxView.getInt16(pos + 1, true);
                                            pos += 3 + Math.max(0, cbGrpprl);
                                        }
                                        if (pos + 5 <= clx.length && clx[pos] === 2) {
                                            const lcbPcdt = clxView.getUint32(pos + 1, true);
                                            const nPieces = Math.floor((lcbPcdt - 4) / 12);
                                            const cpBase = pos + 5;
                                            const pcdBase = cpBase + (nPieces + 1) * 4;
                                            if (nPieces > 0 && pcdBase + nPieces * 8 <= clx.length) {
                                                let fullDocText = '';
                                                for (let k = 0; k < nPieces; k++) {
                                                    const cpStart = clxView.getUint32(cpBase + k * 4, true);
                                                    const cpEnd = clxView.getUint32(cpBase + (k + 1) * 4, true);
                                                    const charCount = cpEnd - cpStart;
                                                    if (charCount <= 0) continue;
                                                    const fcRaw = clxView.getUint32(pcdBase + k * 8 + 2, true);
                                                    const isCompressed = (fcRaw & 0x40000000) !== 0;
                                                    if (isCompressed) {
                                                        const byteOff = (fcRaw & ~0x40000000) >>> 1;
                                                        if (byteOff + charCount <= wdStream.length) {
                                                            fullDocText += cp1252Decode(wdStream.subarray(byteOff, byteOff + charCount));
                                                        }
                                                    } else {
                                                        const byteOff = fcRaw;
                                                        if (byteOff + charCount * 2 <= wdStream.length) {
                                                            fullDocText += utf16Dec.decode(wdStream.subarray(byteOff, byteOff + charCount * 2));
                                                        }
                                                    }
                                                }
                                                if (ccpText > 0 && fullDocText.length > ccpText) {
                                                    fullDocText = fullDocText.slice(0, ccpText);
                                                }
                                                const formatted = formatWordRawStreamText(fullDocText);
                                                if (formatted) return formatted;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (_) {}

                // Fallback printable paragraph scan for unusual legacy binary .doc files
                const blocks = [];
                let cur = '';
                for (let i = 0; i < bytes.length; i++) {
                    const b = bytes[i];
                    if ((b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13) {
                        cur += String.fromCharCode(b);
                    } else {
                        if (cur.trim().length >= 24 && /[a-zA-Z]{3}/.test(cur) && !/MSWordDoc|Word\.Document|Normal\.dot|SummaryInformation/i.test(cur)) {
                            blocks.push(...cur.split(/[\r\n]+/).map(s => s.trim()).filter(s => s.length >= 4));
                        }
                        cur = '';
                    }
                }
                if (blocks.length) {
                    return blocks.map(line => `<p>${esc(line)}</p>`).join('\n');
                }
                return '';
            },

            async convertWordBytesToHtml(bytes, filename = '', mime = '') {
                if (!bytes || !bytes.length) return '<p><em>(Empty Word document)</em></p>';
                const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
                const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04;
                const isOle = bytes.length >= 8 && bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0;

                // 1. OOXML (.docx / .docm / .dotx) or OpenDocument (.odt) ZIP container
                if (isZip) {
                    const entries = await this.extractZipEntriesMap(bytes);
                    if (entries.has('content.xml')) {
                        const odtHtml = this.renderOdtZipToHtml(entries);
                        if (odtHtml) return odtHtml;
                    }
                    if (entries.has('word/document.xml')) {
                        const dec = new TextDecoder('utf-8');
                        const docXmlStr = dec.decode(entries.get('word/document.xml'));
                        const stylesXmlStr = entries.has('word/styles.xml') ? dec.decode(entries.get('word/styles.xml')) : '';
                        const numberingXmlStr = entries.has('word/numbering.xml') ? dec.decode(entries.get('word/numbering.xml')) : '';

                        const mediaDataUris = new Map();
                        const parseRelsXml = (relsBytes) => {
                            const map = new Map();
                            if (!relsBytes) return map;
                            try {
                                const rDoc = new DOMParser().parseFromString(dec.decode(relsBytes), 'application/xml');
                                const rNodes = rDoc.getElementsByTagName('*');
                                for (let i = 0; i < rNodes.length; i++) {
                                    const rn = rNodes[i];
                                    if ((rn.localName || rn.nodeName.split(':').pop()) === 'Relationship') {
                                        const id = rn.getAttribute('Id');
                                        const target = rn.getAttribute('Target') || '';
                                        const external = (rn.getAttribute('TargetMode') || '').toLowerCase() === 'external';
                                        if (id) map.set(id, { target, external });
                                    }
                                }
                            } catch (_) {}
                            return map;
                        };

                        entries.forEach((b, path) => {
                            if (/^word\/media\//i.test(path) || /^media\//i.test(path)) {
                                const mExt = (path.split('.').pop() || 'png').toLowerCase();
                                const imgMime = (mExt === 'jpg' || mExt === 'jpeg') ? 'image/jpeg'
                                    : (mExt === 'gif' ? 'image/gif'
                                        : (mExt === 'webp' ? 'image/webp'
                                            : (mExt === 'svg' ? 'image/svg+xml'
                                                : (mExt === 'bmp' ? 'image/bmp' : 'image/png'))));
                                const uri = this.bytesToDataUri(b, imgMime);
                                mediaDataUris.set(path, uri);
                                mediaDataUris.set(path.replace(/^word\//i, ''), uri);
                            }
                        });

                        const relsMap = parseRelsXml(entries.get('word/_rels/document.xml.rels'));
                        const headerXmlStrs = [];
                        const footerXmlStrs = [];
                        entries.forEach((b, path) => {
                            const hm = path.match(/^word\/(header\d+\.xml)$/i);
                            if (hm) {
                                headerXmlStrs.push({
                                    xml: dec.decode(b),
                                    rels: parseRelsXml(entries.get(`word/_rels/${hm[1]}.rels`))
                                });
                            }
                            const fm = path.match(/^word\/(footer\d+\.xml)$/i);
                            if (fm) {
                                footerXmlStrs.push({
                                    xml: dec.decode(b),
                                    rels: parseRelsXml(entries.get(`word/_rels/${fm[1]}.rels`))
                                });
                            }
                        });

                        const rendered = this.renderWordXmlDocumentToHtml(docXmlStr, {
                            stylesXmlStr,
                            numberingXmlStr,
                            headerXmlStrs,
                            footerXmlStrs,
                            mediaDataUris,
                            relsMap
                        });
                        if (rendered) return rendered;
                    }
                    return '';
                }

                // 2. Legacy Binary Word 97–2003 OLE2 (.doc)
                if (isOle) {
                    const oleHtml = this.extractLegacyOleDocToHtml(bytes);
                    if (oleHtml) return oleHtml;
                    return '';
                }

                // 3. Text-serialized Word formats: RTF ({\rtf...), Word 2003 XML (<w:wordDocument>), MHTML (.doc), or HTML-as-.doc
                let rawText = '';
                if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
                    rawText = new TextDecoder('utf-16le').decode(bytes.subarray(2));
                } else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
                    rawText = new TextDecoder('utf-16be').decode(bytes.subarray(2));
                } else {
                    rawText = new TextDecoder('utf-8').decode(bytes);
                }
                const trimmed = rawText.trimStart();

                if (trimmed.startsWith('{\\rtf') || ext === 'rtf' || mime.includes('rtf')) {
                    const rtfHtml = this.convertRtfToHtml(rawText);
                    if (rtfHtml) return rtfHtml;
                }

                if (/^MIME-Version:/i.test(trimmed) || /Content-Type:\s*multipart\/related/i.test(rawText.slice(0, 2000))) {
                    const mht = this.parseRawEmlForViewer(rawText, filename);
                    if (mht?.cleanBodyHtml) return mht.cleanBodyHtml;
                }

                if (/<w:wordDocument\b|<pkg:package\b|<w:document\b|<w:body\b/i.test(rawText.slice(0, 4000))) {
                    const xmlHtml = this.renderWordXmlDocumentToHtml(rawText);
                    if (xmlHtml) return xmlHtml;
                }

                if (/<(!doctype\s+html|html|body|table|div|p|span|h[1-6])\b/i.test(trimmed.slice(0, 2000))) {
                    const cleanedMso = rawText
                        .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
                        .replace(/<\/?o:p[^>]*>/gi, '')
                        .replace(/<xml[\s\S]*?<\/xml>/gi, '');
                    const hDoc = new DOMParser().parseFromString(cleanedMso, 'text/html');
                    hDoc.querySelectorAll('script, iframe, object, embed, base, meta, link').forEach(e => e.remove());
                    if (hDoc.body?.innerHTML?.trim()) return hDoc.body.innerHTML;
                }

                return `<div style="white-space:pre-wrap;">${esc(rawText)}</div>`;
            },

            async openDocumentViewerForAtt(accountEmail, att) {
                const viewerWin = window.open('', '_blank', 'width=1080,height=780,menubar=yes,toolbar=yes,location=no,resizable=yes,scrollbars=yes');
                if (!viewerWin) {
                    this.toast('Please allow popups for PureMail to view documents in a separate window');
                    return;
                }

                viewerWin.document.open();
                viewerWin.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Loading ${esc(att.name)}…</title><style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#000000;color:#f5f5f5;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:14px;}.spin{width:30px;height:30px;border:3px solid #262626;border-top-color:#10b981;border-radius:50%;animation:sp .75s linear infinite;}@keyframes sp{to{transform:rotate(360deg);}}</style></head><body><div class="spin"></div><div>Loading <strong>${esc(att.name)}</strong> ${att.size ? `(${esc(att.size)})` : ''}…</div></body></html>`);
                viewerWin.document.close();

                try {
                    const fullAtt = await this.hydrateAttachmentBase64(accountEmail, att);
                    const bytes = this.decodeBase64SafeToBytes(fullAtt?.base64Data || '');

                    const mime = this.inferViewableMime(att);
                    const ext = (String(att.name || '').split('.').pop() || '').toLowerCase();

                    const isZipMagic = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04;
                    const headPreview = bytes.length ? new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 256))).trimStart() : '';
                    const isRtfMagic = headPreview.startsWith('{\rtf');

                    const isPdf = ext === 'pdf' || mime === 'application/pdf';
                    const isDocx = ['docx', 'docm', 'dotx'].includes(ext) || mime.includes('officedocument.wordprocessingml') || (isZipMagic && (ext === 'doc' || mime === 'application/msword'));
                    const isWord = isDocx || ['doc', 'rtf', 'odt'].includes(ext) || mime === 'application/msword' || mime.includes('ms-word') || mime.includes('rtf') || mime.includes('opendocument.text') || isRtfMagic;
                    const isSheet = !isWord && (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel') || mime.startsWith('text/csv'));
                    const isImage = !isWord && (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext));
                    const isAudio = mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(ext);
                    const isVideo = mime.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(ext);
                    const isEml = !isWord && (ext === 'eml' || mime === 'message/rfc822');
                    const isHtmlDoc = !isEml && !isWord && (ext === 'html' || ext === 'htm' || mime.startsWith('text/html'));
                    const isXmlText = !isWord && !isSheet && (ext === 'xml' || mime === 'text/xml' || mime === 'application/xml');
                    const isTextLike = !isPdf && !isWord && !isSheet && !isImage && !isAudio && !isVideo && (isEml || isHtmlDoc || isXmlText || mime.startsWith('text/') || mime.includes('json') || ['txt', 'log', 'md', 'json', 'js', 'ts', 'py', 'sql', 'css', 'yaml', 'yml'].includes(ext));

                    let textDecoded = '';
                    if (isTextLike) {
                        try {
                            textDecoded = new TextDecoder('utf-8').decode(bytes);
                            if (ext === 'json' || mime.includes('json')) {
                                textDecoded = JSON.stringify(JSON.parse(textDecoded), null, 2);
                            }
                        } catch (_) {}
                    }

                    const wordHtml = isWord ? await this.convertWordBytesToHtml(bytes, att.name, mime) : '';
                    const emlModel = isEml ? this.parseRawEmlForViewer(textDecoded, att.name) : null;
                    const preparedHtmlDoc = isHtmlDoc ? this.prepareHtmlAttachmentForViewer(textDecoded) : '';

                    let downloadName = att.name || 'document';
                    if (isEml && !/\.eml$/i.test(downloadName)) downloadName += '.eml';

                    const attPayload = {
                        name: downloadName,
                        size: att.size || `${Math.max(1, Math.round(bytes.length / 1024))} KB`,
                        mime,
                        ext,
                        bytes,
                        isPdf,
                        isDocx,
                        isWord,
                        wordHtml,
                        isSheet,
                        isImage,
                        isAudio,
                        isVideo,
                        isEml,
                        isHtmlDoc,
                        isTextLike,
                        textDecoded,
                        emlModel,
                        preparedHtmlDoc,
                        searchTerms: this.getActiveSearchHighlightTerms ? this.getActiveSearchHighlightTerms() : []
                    };

                    const safeTitle = esc(downloadName);
                    const safeMeta = esc([attPayload.size, ext ? ext.toUpperCase() : mime].filter(Boolean).join(' • '));
                    const chipCss = this.getInlineBodyChipExportCss();

                    viewerWin.document.open();
                    viewerWin.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>${safeTitle} — PureMail Viewer</title>
    ${isDocx ? '<script src="https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js"><\/script>' : ''}
    ${isSheet ? '<script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"><\/script>' : ''}
    ${(isPdf && attPayload.searchTerms?.length) ? '<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"><\/script>' : ''}
    <style>
        * { box-sizing: border-box; }
        body { margin: 0; height: 100vh; display: flex; flex-direction: column; font-family: Inter, system-ui, -apple-system, sans-serif; background: #000000; color: #f5f5f5; overflow: hidden; }
        .topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; background: #0d0d0d; border-bottom: 1px solid #262626; flex-shrink: 0; flex-wrap: wrap; }
        .file-info { min-width: 0; flex: 1; }
        .file-title { font-weight: 700; font-size: 14px; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .file-meta { font-size: 11.5px; color: #a3a3a3; margin-top: 2px; }
        .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .btn { border: 1px solid #333333; background: #1a1a1a; color: #f5f5f5; padding: 7px 13px; border-radius: 9px; font-size: 12.5px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; transition: background 0.15s; }
        .btn:hover { background: #292929; }
        .btn-emerald { background: #059669; border-color: #059669; color: #ffffff; }
        .btn-emerald:hover { background: #047857; }
        .btn-indigo { background: #4f46e5; border-color: #4f46e5; color: #ffffff; }
        .btn-indigo:hover { background: #4338ca; }
        .stage { flex: 1; overflow: auto; position: relative; display: flex; flex-direction: column; }
        .paper-wrap { flex: 1; overflow: auto; padding: 28px 20px; background: #000000; }
        .paper { max-width: 900px; margin: 0 auto; background: #ffffff; color: #0f172a; border-radius: 12px; padding: 34px 42px; box-shadow: 0 20px 50px rgba(0,0,0,0.65); line-height: 1.65; font-size: 14px; overflow-x: auto; word-break: break-word; }
        .paper table, .paper table.pm-word-tbl { border-collapse: collapse; width: 100%; max-width: 100%; margin: 12px 0; font-size: 13.5px; }
        .paper th, .paper td { border: 1px solid #cbd5e1; padding: 7px 11px; text-align: left; vertical-align: top; }
        .paper th { background: #f1f5f9; font-weight: 700; }
        .paper img { max-width: 100%; height: auto; }
        .paper a { color: #2563eb; }
        .paper h1 { font-size: 23px; font-weight: 700; margin: 16px 0 8px; line-height: 1.3; color: #0f172a; }
        .paper h2 { font-size: 19px; font-weight: 700; margin: 14px 0 7px; line-height: 1.35; color: #0f172a; }
        .paper h3 { font-size: 16px; font-weight: 700; margin: 12px 0 6px; line-height: 1.4; color: #1e293b; }
        .paper h4, .paper h5, .paper h6 { font-size: 14.5px; font-weight: 700; margin: 10px 0 4px; color: #1e293b; }
        .paper p { margin: 0 0 8px 0; }
        .paper p.pm-word-empty-p { margin: 0 0 4px 0; line-height: 0.9; }
        .paper ul, .paper ol { margin: 6px 0 10px 22px; padding: 0; }
        .paper li { margin: 3px 0; }
        .paper .pm-word-hdr { padding-bottom: 12px; margin-bottom: 18px; border-bottom: 1px solid #e2e8f0; color: #475569; font-size: 12.5px; }
        .paper .pm-word-ftr { padding-top: 12px; margin-top: 22px; border-top: 1px solid #e2e8f0; color: #64748b; font-size: 12px; }
        .paper hr.pm-word-pagebreak { border: 0; border-top: 2px dashed #cbd5e1; margin: 24px 0; }
        .sheet-tabs { display: flex; gap: 6px; padding: 8px 16px; background: #0d0d0d; border-bottom: 1px solid #262626; overflow-x: auto; flex-shrink: 0; }
        .sheet-tab { padding: 5px 12px; border-radius: 7px; font-size: 12px; font-weight: 600; cursor: pointer; border: 1px solid #262626; background: #000000; color: #d4d4d4; white-space: nowrap; }
        .sheet-tab.active { background: #059669; border-color: #059669; color: #fff; }
        .sheet-grid-wrap { flex: 1; overflow: auto; background: #ffffff; color: #0f172a; padding: 0; }
        .sheet-grid-wrap table { border-collapse: collapse; min-width: 100%; font-size: 12.5px; }
        .sheet-grid-wrap td, .sheet-grid-wrap th { border: 1px solid #cbd5e1; padding: 6px 10px; white-space: pre-wrap; }
        .sheet-grid-wrap tr:first-child td, .sheet-grid-wrap th { background: #f8fafc; font-weight: 700; position: sticky; top: 0; z-index: 2; }
        pre.code-box { margin: 0; padding: 24px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.55; color: #ededed; white-space: pre-wrap; word-break: break-word; }
        .img-stage { flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 24px; background: #000000; }
        .img-stage img { max-width: 100%; max-height: 100%; object-fit: contain; transition: transform 0.15s ease; border-radius: 6px; box-shadow: 0 12px 40px rgba(0,0,0,0.7); }
        .fallback-box { margin: auto; max-width: 480px; background: #111111; border: 1px solid #262626; border-radius: 18px; padding: 30px; text-align: center; }
        mark.pm-viewer-hl { background: #fde047 !important; color: #0f172a !important; padding: 0 2px; border-radius: 3px; font-weight: 700; box-shadow: 0 0 0 1px rgba(234,179,8,0.5); }
        mark.pm-viewer-hl.pm-hl-active { background: #f97316 !important; color: #ffffff !important; outline: 2px solid #ea580c; }
        .search-nav-pill { display: none; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 9px; background: #1e1b4b; border: 1px solid #4f46e5; font-size: 12px; font-weight: 600; color: #fde047; }
        .search-nav-pill.visible { display: inline-flex; }
        .search-nav-btn { border: 0; background: #312e81; color: #fff; width: 22px; height: 22px; border-radius: 6px; cursor: pointer; font-size: 11px; font-weight: 700; }
        .search-nav-btn:hover { background: #4f46e5; }
        .pdf-pages-wrap { flex: 1; overflow: auto; padding: 24px 16px; background: #111827; display: flex; flex-direction: column; align-items: center; gap: 20px; }
        .pdf-page-box { position: relative; background: #ffffff; box-shadow: 0 16px 40px rgba(0,0,0,0.6); border-radius: 4px; overflow: hidden; flex-shrink: 0; }
        .pdf-page-box canvas { display: block; }
        .pdf-hl-box { position: absolute; background: rgba(250, 204, 21, 0.48); border-bottom: 2px solid #eab308; border-radius: 2px; pointer-events: none; mix-blend-mode: multiply; }
        .pdf-hl-box.pm-hl-active { background: rgba(249, 115, 22, 0.52); border: 2px solid #ea580c; }
        ${chipCss}
        @media print {
            .topbar, .sheet-tabs { display: none !important; }
            body, .stage, .paper-wrap { background: #fff !important; color: #000 !important; height: auto !important; overflow: visible !important; }
            .paper { box-shadow: none !important; padding: 0 !important; max-width: 100% !important; }
        }
    </style>
</head>
<body>
    <div class="topbar">
        <div class="file-info">
            <div class="file-title">${safeTitle}</div>
            <div class="file-meta">${safeMeta}</div>
        </div>
        <div class="actions">
            <div id="viewerSearchNav" class="search-nav-pill">
                <span id="viewerSearchCount">0 matches</span>
                <button class="search-nav-btn" type="button" onclick="stepViewerMatch(-1)" title="Previous match">&#9650;</button>
                <button class="search-nav-btn" type="button" onclick="stepViewerMatch(1)" title="Next match">&#9660;</button>
            </div>
            ${(isPdf && attPayload.searchTerms?.length) ? '<button class="btn" type="button" id="toggleNativePdfBtn" onclick="toggleNativePdfMode()">Native PDF View</button>' : ''}
            ${isImage ? `
                <button class="btn" type="button" onclick="zoomImg(-0.25)">−</button>
                <button class="btn" type="button" onclick="resetImg()">100%</button>
                <button class="btn" type="button" onclick="zoomImg(0.25)">+</button>
                <button class="btn" type="button" onclick="rotateImg()">↻ Rotate</button>
            ` : ''}
            ${(isHtmlDoc || isEml) ? `<button class="btn" type="button" id="toggleHtmlBtn" onclick="toggleHtmlRender()">View Raw Source</button>` : ''}
            <button class="btn" type="button" onclick="printDoc()">Print</button>
            <button class="btn btn-emerald" type="button" onclick="openInDefaultPcViewer()" title="Save &amp; open with your PC's default desktop app">Open in Default PC Viewer</button>
            <a class="btn btn-indigo" id="topDownloadLink" href="#" download="${safeTitle}">Download</a>
        </div>
    </div>
    <div id="stage" class="stage"></div>

    <script>
        let activeData = null;
        let localBlobUrl = '';
        let zoom = 1;
        let rot = 0;
        let showingRendered = true;
        let useNativePdf = false;
        let viewerMatches = [];
        let activeMatchIdx = 0;

        function escRegExp(s) {
            const specials = '.*+?^$' + '{}()|[]' + String.fromCharCode(92);
            let out = '';
            const str = String(s || '');
            for (let i = 0; i < str.length; i++) {
                const ch = str[i];
                if (specials.indexOf(ch) !== -1) out += String.fromCharCode(92);
                out += ch;
            }
            return out;
        }

        function buildViewerSearchRegex(terms) {
            const clean = (Array.isArray(terms) ? terms : [])
                .map(function(t) { return String(t || '').trim(); })
                .filter(function(t) { return t.length >= 2; })
                .sort(function(a, b) { return b.length - a.length; });
            if (!clean.length) return null;
            try {
                return new RegExp('(' + clean.map(escRegExp).join('|') + ')', 'gi');
            } catch (e) {
                return null;
            }
        }

        function updateViewerMatchUI(scrollToActive) {
            const nav = document.getElementById('viewerSearchNav');
            const cnt = document.getElementById('viewerSearchCount');
            if (!nav || !cnt) return;
            if (!viewerMatches.length) {
                if (activeData && activeData.searchTerms && activeData.searchTerms.length) {
                    nav.classList.add('visible');
                    cnt.textContent = '0 matches';
                } else {
                    nav.classList.remove('visible');
                }
                return;
            }
            nav.classList.add('visible');
            if (activeMatchIdx < 0) activeMatchIdx = viewerMatches.length - 1;
            if (activeMatchIdx >= viewerMatches.length) activeMatchIdx = 0;
            viewerMatches.forEach(function(el, i) {
                el.classList.toggle('pm-hl-active', i === activeMatchIdx);
            });
            cnt.textContent = (activeMatchIdx + 1) + ' / ' + viewerMatches.length;
            if (scrollToActive && viewerMatches[activeMatchIdx]) {
                try {
                    viewerMatches[activeMatchIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
                } catch (_) {}
            }
        }

        function stepViewerMatch(delta) {
            if (!viewerMatches.length) return;
            activeMatchIdx = (activeMatchIdx + delta + viewerMatches.length) % viewerMatches.length;
            updateViewerMatchUI(true);
        }

        function applySearchHighlightsInNode(rootEl, terms) {
            viewerMatches = [];
            activeMatchIdx = 0;
            const rx = buildViewerSearchRegex(terms);
            if (!rootEl || !rx) {
                updateViewerMatchUI(false);
                return 0;
            }
            const docObj = rootEl.ownerDocument || document;
            const walker = docObj.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
                acceptNode: function(nd) {
                    const p = nd.parentElement;
                    if (!p || !nd.nodeValue || !nd.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                    if (p.closest('script, style, mark, button')) return NodeFilter.FILTER_REJECT;
                    rx.lastIndex = 0;
                    return rx.test(nd.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
                }
            });
            const textNodes = [];
            while (walker.nextNode()) textNodes.push(walker.currentNode);
            textNodes.forEach(function(tn) {
                const txt = tn.nodeValue;
                rx.lastIndex = 0;
                const frag = docObj.createDocumentFragment();
                let last = 0;
                let m;
                while ((m = rx.exec(txt)) !== null) {
                    if (m.index > last) frag.appendChild(docObj.createTextNode(txt.slice(last, m.index)));
                    const mk = docObj.createElement('mark');
                    mk.className = 'pm-viewer-hl';
                    mk.style.cssText = 'background:#fde047;color:#0f172a;padding:0 2px;border-radius:3px;font-weight:700;';
                    mk.textContent = m[0];
                    frag.appendChild(mk);
                    viewerMatches.push(mk);
                    last = m.index + m[0].length;
                    if (!m[0].length) rx.lastIndex++;
                }
                if (last < txt.length) frag.appendChild(docObj.createTextNode(txt.slice(last)));
                if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
            });
            updateViewerMatchUI(true);
            return viewerMatches.length;
        }

        async function renderPdfWithSearchHighlights(data) {
            const stage = document.getElementById('stage');
            if (!stage) return false;
            if (!window.pdfjsLib || useNativePdf || !(data.searchTerms && data.searchTerms.length)) {
                const hashSearch = (data.searchTerms && data.searchTerms[0]) ? ('#search=' + encodeURIComponent(data.searchTerms[0])) : '';
                stage.innerHTML = '<iframe src="' + localBlobUrl + hashSearch + '" style="width:100%;height:100%;border:0;background:#ffffff;flex:1;"></iframe>';
                return true;
            }
            try {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                stage.innerHTML = '<div class="pdf-pages-wrap" id="pdfPagesWrap"></div>';
                const wrap = document.getElementById('pdfPagesWrap');
                const pdfBytes = new Uint8Array(data.bytes);
                const pdfDoc = await window.pdfjsLib.getDocument({ data: pdfBytes }).promise;
                const rx = buildViewerSearchRegex(data.searchTerms);
                viewerMatches = [];
                activeMatchIdx = 0;

                const maxPages = Math.min(pdfDoc.numPages, 60);
                for (let pNum = 1; pNum <= maxPages; pNum++) {
                    const page = await pdfDoc.getPage(pNum);
                    const scale = 1.45;
                    const viewport = page.getViewport({ scale: scale });
                    const pageBox = document.createElement('div');
                    pageBox.className = 'pdf-page-box';
                    pageBox.style.width = Math.round(viewport.width) + 'px';
                    pageBox.style.height = Math.round(viewport.height) + 'px';

                    const canvas = document.createElement('canvas');
                    const dpr = Math.min(window.devicePixelRatio || 1, 2);
                    canvas.width = Math.round(viewport.width * dpr);
                    canvas.height = Math.round(viewport.height * dpr);
                    canvas.style.width = Math.round(viewport.width) + 'px';
                    canvas.style.height = Math.round(viewport.height) + 'px';
                    const ctx = canvas.getContext('2d');
                    ctx.scale(dpr, dpr);
                    pageBox.appendChild(canvas);
                    wrap.appendChild(pageBox);

                    await page.render({ canvasContext: ctx, viewport: viewport }).promise;

                    if (rx) {
                        const textContent = await page.getTextContent();
                        const items = textContent.items || [];
                        let joined = '';
                        const spansMeta = [];
                        items.forEach(function(it) {
                            const str = String(it.str || '');
                            const start = joined.length;
                            joined += str + ' ';
                            spansMeta.push({ start: start, end: start + str.length, item: it });
                        });
                        rx.lastIndex = 0;
                        let m;
                        while ((m = rx.exec(joined)) !== null) {
                            const mStart = m.index;
                            const mEnd = m.index + m[0].length;
                            let firstBox = null;
                            spansMeta.forEach(function(sm) {
                                if (sm.end <= mStart || sm.start >= mEnd) return;
                                const tx = window.pdfjsLib.Util.transform(viewport.transform, sm.item.transform);
                                const fontH = Math.max(11, Math.hypot(tx[2], tx[3]));
                                const fullW = (sm.item.width || 12) * scale;
                                const itemLen = Math.max(1, sm.end - sm.start);
                                const subS = Math.max(0, mStart - sm.start) / itemLen;
                                const subE = Math.min(itemLen, mEnd - sm.start) / itemLen;
                                const hl = document.createElement('div');
                                hl.className = 'pdf-hl-box';
                                hl.style.left = Math.round(tx[4] + fullW * subS) + 'px';
                                hl.style.top = Math.round(tx[5] - fontH * 0.88) + 'px';
                                hl.style.width = Math.max(8, Math.round(fullW * (subE - subS))) + 'px';
                                hl.style.height = Math.round(fontH * 1.12) + 'px';
                                pageBox.appendChild(hl);
                                if (!firstBox) firstBox = hl;
                            });
                            if (firstBox) viewerMatches.push(firstBox);
                            if (!m[0].length) rx.lastIndex++;
                        }
                    }
                }
                updateViewerMatchUI(true);
                return true;
            } catch (err) {
                const hashSearch = (data.searchTerms && data.searchTerms[0]) ? ('#search=' + encodeURIComponent(data.searchTerms[0])) : '';
                stage.innerHTML = '<iframe src="' + localBlobUrl + hashSearch + '" style="width:100%;height:100%;border:0;background:#ffffff;flex:1;"></iframe>';
                return true;
            }
        }

        function toggleNativePdfMode() {
            useNativePdf = !useNativePdf;
            const b = document.getElementById('toggleNativePdfBtn');
            if (b) b.textContent = useNativePdf ? 'Highlighted PDF View' : 'Native PDF View';
            if (activeData && activeData.isPdf) {
                renderPdfWithSearchHighlights(activeData);
            }
        }

        function escHtml(s) {
            const d = document.createElement('div');
            d.textContent = s == null ? '' : String(s);
            return d.innerHTML;
        }

        function zoomImg(delta) {
            zoom = Math.max(0.2, Math.min(5, zoom + delta));
            applyImgTransform();
        }
        function resetImg() { zoom = 1; rot = 0; applyImgTransform(); }
        function rotateImg() { rot = (rot + 90) % 360; applyImgTransform(); }
        function applyImgTransform() {
            const el = document.getElementById('previewImgEl');
            if (el) {
                el.style.maxWidth = zoom === 1 ? '100%' : 'none';
                el.style.maxHeight = zoom === 1 ? '100%' : 'none';
                el.style.transform = 'scale(' + zoom + ') rotate(' + rot + 'deg)';
            }
        }

        function printDoc() {
            const frame = document.getElementById('htmlDocFrame');
            if (frame && frame.contentWindow && showingRendered) {
                frame.contentWindow.focus();
                frame.contentWindow.print();
                return;
            }
            window.print();
        }

        async function openInDefaultPcViewer() {
            if (!activeData) return;
            if (window.showSaveFilePicker) {
                try {
                    const extClean = activeData.ext ? '.' + activeData.ext : '';
                    const opts = { suggestedName: activeData.name };
                    if (extClean && extClean.length <= 9) {
                        const baseMime = (activeData.mime || 'application/octet-stream').split(';')[0];
                        opts.types = [{
                            description: (activeData.ext.toUpperCase() + ' File'),
                            accept: { [baseMime]: [extClean] }
                        }];
                    }
                    const handle = await window.showSaveFilePicker(opts);
                    const writable = await handle.createWritable();
                    await writable.write(new Blob([activeData.bytes], { type: activeData.mime }));
                    await writable.close();
                    alert('Saved "' + handle.name + '". Open the saved file to launch it in your default PC app.');
                    return;
                } catch (err) {
                    if (err && err.name === 'AbortError') return;
                }
            }
            const a = document.createElement('a');
            a.href = localBlobUrl;
            a.download = activeData.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
        }

        function renderVisualHtmlOrEml() {
            const stage = document.getElementById('stage');
            if (!stage || !activeData) return;

            if (activeData.isEml && activeData.emlModel) {
                const parsed = activeData.emlModel;
                let attChips = '';
                if (parsed.files && parsed.files.length) {
                    const linksHtml = parsed.files.map(function(f) {
                        const fUrl = URL.createObjectURL(new Blob([f.bytes], { type: f.mime || 'application/octet-stream' }));
                        return '<a href="' + fUrl + '" download="' + escHtml(f.name) + '" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;background:#f1f5f9;border:1px solid #cbd5e1;color:#0f172a;text-decoration:none;font-size:12px;font-weight:600;">📎 ' + escHtml(f.name) + ' <span style="color:#64748b;font-weight:400;">(' + f.sizeKb + ' KB)</span></a>';
                    }).join('');
                    attChips = '<div style="margin-top:18px;padding-top:14px;border-top:1px solid #e2e8f0;display:flex;flex-wrap:wrap;gap:8px;">' + linksHtml + '</div>';
                }
                stage.innerHTML = '<div class="paper-wrap"><div class="paper">' +
                    '<div style="border-bottom:2px solid #e2e8f0;padding-bottom:14px;margin-bottom:18px;">' +
                        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#4f46e5;margin-bottom:4px;">Attached Email (.EML)</div>' +
                        '<h1 style="margin:0 0 10px 0;font-size:20px;color:#0f172a;line-height:1.35;">' + escHtml(parsed.subject) + '</h1>' +
                        (parsed.from ? '<div style="font-size:12.5px;color:#334155;margin-top:3px;"><strong>From:</strong> ' + escHtml(parsed.from) + '</div>' : '') +
                        (parsed.to ? '<div style="font-size:12.5px;color:#334155;margin-top:2px;"><strong>To:</strong> ' + escHtml(parsed.to) + '</div>' : '') +
                        (parsed.cc ? '<div style="font-size:12.5px;color:#334155;margin-top:2px;"><strong>Cc:</strong> ' + escHtml(parsed.cc) + '</div>' : '') +
                        (parsed.date ? '<div style="font-size:12px;color:#64748b;margin-top:2px;"><strong>Date:</strong> ' + escHtml(parsed.date) + '</div>' : '') +
                    '</div>' +
                    '<div id="emlBodyHost" style="overflow-x:auto;"></div>' +
                    attChips +
                '</div></div>';
                const host = document.getElementById('emlBodyHost');
                if (host) {
                    host.innerHTML = parsed.cleanBodyHtml || '';
                    applySearchHighlightsInNode(stage, activeData.searchTerms);
                }
                return;
            }

            const frame = document.createElement('iframe');
            frame.id = 'htmlDocFrame';
            frame.style.cssText = 'border:0;width:100%;height:100%;background:#ffffff;flex:1;';
            stage.innerHTML = '';
            stage.appendChild(frame);
            frame.onload = function() {
                try {
                    if (frame.contentDocument && frame.contentDocument.body && activeData.searchTerms && activeData.searchTerms.length) {
                        applySearchHighlightsInNode(frame.contentDocument.body, activeData.searchTerms);
                    }
                } catch (_) {}
            };
            frame.srcdoc = activeData.preparedHtmlDoc || activeData.textDecoded || '';
        }

        function toggleHtmlRender() {
            if (!activeData) return;
            showingRendered = !showingRendered;
            const btn = document.getElementById('toggleHtmlBtn');
            if (btn) {
                btn.textContent = showingRendered ? 'View Raw Source' : (activeData.isEml ? 'Formatted Mail' : 'Render Document');
            }
            const stage = document.getElementById('stage');
            if (showingRendered) {
                renderVisualHtmlOrEml();
            } else if (stage) {
                stage.innerHTML = '<pre class="code-box">' + escHtml(activeData.textDecoded) + '</pre>';
            }
        }

        async function renderAttachmentStage(data) {
            activeData = data;
            const stage = document.getElementById('stage');
            if (!stage || !data) return;

            if (!localBlobUrl) {
                const localBlob = new Blob([data.bytes], { type: data.mime || 'application/octet-stream' });
                localBlobUrl = URL.createObjectURL(localBlob);
            }
            const dlLink = document.getElementById('topDownloadLink');
            if (dlLink) {
                dlLink.href = localBlobUrl;
                dlLink.download = data.name || 'attachment';
            }

            if (data.isPdf) {
                await renderPdfWithSearchHighlights(data);
                window.__pmRendered = true;
                return;
            }
            if (data.isImage) {
                stage.innerHTML = '<div class="img-stage"><img id="previewImgEl" src="' + localBlobUrl + '" alt="' + escHtml(data.name) + '"></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isVideo) {
                stage.innerHTML = '<div class="img-stage"><video controls autoplay style="max-width:100%;max-height:100%;border-radius:12px;"><source src="' + localBlobUrl + '" type="' + data.mime + '"></video></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isAudio) {
                stage.innerHTML = '<div class="img-stage"><audio controls autoplay src="' + localBlobUrl + '" style="width:420px;max-width:90vw;"></audio></div>';
                window.__pmRendered = true;
                return;
            }
            if (data.isEml || data.isHtmlDoc) {
                renderVisualHtmlOrEml();
                window.__pmRendered = true;
                return;
            }
            if (data.isWord) {
                stage.innerHTML = '<div class="paper-wrap"><div class="paper" id="docxPaper"></div></div>';
                const paper = document.getElementById('docxPaper');
                if (data.wordHtml && data.wordHtml.trim()) {
                    if (paper) {
                        paper.innerHTML = data.wordHtml;
                        applySearchHighlightsInNode(paper, data.searchTerms);
                    }
                    window.__pmRendered = true;
                    return;
                }
                if (data.isDocx && window.mammoth) {
                    try {
                        const localCopy = new Uint8Array(data.bytes);
                        const res = await window.mammoth.convertToHtml({ arrayBuffer: localCopy.buffer });
                        if (paper && res && res.value) {
                            paper.innerHTML = res.value;
                            applySearchHighlightsInNode(paper, data.searchTerms);
                            window.__pmRendered = true;
                            return;
                        }
                    } catch (e) {}
                }
                if (paper) {
                    paper.innerHTML = '<p style="color:#475569;">This Word document could not be previewed inline. Click <strong>Open in Default PC Viewer</strong> above to open it directly in Microsoft Word.</p>';
                    window.__pmRendered = true;
                    return;
                }
            }
            if (data.isSheet) {
                if (window.XLSX) {
                    try {
                        const localSheetBytes = new Uint8Array(data.bytes);
                        const wb = window.XLSX.read(localSheetBytes, { type: 'array' });
                        const tabsBar = document.createElement('div');
                        tabsBar.className = 'sheet-tabs';
                        const gridWrap = document.createElement('div');
                        gridWrap.className = 'sheet-grid-wrap';
                        stage.innerHTML = '';
                        stage.appendChild(tabsBar);
                        stage.appendChild(gridWrap);

                        const sheetRx = buildViewerSearchRegex(data.searchTerms);
                        let firstMatchingSheetIdx = 0;
                        let foundMatchingSheet = false;
                        function showSheet(idx) {
                            Array.from(tabsBar.children).forEach(function(b, i) { b.classList.toggle('active', i === idx); });
                            const ws = wb.Sheets[wb.SheetNames[idx]];
                            gridWrap.innerHTML = window.XLSX.utils.sheet_to_html(ws, { editable: false });
                            applySearchHighlightsInNode(gridWrap, data.searchTerms);
                        }
                        wb.SheetNames.forEach(function(sName, idx) {
                            const ws = wb.Sheets[sName];
                            const csvSample = sheetRx ? window.XLSX.utils.sheet_to_csv(ws) : '';
                            if (sheetRx) sheetRx.lastIndex = 0;
                            const hasHit = Boolean(sheetRx && sheetRx.test(csvSample));
                            if (hasHit && !foundMatchingSheet) {
                                foundMatchingSheet = true;
                                firstMatchingSheetIdx = idx;
                            }
                            const b = document.createElement('button');
                            b.type = 'button';
                            b.className = 'sheet-tab' + (idx === 0 ? ' active' : '');
                            b.textContent = hasHit ? (sName + ' • Match') : sName;
                            if (hasHit) b.style.borderColor = '#eab308';
                            b.onclick = function() { showSheet(idx); };
                            tabsBar.appendChild(b);
                        });
                        showSheet(firstMatchingSheetIdx);
                        window.__pmRendered = true;
                        return;
                    } catch (e) {}
                } else {
                    stage.innerHTML = '<div class="paper-wrap"><div class="paper">Loading spreadsheet viewer…</div></div>';
                    return;
                }
            }
            if (data.isTextLike) {
                stage.innerHTML = '<pre class="code-box" id="plainCodeStage">' + escHtml(data.textDecoded) + '</pre>';
                applySearchHighlightsInNode(document.getElementById('plainCodeStage'), data.searchTerms);
                window.__pmRendered = true;
                return;
            }

            stage.innerHTML = '<div class="fallback-box">' +
                '<h2 style="margin:0 0 10px;font-size:18px;">Open in Default PC Viewer</h2>' +
                '<p style="margin:0 0 20px;font-size:13px;color:#94a3b8;line-height:1.55;"><strong>' + escHtml(data.name) + '</strong> (' + escHtml(data.size) + ') uses a desktop binary format. Click below to open it with your default PC application or download a copy.</p>' +
                '<div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">' +
                    '<button class="btn btn-emerald" type="button" onclick="openInDefaultPcViewer()">Open in Default PC Viewer</button>' +
                    '<a class="btn btn-indigo" href="' + localBlobUrl + '" download="' + escHtml(data.name) + '">Download File</a>' +
                '</div>' +
            '</div>';
            window.__pmRendered = true;
        }

        window.__pmRenderViewer = renderAttachmentStage;
        window.addEventListener('load', function() {
            if (!window.__pmRendered && window.__pmAttData) {
                renderAttachmentStage(window.__pmAttData);
            }
        });
    <\/script>
</body>
</html>`);
                    viewerWin.document.close();
                    viewerWin.__pmAttData = attPayload;
                    if (typeof viewerWin.__pmRenderViewer === 'function') {
                        viewerWin.__pmRenderViewer(attPayload);
                    }
                } catch (err) {
                    try { viewerWin.close(); } catch (_) {}
                    this.toast(`Preview failed: ${err.message}`);
                }
            },

            async downloadAttachment(compositeKey, msgId, attIdx) {
                const t = this.threads.find(x => x.compositeKey === compositeKey)
                    || this.threadCache.get(compositeKey)
                    || this.meta.snoozed?.[compositeKey]
                    || (compositeKey?.includes('::sched_') ? (this.buildScheduledVirtualThreads?.('ALL') || []).find(x => x.compositeKey === compositeKey) : null);
                const msg = t?.messages.find(m => m.id === msgId);
                const att = msg?.attachments?.[attIdx];
                if (!t || !att) return;

                this.toast(`Downloading ${att.name}...`);
                try {
                    const fullAtt = await this.hydrateAttachmentBase64(t.accountEmail, att);
                    const bytes = this.decodeBase64SafeToBytes(fullAtt?.base64Data || '');
                    const resolvedMime = this.inferViewableMime(att);
                    const blob = new Blob([bytes], { type: resolvedMime });
                    const url = URL.createObjectURL(blob);
                    let dlName = att.name || 'attachment';
                    if (resolvedMime === 'message/rfc822' && !/\.eml$/i.test(dlName)) dlName += '.eml';
                    const a = document.createElement('a');
                    a.href = url; a.download = dlName;
                    document.body.appendChild(a); a.click(); a.remove();
                    URL.revokeObjectURL(url);
                } catch (err) {
                    this.toast(`Download failed: ${err.message}`);
                }
            },

            buildGmailReplyQuoteHtml(targetMsg, fallbackSubject = '') {
                if (!targetMsg || (!targetMsg.bodyHtml && !targetMsg.snippet)) return '';
                try {
                    const activeThread = this.threads?.find?.(x => x.compositeKey === this.activeKey) || this.threadCache?.get?.(this.activeKey);
                    const allNonDraft = (activeThread?.messages || []).filter(m => !m.isDraft);
                    const targetIdx = allNonDraft.findIndex(m => m.id === targetMsg.id);
                    const chainMsgs = targetIdx >= 0 ? allNonDraft.slice(0, targetIdx + 1) : [targetMsg];

                    const stepEntries = [];
                    const seenSigs = new Set();

                    // If replying to a single message that already carries embedded nested quotes, include those earlier steps once (oldest -> newest)
                    if (chainMsgs.length === 1 && targetMsg.bodyHtml) {
                        const embedded = this.extractEmbeddedQuotedStepsFromBody(targetMsg.bodyHtml, targetMsg.subject || fallbackSubject || activeThread?.subject || '');
                        embedded.forEach(emb => {
                            const sig = emb.bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160).toLowerCase();
                            if (sig && !seenSigs.has(sig)) {
                                seenSigs.add(sig);
                                stepEntries.push({
                                    attrHtml: esc(emb.attrLine),
                                    subject: emb.subject || fallbackSubject || activeThread?.subject || '(No Subject)',
                                    bodyHtml: emb.bodyHtml
                                });
                            }
                        });
                    }

                    chainMsgs.forEach(m => {
                        const dt = new Date(Number(m.internalDate || Date.now()));
                        const dateStr = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
                        const timeStr = dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
                        const rawName = (m.senderName || '').trim();
                        const rawEmail = (m.senderEmail || '').trim();
                        const senderPart = (rawEmail && rawName && rawName.toLowerCase() !== rawEmail.toLowerCase())
                            ? `<strong>${esc(rawName)}</strong> &lt;<a href="mailto:${esc(rawEmail)}" target="_blank">${esc(rawEmail)}</a>&gt;`
                            : (rawEmail ? `&lt;<a href="mailto:${esc(rawEmail)}" target="_blank">${esc(rawEmail)}</a>&gt;` : `<strong>${esc(rawName || 'Sender')}</strong>`);

                        // Strip all trailing nested quotes so each step in the reply history ONLY contains its own message text!
                        let ownHtml = m.bodyHtml
                            ? this.extractOwnReplyBodyHtml(m.bodyHtml, true)
                            : `<div>${esc(m.snippet || '')}</div>`;

                        const qDoc = new DOMParser().parseFromString(ownHtml, 'text/html');
                        qDoc.querySelectorAll('[data-pm-divider], [data-pm-orig-src]').forEach(el => {
                            el.removeAttribute('data-pm-divider');
                            el.removeAttribute('data-pm-orig-src');
                        });
                        qDoc.querySelectorAll('img[src^="data:image/"]').forEach(img => {
                            if ((img.getAttribute('src') || '').length > 120000) img.remove();
                        });
                        ownHtml = qDoc.body.innerHTML.trim();

                        const sig = (qDoc.body.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160).toLowerCase();
                        if (sig && seenSigs.has(sig) && chainMsgs.length > 1) return;
                        if (sig) seenSigs.add(sig);

                        stepEntries.push({
                            attrHtml: `On ${esc(dateStr)} at ${esc(timeStr)} ${senderPart} wrote:`,
                            subject: (m.subject || fallbackSubject || activeThread?.subject || '(No Subject)').trim(),
                            bodyHtml: ownHtml || `<div>${esc(m.snippet || '')}</div>`
                        });
                    });

                    if (!stepEntries.length) return '';

                    const cardsHtml = stepEntries.map((st, idx) => {
                        const stepBadge = `<span class="pm-step-badge" data-pm-step-circle="1" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;min-width:20px;margin-right:6px;border-radius:9999px;border:1.5px solid #6366f1;background-color:#eef2ff;color:#4338ca;font-size:10.5px;font-weight:700;line-height:1;">${idx + 1}</span>`;
                        const subjLineHtml = `<div class="pm-quote-subj" style="margin:2px 0 6px 0;font-size:12px;line-height:1.4;color:#475569;"><strong class="pm-quote-subj-lbl" style="color:#64748b;">Subject:</strong> <span class="pm-quote-subj-val" style="font-weight:600;">${esc(st.subject)}</span></div>`;
                        return `<div class="pm-step-history-card" data-pm-step="${idx + 1}" style="margin-top:${idx === 0 ? '4px' : '10px'};padding:9px 12px;border-radius:9px;border:1px solid #e2e8f0;border-left:3px solid #94a3b8;background-color:#f8fafc;"><div dir="ltr" class="gmail_attr" style="font-size:12px;color:#475569;line-height:1.45;">${stepBadge}${st.attrHtml}</div>${subjLineHtml}<div class="pm-step-history-body" style="margin-top:4px;color:#0f172a;">${st.bodyHtml}</div></div>`;
                    }).join('');

                    return `<div class="gmail_quote gmail_quote_container pm-step-history" data-pm-step-organized="1" style="margin-top:12px;">${cardsHtml}</div>`;
                } catch (_) {
                    return '';
                }
            },

            async buildInlinePayload() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return null;
                const acc = this.accounts.find(a => a.email === t.accountEmail);
                const targetMsg = this.getInlineTargetMessage(t);
                const rawInlineHtml = document.getElementById('inlineReplyEditor').innerHTML.trim();
                const htmlBody = this.serializeEditorHtmlForDelivery ? this.serializeEditorHtmlForDelivery(rawInlineHtml) : rawInlineHtml;

                if (this.replyMode === 'forward') {
                    ['inlineFwdTo', 'inlineFwdCc', 'inlineFwdBcc'].forEach(fid => this.commitPendingRecipientInput?.(fid));
                    const to = this.getRecipientFieldValue('inlineFwdTo');
                    const cc = this.getRecipientFieldValue('inlineFwdCc');
                    const bcc = this.getRecipientFieldValue('inlineFwdBcc');
                    if (!to && !cc && !bcc) { this.toast('Enter a recipient in To, Cc, or Bcc to forward'); return null; }
                    const hydratedAtts = (await Promise.all(this.inlineFwdAtts.map(a =>
                        this.hydrateAttachmentBase64(t.accountEmail, a).catch(() => (a?.base64Data ? a : null))
                    ))).filter(a => a && a.base64Data);
                    const cleanAtts = [...hydratedAtts, ...this.inlineAtts].map(a => this.sanitizeAttachmentForMime ? this.sanitizeAttachmentForMime(a) : a).filter(Boolean);
                    const rawBaseSub = (t.subject || targetMsg.subject || '').trim();
                    const strippedSub = rawBaseSub.replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim();
                    const fwdSubject = (strippedSub && strippedSub !== '(No Subject)') ? `Fwd: ${strippedSub}` : (rawBaseSub.toLowerCase().startsWith('fwd:') ? rawBaseSub : `Fwd: ${rawBaseSub}`);
                    const fallbackMsgWithId = targetMsg.messageIdHeader
                        ? targetMsg
                        : ([...(t.messages || [])].reverse().find(m => m.messageIdHeader) || targetMsg);
                    const refChain = [fallbackMsgWithId.referencesHeader, fallbackMsgWithId.messageIdHeader].filter(Boolean).join(' ');
                    return {
                        fromEmail: acc.email,
                        fromName: acc.displayName,
                        to: to || cc || bcc,
                        cc: to ? cc : '',
                        bcc: (!to && !cc) ? '' : bcc,
                        subject: fwdSubject,
                        htmlBody,
                        attachments: cleanAtts,
                        threadId: t.id,
                        sourceCompositeKey: t.compositeKey,
                        inReplyTo: fallbackMsgWithId.messageIdHeader || '',
                        references: refChain
                    };
                }

                const isOwnSent = (targetMsg.senderEmail || '').toLowerCase() === (acc.email || '').toLowerCase();
                let rawTo = isOwnSent ? (targetMsg.to || targetMsg.senderEmail) : (targetMsg.replyTo || targetMsg.senderEmail);
                if (isOwnSent && this.replyMode !== 'replyAll') {
                    const firstOnly = extractCleanEmailList(rawTo)[0];
                    if (firstOnly) rawTo = firstOnly;
                }
                const to = formatEmailsOnly(rawTo) || rawTo;
                let cc = '';
                if (this.replyMode === 'replyAll') {
                    const allRecips = extractCleanEmailList(`${targetMsg.to || ''}, ${targetMsg.cc || ''}`)
                        .filter(em => em !== acc.email.toLowerCase() && !extractCleanEmailList(to).includes(em));
                    cc = allRecips.join(', ');
                }
                const baseSub = targetMsg.subject || t.subject || '';
                return {
                    fromEmail: acc.email, fromName: acc.displayName, to, cc, bcc: '',
                    subject: baseSub.toLowerCase().startsWith('re:') ? baseSub : `Re: ${baseSub}`,
                    htmlBody,
                    quotedReplyHtml: this.buildGmailReplyQuoteHtml(targetMsg, t.subject || ""),
                    inReplyTo: targetMsg.messageIdHeader || '',
                    references: [targetMsg.referencesHeader, targetMsg.messageIdHeader].filter(Boolean).join(' '),
                    attachments: [...this.inlineAtts], threadId: t.id
                };
            },

            async sendInline() {
                const payload = await this.buildInlinePayload();
                if (!payload) return;
                payload._fromInline = true;
                payload._inlineReplyMode = this.replyMode;
                payload._inlineMsgId = this.inlineReplyState?.msgId || null;
                payload._inlineFwdAtts = [...(this.inlineFwdAtts || [])];
                payload._inlineAtts = [...(this.inlineAtts || [])];
                this.closeInlineReplyBox(false);
                this.queueSendWithUndo(payload);
            },

            async popoutInlineReply() {
                let t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const mode = this.replyMode;

                const wasMsgScoped = this.inlineReplyState?.scope === 'msg';
                if (!t.fullLoaded || t.schemaV !== 2) {
                    const fullT = await this.fetchThreadSummary(t.accountEmail, t.id, 'full', true).catch(() => null);
                    if (fullT) {
                        this.replaceThreadEverywhere(fullT);
                        t = fullT;
                        if (mode === 'forward') {
                            const inlineEd = document.getElementById('inlineReplyEditor');
                            const freshTarget = this.getInlineTargetMessage(fullT);
                            if (inlineEd) {
                                const typedDoc = new DOMParser().parseFromString(inlineEd.innerHTML, 'text/html');
                                typedDoc.querySelectorAll('[data-pm-sig], .pm-fwd-history').forEach(n => n.remove());
                                const hasIntro = Boolean(typedDoc.body.textContent?.trim() || typedDoc.body.querySelector('img, table'));
                                const rebuilt = this.buildForwardedThreadHtml(fullT, wasMsgScoped ? freshTarget : null);
                                if (hasIntro) {
                                    const rDoc = new DOMParser().parseFromString(rebuilt, 'text/html');
                                    const firstP = rDoc.body.firstElementChild;
                                    if (firstP && firstP.tagName === 'P' && !firstP.textContent.trim()) firstP.remove();
                                    inlineEd.innerHTML = typedDoc.body.innerHTML + rDoc.body.innerHTML;
                                } else {
                                    inlineEd.innerHTML = rebuilt;
                                }
                            }
                            this.syncFwdAttachmentsAfterChainChange('inlineReplyEditor');
                        }
                    }
                }

                const targetMsg = this.getInlineTargetMessage(t);
                const rawEdHtml = document.getElementById('inlineReplyEditor').innerHTML;
                const edHtml = this.serializeEditorHtmlForDelivery ? this.serializeEditorHtmlForDelivery(rawEdHtml) : rawEdHtml;
                const carriedInlineRemovedKeys = [...(this.inlineRemovedAttKeys || [])];
                const stampAtt = (a) => ({
                    ...a,
                    _attUid: a._attUid || `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    sourceAccountEmail: a.sourceAccountEmail || t.accountEmail
                });

                const rawCarriedAtts = [
                    ...this.inlineFwdAtts.map(stampAtt),
                    ...this.inlineAtts.map(stampAtt)
                ];
                if (mode === 'forward' && rawCarriedAtts.length === 0 && carriedInlineRemovedKeys.length === 0 && (!this.inlineFwdChain || !this.inlineFwdChain.items?.length)) {
                    const srcMsgs = (wasMsgScoped && targetMsg?.id) ? [targetMsg] : (t.messages || []);
                    srcMsgs.forEach(m => {
                        (m.attachments || []).forEach(a => {
                            if (!a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/'))) {
                                rawCarriedAtts.push(stampAtt(a));
                            }
                        });
                    });
                }

                ['inlineFwdTo', 'inlineFwdCc', 'inlineFwdBcc'].forEach(fid => this.commitPendingRecipientInput?.(fid));
                const fwdToVal = this.getRecipientFieldValue('inlineFwdTo');
                const fwdCcVal = this.getRecipientFieldValue('inlineFwdCc');
                const fwdBccVal = this.getRecipientFieldValue('inlineFwdBcc');
                const carriedFwdChain = (mode === 'forward' && this.inlineFwdChain) ? {
                    threadKey: this.inlineFwdChain.threadKey,
                    items: this.inlineFwdChain.items.map(it => ({
                        ...it,
                        attachments: (it.attachments || []).map(stampAtt)
                    })),
                    removedIds: [...this.inlineFwdChain.removedIds],
                    cachedHtml: { ...this.inlineFwdChain.cachedHtml }
                } : null;
                this.closeInlineReplyBox(true);

                const isOwnSent = (targetMsg.senderEmail || '').toLowerCase() === (t.accountEmail || '').toLowerCase();
                let rawReplyTo = isOwnSent ? (targetMsg.to || targetMsg.senderEmail) : (targetMsg.replyTo || targetMsg.senderEmail);
                if (isOwnSent && mode !== 'replyAll') {
                    const firstOnly = extractCleanEmailList(rawReplyTo)[0];
                    if (firstOnly) rawReplyTo = firstOnly;
                }
                let replyAllCc = '';
                if (mode === 'replyAll') {
                    replyAllCc = extractCleanEmailList(`${targetMsg.to || ''}, ${targetMsg.cc || ''}`)
                        .filter(em => em !== t.accountEmail.toLowerCase() && !extractCleanEmailList(rawReplyTo).includes(em))
                        .join(', ');
                }
                const rawBaseSub = (mode === 'forward' ? (t.subject || targetMsg.subject || '') : (targetMsg.subject || t.subject || '')).trim();
                const strippedBaseSub = rawBaseSub.replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim();
                const cleanSub = mode === 'forward'
                    ? ((strippedBaseSub && strippedBaseSub !== '(No Subject)') ? `Fwd: ${strippedBaseSub}` : (rawBaseSub.toLowerCase().startsWith('fwd:') ? rawBaseSub : `Fwd: ${rawBaseSub}`))
                    : (rawBaseSub.toLowerCase().startsWith('re:') ? rawBaseSub : `Re: ${rawBaseSub}`);
                const fallbackMsgWithId = targetMsg.messageIdHeader
                    ? targetMsg
                    : ([...(t.messages || [])].reverse().find(m => m.messageIdHeader) || targetMsg);

                this.openCompose({
                    fromEmail: t.accountEmail,
                    to: mode === 'forward' ? fwdToVal : formatEmailsOnly(rawReplyTo),
                    cc: mode === 'forward' ? fwdCcVal : replyAllCc,
                    bcc: mode === 'forward' ? fwdBccVal : '',
                    subject: cleanSub,
                    bodyHtml: edHtml,
                    attachments: rawCarriedAtts,
                    removedAttKeys: carriedInlineRemovedKeys,
                    fwdChain: carriedFwdChain,
                    threadId: t.id,
                    compositeKey: t.compositeKey,
                    originalBaseSubject: strippedBaseSub,
                    sourceThreadAccount: t.accountEmail,
                    inReplyTo: fallbackMsgWithId.messageIdHeader || '',
                    references: [fallbackMsgWithId.referencesHeader, fallbackMsgWithId.messageIdHeader].filter(Boolean).join(' '),
                    quotedReplyHtml: mode === 'forward' ? '' : this.buildGmailReplyQuoteHtml(targetMsg, t.subject || '')
                });

                const openedSessId = this.activeComposeId;
                if (rawCarriedAtts.some(a => !a.base64Data)) {
                    Promise.all(rawCarriedAtts.map(a =>
                        this.hydrateAttachmentBase64(t.accountEmail, a).catch(() => null)
                    )).then(hydrated => {
                        const byUid = new Map();
                        hydrated.filter(Boolean).forEach(h => {
                            if (h._attUid && h.base64Data) byUid.set(h._attUid, h);
                        });
                        if (!byUid.size) return;
                        const mergeWithoutOverwritingEdits = (arr = []) => arr.map(cur => {
                            const full = cur?._attUid ? byUid.get(cur._attUid) : null;
                            return full ? { ...cur, base64Data: full.base64Data, sourceAccountEmail: full.sourceAccountEmail || cur.sourceAccountEmail } : cur;
                        });
                        const sess = this.composeSessions.find(s => s.id === openedSessId);
                        if (sess) sess.attachments = mergeWithoutOverwritingEdits(sess.attachments || []);
                        if (this.activeComposeId === openedSessId) {
                            this.composeAtts = mergeWithoutOverwritingEdits(this.composeAtts || []);
                            this.syncActiveComposeSessionFromDOM();
                        }
                    }).catch(() => {});
                }
            },

            prepareBodyHtmlForExport(rawBodyHtml) {
                if (!rawBodyHtml) return '<p style="color:#64748b;font-style:italic;">(No content)</p>';
                try {
                    const doc = new DOMParser().parseFromString(rawBodyHtml, 'text/html');
                    const root = doc.querySelector('.gmail-html-body') || doc.body;
                    const clone = root.cloneNode(true);
                    clone.querySelectorAll('script, iframe, object, embed').forEach(el => el.remove());
                    normalizeInlineBodyAttachmentChips(clone, { applyLightPaperInline: true });

                    const isNearWhiteColor = (val) => {
                        const v = String(val || '').trim().toLowerCase();
                        if (!v) return false;
                        if (['#fff', '#ffffff', '#fefefe', '#fafafa', '#f8fafc', '#f5f5f5', '#f1f5f9', '#ededed', '#e5e5e5', 'white'].includes(v)) return true;
                        const rgb = v.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                        if (rgb && Number(rgb[1]) > 220 && Number(rgb[2]) > 220 && Number(rgb[3]) > 220) return true;
                        return false;
                    };

                    const isVeryDarkBg = (val) => {
                        const v = String(val || '').trim().toLowerCase();
                        if (!v || v === 'transparent' || v === 'none') return false;
                        if (['#000', '#000000', '#080808', '#0a0a0a', '#0f172a', '#111', '#111111', '#121212', '#171717', '#1e293b', 'black'].includes(v)) return true;
                        const rgb = v.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                        if (rgb && Number(rgb[1]) < 45 && Number(rgb[2]) < 45 && Number(rgb[3]) < 55) return true;
                        return false;
                    };

                    clone.querySelectorAll('*').forEach(el => {
                        if (el.classList?.contains('pm-inline-body-chip') || el.closest?.('.pm-inline-body-chip')) return;
                        // Remove scroll/clipping/filter properties that cause browser PDF engines to rasterize/crack vector glyphs
                        const st = el.style;
                        if (st) {
                            st.overflow = '';
                            st.overflowX = '';
                            st.overflowY = '';
                            st.maxHeight = '';
                            st.contain = '';
                            st.filter = '';
                            st.backdropFilter = '';
                            st.webkitBackdropFilter = '';
                            st.textShadow = 'none';
                            if (el.tagName !== 'IMG') {
                                const wPx = parseFloat(st.width || '0');
                                if (wPx > 620) { st.width = '100%'; st.maxWidth = '100%'; }
                                const minWPx = parseFloat(st.minWidth || '0');
                                if (minWPx > 500) { st.minWidth = '0'; }
                            }
                            if (isVeryDarkBg(st.backgroundColor) || isVeryDarkBg(el.getAttribute('bgcolor'))) {
                                st.backgroundColor = 'transparent';
                                el.removeAttribute('bgcolor');
                            }
                            if (isNearWhiteColor(st.color) && !st.backgroundColor) {
                                st.color = '#0f172a';
                            }
                        }
                        if (el.tagName === 'FONT' && isNearWhiteColor(el.getAttribute('color'))) {
                            el.setAttribute('color', '#0f172a');
                        }
                        if (['TABLE', 'TD', 'TH', 'DIV'].includes(el.tagName)) {
                            const wAttr = parseInt(el.getAttribute('width') || '0', 10);
                            if (wAttr > 620) el.removeAttribute('width');
                        }
                        if (el.tagName === 'IMG') {
                            el.removeAttribute('loading');
                            el.setAttribute('decoding', 'sync');
                        }
                    });

                    return `<div class="pm-export-body">${clone.innerHTML}</div>`;
                } catch (_) {
                    return `<div class="pm-export-body">${rawBodyHtml}</div>`;
                }
            },

            buildTranscriptInnerMarkup(t) {
                const exportedAt = formatInboxDateTime(Date.now());
                const rows = (t.messages || []).map((m, idx) => {
                    const cleanBody = this.prepareBodyHtmlForExport(m.bodyHtml);
                    const realExpAtts = (m.attachments || []).filter(a => a && !a.usedInline && !(/^noname(\..*)?$/i.test(String(a.name || '').trim()) && String(a.mimeType || '').toLowerCase().startsWith('image/')));
                    const attList = realExpAtts.length
                        ? `<div class="pm-exp-atts"><strong>Attachments (${realExpAtts.length}):</strong> ${realExpAtts.map(a => `${esc(a.name)} (${esc(a.size || '')})`).join(' &bull; ')}</div>`
                        : '';
                    return `
                        <section class="pm-exp-msg">
                            <div class="pm-exp-msg-head">
                                <div class="pm-exp-sender-wrap">
                                    <div class="pm-exp-sender"><strong>${esc(m.senderName || m.senderEmail || 'Unknown')}</strong> <span class="pm-exp-email">&lt;${esc(m.senderEmail || '')}&gt;</span></div>
                                    <div class="pm-exp-meta">To: ${esc(m.to || t.accountEmail)}${m.cc ? ` &bull; Cc: ${esc(m.cc)}` : ''}</div>
                                    ${(m.subject && m.subject !== t.subject) ? `<div class="pm-exp-meta">Subject: ${esc(m.subject)}</div>` : ''}
                                </div>
                                <div class="pm-exp-date">#${idx + 1} &bull; ${esc(m.timestamp || '')}</div>
                            </div>
                            <div class="pm-exp-msg-body">${cleanBody}</div>
                            ${attList}
                        </section>
                    `;
                }).join('');

                return `
                    <div class="pm-exp-wrap">
                        <header class="pm-exp-top">
                            <div class="pm-exp-kicker">PureMail Conversation Transcript</div>
                            <h1 class="pm-exp-title">${esc(t.subject || '(No Subject)')}</h1>
                            <div class="pm-exp-sub">Account: <strong>${esc(t.accountEmail)}</strong> &bull; ${(t.messages || []).length} message(s) &bull; Exported ${esc(exportedAt)}</div>
                        </header>
                        ${rows}
                    </div>
                `;
            },

            buildTranscriptHtml(t) {
                const inner = this.buildTranscriptInnerMarkup(t);
                return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(t.subject || 'Conversation Transcript')}</title>
    <style>
        @page { size: A4 portrait; margin: 14mm 12mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        html, body {
            margin: 0;
            padding: 0;
            background: #ffffff;
            color: #0f172a;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Nirmala UI", "Noto Sans Bengali", "Noto Sans", Roboto, "Helvetica Neue", Arial, sans-serif;
            font-size: 13.5px;
            line-height: 1.62;
            -webkit-font-smoothing: antialiased;
            text-rendering: geometricPrecision;
        }
        .pm-exp-wrap { max-width: 780px; margin: 0 auto; padding: 16px; background: #ffffff; }
        .pm-exp-top { border-bottom: 2px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 18px; break-inside: avoid; page-break-inside: avoid; }
        .pm-exp-kicker { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #059669; margin-bottom: 4px; }
        .pm-exp-title { font-size: 20px; font-weight: 700; line-height: 1.35; color: #0f172a; margin: 0 0 6px 0; word-break: break-word; }
        .pm-exp-sub { font-size: 11.5px; color: #475569; }
        .pm-exp-msg { border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; background: #ffffff; }
        .pm-exp-msg-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 12px; break-inside: avoid; page-break-inside: avoid; }
        .pm-exp-sender-wrap { min-width: 0; flex: 1; }
        .pm-exp-sender { font-size: 13px; color: #0f172a; word-break: break-word; }
        .pm-exp-email { color: #475569; font-weight: 400; font-size: 12px; }
        .pm-exp-meta { font-size: 11.5px; color: #475569; margin-top: 2px; word-break: break-word; }
        .pm-exp-date { font-size: 11px; color: #64748b; white-space: nowrap; flex-shrink: 0; }
        .pm-exp-msg-body, .pm-export-body { font-size: 13.5px; line-height: 1.62; color: #0f172a; overflow-wrap: anywhere; word-break: break-word; max-width: 100%; }
        .pm-export-body a { color: #2563eb; text-decoration: underline; word-break: break-all; }
        .pm-export-body img { max-width: 100% !important; height: auto !important; page-break-inside: avoid; break-inside: avoid; }
        .pm-export-body table { max-width: 100% !important; border-collapse: collapse; }
        .pm-export-body th, .pm-export-body td { word-break: break-word; overflow-wrap: anywhere; }
        .pm-export-body pre, .pm-export-body code { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
        .pm-export-body blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #cbd5e1; color: #334155; }
        .pm-exp-atts { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #cbd5e1; font-size: 11.5px; color: #334155; break-inside: avoid; page-break-inside: avoid; }
        ${this.getInlineBodyChipExportCss()}
        @media print {
            .pm-exp-wrap { max-width: 100%; padding: 0; }
        }
    </style>
</head>
<body>${inner}</body>
</html>`;
            },

            async printCleanPdfHtml(htmlDoc, docTitle) {
                let frame = document.getElementById('pmCleanPrintFrame');
                if (frame) frame.remove();
                frame = document.createElement('iframe');
                frame.id = 'pmCleanPrintFrame';
                frame.setAttribute('aria-hidden', 'true');
                // Off-screen A4-width layout viewport so fonts & tables compute crisp vector metrics without bitmap clipping
                frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:820px;height:1120px;border:0;opacity:0;pointer-events:none;background:#ffffff;';
                document.body.appendChild(frame);

                const fDoc = frame.contentDocument || frame.contentWindow?.document;
                if (!fDoc || !frame.contentWindow) {
                    document.getElementById('printContainer').innerHTML = htmlDoc;
                    window.print();
                    return;
                }

                fDoc.open();
                fDoc.write(htmlDoc);
                fDoc.close();

                // Wait for any embedded images & fonts inside the isolated print iframe to finish decoding
                try {
                    const imgs = [...fDoc.querySelectorAll('img')];
                    const imgWait = Promise.all(imgs.map(img =>
                        img.complete ? Promise.resolve() : new Promise(res => { img.onload = res; img.onerror = res; })
                    ));
                    const fontWait = fDoc.fonts?.ready ? fDoc.fonts.ready : Promise.resolve();
                    await Promise.race([Promise.all([imgWait, fontWait]), sleep(1400)]);
                } catch (_) {}

                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

                const prevTitle = document.title;
                document.title = docTitle;
                const restoreAfterPrint = () => {
                    document.title = prevTitle;
                    this.updateDocTitle();
                };

                try {
                    frame.contentWindow.focus();
                    frame.contentWindow.onafterprint = restoreAfterPrint;
                    frame.contentWindow.print();
                    setTimeout(restoreAfterPrint, 1800);
                } catch (_) {
                    restoreAfterPrint();
                    const w = window.open('', '_blank', 'width=900,height=780,menubar=yes,toolbar=yes,scrollbars=yes');
                    if (w) {
                        w.document.open();
                        w.document.write(htmlDoc);
                        w.document.close();
                        setTimeout(() => { w.focus(); w.print(); }, 350);
                    }
                }
            },

            async exportHistory(fmt) {
                this.closeAllPopovers();
                let t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                if (!t.fullLoaded || t.schemaV !== 2 || t._hasDeferredMedia) {
                    this.toast('Preparing full conversation for export…');
                    t = await this.fetchThreadSummary(t.accountEmail, t.id, 'full', Boolean(t._hasDeferredMedia)).catch(() => t);
                }
                const safeSub = (t.subject || 'conversation').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 45) || 'conversation';
                const htmlDoc = this.buildTranscriptHtml(t);

                if (fmt === 'pdf') {
                    const pc = document.getElementById('printContainer');
                    if (pc) pc.innerHTML = this.buildTranscriptInnerMarkup(t);
                    await this.printCleanPdfHtml(htmlDoc, `${safeSub}_History`);
                    return;
                }
                if (fmt === 'attach') {
                    const utf8Bytes = new TextEncoder().encode(htmlDoc);
                    let bin = '';
                    const chunk = 0x8000;
                    for (let i = 0; i < utf8Bytes.length; i += chunk) {
                        bin += String.fromCharCode(...utf8Bytes.subarray(i, i + chunk));
                    }
                    const b64 = btoa(bin);
                    const kb = Math.max(1, Math.round(utf8Bytes.length / 1024));
                    this.openCompose({
                        fromEmail: t.accountEmail,
                        subject: `Transcript: ${t.subject || '(No Subject)'}`,
                        bodyHtml: `<p>Hi,</p><p>Please find attached the conversation transcript for <strong>${esc(t.subject || '(No Subject)')}</strong>.</p>${this.getSignatureBlockHtml(t.accountEmail, 'new')}`,
                        attachments: [{
                            name: `${safeSub}_History.html`,
                            size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`,
                            mimeType: 'text/html',
                            base64Data: b64
                        }]
                    });
                    return;
                }

                let content = htmlDoc, mime = 'text/html;charset=utf-8', ext = 'html';
                if (fmt === 'txt') {
                    ext = 'txt'; mime = 'text/plain;charset=utf-8';
                    content = `Subject: ${t.subject}\nAccount: ${t.accountEmail}\n\n` + t.messages.map(m => {
                        const tmp = document.createElement('div'); tmp.innerHTML = m.bodyHtml;
                        return `--- From: ${m.senderName} <${m.senderEmail}> (${m.timestamp}) ---\nSubject: ${m.subject || t.subject}\nTo: ${m.to}\n\n${tmp.innerText.trim()}\n`;
                    }).join('\n');
                } else if (fmt === 'eml') {
                    ext = 'eml'; mime = 'message/rfc822';
                    const last = t.messages[t.messages.length - 1] || {};
                    const cleanName = (last.senderName || 'Sender').replace(/["\r\n]/g, '').trim();
                    const encodedFrom = /^[ -~]*$/.test(cleanName) ? `"${cleanName}"` : encodeMimeSubject(cleanName);
                    const fromAddr = last.senderEmail || t.accountEmail || 'noreply@puremail.local';
                    const rfcDate = new Date(Number(last.internalDate || Date.now())).toUTCString();
                    const msgDomain = (t.accountEmail || 'gmail.com').split('@')[1] || 'gmail.com';
                    content = [
                        `Date: ${rfcDate}`,
                        `From: ${encodedFrom} <${fromAddr}>`,
                        `To: ${t.accountEmail}`,
                        `Subject: ${encodeMimeSubject(t.subject || '(No Subject)')}`,
                        `Message-ID: <pm_exp_${t.id || Date.now()}@${msgDomain}>`,
                        'MIME-Version: 1.0',
                        'Content-Type: text/html; charset="UTF-8"',
                        'Content-Transfer-Encoding: base64',
                        '',
                        encodeStandardBase64Wrapped(htmlDoc),
                        ''
                    ].join('\r\n');
                }

                const blob = new Blob([content], { type: mime });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = `${safeSub}_History.${ext}`;
                document.body.appendChild(a); a.click(); a.remove();
                URL.revokeObjectURL(url);
                this.toast(`Downloaded ${safeSub}_History.${ext}`);
            },

};
