// PureMail v45 — Day-to-Day Work Tasks, Cloud Firestore Sync, Settings & Shortcuts
import { doc, getDoc, setDoc, DEFAULT_FIREBASE_CONFIG, KEYS, PALETTE, FastDB, esc, MONTHS_SHORT, formatInboxDateTime, playChime, extractPlainVisibleTextFromHtml, safeSetLocalStorage, setCookieBackup, getCookieBackup, sanitizeForFirestore } from './shared.js?v=58';

export const tasksSettingsMethods = {
            // =====================================================================
            // WORK TASKS DRAWER & CLOUD FIRESTORE META SYNC
            // =====================================================================
            getLocalDateStr(d = new Date()) {
                const yr = d.getFullYear();
                const mo = String(d.getMonth() + 1).padStart(2, '0');
                const dy = String(d.getDate()).padStart(2, '0');
                return `${yr}-${mo}-${dy}`;
            },

            getDefaultNextHalfHourTime() {
                const now = new Date();
                now.setMinutes(now.getMinutes() + 30);
                const mins = now.getMinutes() < 30 ? '00' : '30';
                const hrs = String(now.getHours()).padStart(2, '0');
                return { dateStr: this.getLocalDateStr(now), timeStr: `${hrs}:${mins}` };
            },

            computeTaskDueTimestamp(dueStr, timeStr) {
                if (!dueStr) return null;
                const m = String(dueStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
                if (!m) return null;
                const yr = Number(m[1]), mo = Number(m[2]) - 1, dy = Number(m[3]);
                if (timeStr && /^\d{2}:\d{2}/.test(timeStr)) {
                    const [hh, mm] = timeStr.split(':').map(Number);
                    return new Date(yr, mo, dy, hh || 0, mm || 0, 0, 0).getTime();
                }
                return new Date(yr, mo, dy, 23, 59, 59, 999).getTime();
            },

            formatTime12h(timeStr) {
                if (!timeStr || !/^\d{2}:\d{2}/.test(timeStr)) return '';
                const [hhRaw, mmRaw] = timeStr.split(':').map(Number);
                const ampm = hhRaw >= 12 ? 'PM' : 'AM';
                let hh = hhRaw % 12;
                if (hh === 0) hh = 12;
                return `${hh}:${String(mmRaw || 0).padStart(2, '0')} ${ampm}`;
            },

            formatTaskDueLabel(dueStr, timeStr) {
                if (!dueStr && !timeStr) return '';
                let dateLabel = dueStr || '';
                const m = String(dueStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
                if (m) {
                    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
                    const todayStr = this.getLocalDateStr(new Date());
                    const tmrw = new Date();
                    tmrw.setDate(tmrw.getDate() + 1);
                    const tmrwStr = this.getLocalDateStr(tmrw);
                    if (dueStr === todayStr) dateLabel = 'Today';
                    else if (dueStr === tmrwStr) dateLabel = 'Tomorrow';
                    else dateLabel = `${dt.getDate()} ${MONTHS_SHORT[dt.getMonth()]}, ${dt.getFullYear()}`;
                }
                const t12 = this.formatTime12h(timeStr);
                return [dateLabel, t12].filter(Boolean).join(' • ');
            },

            formatTaskDueShort(dueStr, timeStr) {
                if (!dueStr && !timeStr) return 'Task';
                let dateShort = dueStr || '';
                const m = String(dueStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
                if (m) {
                    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
                    const todayStr = this.getLocalDateStr(new Date());
                    dateShort = dueStr === todayStr ? 'Today' : `${dt.getDate()} ${MONTHS_SHORT[dt.getMonth()]}`;
                }
                const t12 = this.formatTime12h(timeStr);
                return [dateShort, t12].filter(Boolean).join(', ');
            },

            computeTaskPresetDateTime(presetKey) {
                const now = new Date();
                if (presetKey === 'in1h') {
                    const d = new Date(now.getTime() + 60 * 60 * 1000);
                    return {
                        dateStr: this.getLocalDateStr(d),
                        timeStr: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
                    };
                }
                if (presetKey === 'today17') {
                    const d = new Date(now);
                    if (d.getHours() >= 17) d.setDate(d.getDate() + 1);
                    return { dateStr: this.getLocalDateStr(d), timeStr: '17:00' };
                }
                if (presetKey === 'tmrw9') {
                    const d = new Date(now);
                    d.setDate(d.getDate() + 1);
                    return { dateStr: this.getLocalDateStr(d), timeStr: '09:00' };
                }
                if (presetKey === 'nextmon9') {
                    const d = new Date(now);
                    const day = d.getDay();
                    const daysUntilMon = ((8 - day) % 7) || 7;
                    d.setDate(d.getDate() + daysUntilMon);
                    return { dateStr: this.getLocalDateStr(d), timeStr: '09:00' };
                }
                return this.getDefaultNextHalfHourTime();
            },

            applyDrawerTaskPreset(presetKey) {
                const { dateStr, timeStr } = this.computeTaskPresetDateTime(presetKey);
                const dIn = document.getElementById('taskDueIn');
                const tIn = document.getElementById('taskTimeIn');
                if (dIn) dIn.value = dateStr;
                if (tIn) tIn.value = timeStr;
            },

            applyPinTaskPreset(presetKey) {
                const { dateStr, timeStr } = this.computeTaskPresetDateTime(presetKey);
                const dIn = document.getElementById('ptModalDateIn');
                const tIn = document.getElementById('ptModalTimeIn');
                if (dIn) dIn.value = dateStr;
                if (tIn) tIn.value = timeStr;
            },

            clearPinTaskTime() {
                const tIn = document.getElementById('ptModalTimeIn');
                if (tIn) tIn.value = '';
            },

            toggleTasksDrawer(force, skipLayout = false) {
                const d = document.getElementById('tasksDrawer');
                const wasHidden = d.classList.contains('hidden');
                const show = typeof force === 'boolean' ? force : wasHidden;
                d.classList.toggle('hidden', !show);
                d.classList.toggle('flex', show);
                if (show) {
                    const dueIn = document.getElementById('taskDueIn');
                    if (dueIn && !dueIn.value) dueIn.value = this.getLocalDateStr();
                    if (wasHidden && !this._suppressDrawerAutoFocus && this.activeKey) {
                        const activeLinked = (this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === this.activeKey);
                        if (activeLinked) {
                            setTimeout(() => this.focusTaskInDrawer(activeLinked.id, this.activeKey, { keepCurrentOpenState: true }), 10);
                        }
                    }
                }
                if (!skipLayout) setTimeout(() => this.updateSplitPaneLayout(), 30);
                this.saveViewState();
            },

            focusTaskInDrawer(taskId = null, threadKey = null, opts = {}) {
                const allScoped = this.getScopedTasks();
                const matchingForThread = threadKey
                    ? allScoped.filter(tk => !tk.done && tk.threadKey === threadKey)
                    : [];
                let target = taskId ? allScoped.find(tk => tk.id === taskId) : null;
                if (!target && matchingForThread.length) {
                    target = matchingForThread[0];
                }
                if (!target && threadKey) {
                    target = allScoped.find(tk => tk.threadKey === threadKey) || null;
                }

                if (!opts.keepCurrentOpenState) {
                    this._suppressDrawerAutoFocus = true;
                    try {
                        this.toggleTasksDrawer(true);
                    } finally {
                        this._suppressDrawerAutoFocus = false;
                    }
                }
                if (!target) return;

                if (this._taskFilterMode === 'starred' && !target.starred) {
                    this._taskFilterMode = 'all';
                }

                const highlightIds = new Set([target.id, ...matchingForThread.map(tk => tk.id)]);
                this._highlightedTaskState = {
                    ids: highlightIds,
                    primaryId: target.id,
                    until: Date.now() + 5000
                };
                this.renderTasks();

                const scrollTaskIntoCenter = () => {
                    const listEl = document.getElementById('tasksListEl');
                    const cardEl = listEl?.querySelector?.(`[data-task-id="${CSS.escape(target.id)}"]`);
                    if (listEl && cardEl) {
                        const listRect = listEl.getBoundingClientRect();
                        const cardRect = cardEl.getBoundingClientRect();
                        const desiredTop = listEl.scrollTop + (cardRect.top - listRect.top) - Math.max(14, (listEl.clientHeight - cardRect.height) / 2);
                        listEl.scrollTo({ top: Math.max(0, desiredTop), behavior: 'smooth' });
                    }
                };
                requestAnimationFrame(() => {
                    scrollTaskIntoCenter();
                    setTimeout(scrollTaskIntoCenter, 130);
                });

                if (this._taskHighlightClearTimer) clearTimeout(this._taskHighlightClearTimer);
                this._taskHighlightClearTimer = setTimeout(() => {
                    if (this._highlightedTaskState?.primaryId === target.id) {
                        document.querySelectorAll('#tasksListEl .pm-task-card-highlight').forEach(el => {
                            el.classList.remove('pm-task-card-highlight');
                        });
                        this._highlightedTaskState = null;
                    }
                }, 5100);
            },

            toggleNewTaskStar() {
                this._newTaskStarred = !this._newTaskStarred;
                const btn = document.getElementById('taskNewStarBtn');
                const icon = document.getElementById('taskNewStarIcon');
                if (icon) {
                    icon.className = this._newTaskStarred ? 'ph-fill ph-star text-amber-400 text-xs' : 'ph ph-star text-xs';
                }
                if (btn) {
                    btn.classList.toggle('border-amber-400', Boolean(this._newTaskStarred));
                    btn.classList.toggle('bg-amber-50', Boolean(this._newTaskStarred));
                }
            },

            setTaskFilterMode(mode) {
                this._taskFilterMode = mode === 'starred' ? 'starred' : 'all';
                this.renderTasks();
            },

            toggleTaskStar(id) {
                const t = (this.meta.tasks || []).find(x => x.id === id);
                if (!t) return;
                t.starred = !t.starred;
                t.updatedAt = Date.now();
                this.saveMeta(true);
                this.renderTasks();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
            },

            moveTask(id, direction) {
                const all = this.meta.tasks || [];
                const scoped = this.getScopedTasks();
                const filterStarred = this._taskFilterMode === 'starred';
                const targetTask = scoped.find(x => x.id === id);
                if (!targetTask) return;

                // Reorder within the currently displayed group (active tasks reorder freely among active tasks; completed among completed)
                const groupList = scoped.filter(x => Boolean(x.done) === Boolean(targetTask.done) && (!filterStarred || x.starred));
                const idxInGroup = groupList.findIndex(x => x.id === id);
                const swapIdxInGroup = idxInGroup + direction;
                if (idxInGroup < 0 || swapIdxInGroup < 0 || swapIdxInGroup >= groupList.length) return;

                const neighbor = groupList[swapIdxInGroup];
                const posA = all.findIndex(x => x.id === targetTask.id);
                const posB = all.findIndex(x => x.id === neighbor.id);
                if (posA < 0 || posB < 0) return;

                [all[posA], all[posB]] = [all[posB], all[posA]];
                this.saveMeta(true);
                this.renderTasks();
            },

            openPinTaskModal(compositeKey = null, msgId = null, editTaskId = null) {
                this.closeAllPopovers();
                const ctxBox = document.getElementById('ptModalContextBox');
                const badgeEl = document.getElementById('ptModalSourceBadge');
                const timeEl = document.getElementById('ptModalSourceTime');
                const senderEl = document.getElementById('ptModalSourceSender');
                const snipEl = document.getElementById('ptModalSourceSnippet');
                const titleIn = document.getElementById('ptModalTitleIn');
                const dateIn = document.getElementById('ptModalDateIn');
                const timeIn = document.getElementById('ptModalTimeIn');
                const starCb = document.getElementById('ptModalStarCb');
                const headingEl = document.getElementById('ptModalHeading');
                const submitBtn = document.getElementById('ptModalSubmitBtn');

                // Editing an existing task
                if (editTaskId) {
                    const existing = (this.meta.tasks || []).find(tk => tk.id === editTaskId);
                    if (!existing) return;
                    this.pinTaskState = {
                        editTaskId: existing.id,
                        threadKey: existing.threadKey || null,
                        msgId: existing.msgId || null,
                        senderLabel: existing.senderLabel || '',
                        snippetPreview: existing.snippetPreview || ''
                    };
                    if (headingEl) {
                        headingEl.innerHTML = `<span class="w-7 h-7 rounded-lg bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 inline-flex items-center justify-center"><i class="ph-bold ph-pencil-simple text-sm"></i></span><span>Edit Task Date &amp; Time</span>`;
                    }
                    if (submitBtn) submitBtn.innerHTML = `<i class="ph-bold ph-check"></i><span>Update Task</span>`;
                    if (ctxBox) {
                        if (existing.threadKey || existing.senderLabel) {
                            ctxBox.classList.remove('hidden');
                            badgeEl.textContent = existing.msgId ? 'Pinned Reply' : 'Pinned Conversation';
                            timeEl.textContent = '';
                            senderEl.textContent = existing.senderLabel || 'Linked Email';
                            snipEl.textContent = existing.snippetPreview || '';
                        } else {
                            ctxBox.classList.add('hidden');
                        }
                    }
                    titleIn.value = existing.title || '';
                    dateIn.value = existing.due || this.getLocalDateStr();
                    timeIn.value = existing.dueTime || '';
                    if (starCb) starCb.checked = Boolean(existing.starred);
                    this.openModal('pinTaskModal');
                    setTimeout(() => titleIn.focus(), 40);
                    return;
                }

                // Pinning a conversation or a specific reply inside a conversation
                const t = this.threads.find(x => x.compositeKey === compositeKey) || this.threadCache.get(compositeKey);
                if (!t) return;
                const cleanMsgId = msgId ? String(msgId).trim() : null;
                const targetMsg = cleanMsgId
                    ? (t.messages || []).find(m => m.id === cleanMsgId)
                    : (t.messages?.[t.messages.length - 1] || null);
                const isSpecificReply = Boolean(cleanMsgId && targetMsg);

                const senderName = targetMsg?.senderName || targetMsg?.senderEmail || t.accountEmail || '';
                const rawSnip = (targetMsg?.snippet || targetMsg?.plainBodyText || extractPlainVisibleTextFromHtml(targetMsg?.bodyHtml || '') || t.snippet || '')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 150);

                this.pinTaskState = {
                    editTaskId: null,
                    threadKey: t.compositeKey,
                    msgId: isSpecificReply ? targetMsg.id : null,
                    senderLabel: senderName,
                    snippetPreview: rawSnip
                };

                if (headingEl) {
                    headingEl.innerHTML = `<span class="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 inline-flex items-center justify-center"><i class="ph-bold ph-push-pin text-sm"></i></span><span>${isSpecificReply ? 'Pin Reply to Work Tasks' : 'Pin Conversation to Tasks'}</span>`;
                }
                if (submitBtn) submitBtn.innerHTML = `<i class="ph-bold ph-push-pin"></i><span>Pin Task</span>`;

                if (ctxBox) {
                    ctxBox.classList.remove('hidden');
                    badgeEl.textContent = isSpecificReply ? 'Specific Reply' : 'Conversation';
                    timeEl.textContent = targetMsg?.timestamp || formatInboxDateTime(t.lastDate);
                    senderEl.textContent = senderName ? `${senderName} — ${t.subject || '(No Subject)'}` : (t.subject || '(No Subject)');
                    snipEl.textContent = rawSnip || '(No text preview)';
                }

                const defaultTitle = isSpecificReply
                    ? `Follow up (${targetMsg.senderName || targetMsg.senderEmail || 'Reply'}): ${t.subject || '(No Subject)'}`
                    : `Follow up: ${t.subject || '(No Subject)'}`;
                titleIn.value = defaultTitle;

                const defDt = this.getDefaultNextHalfHourTime();
                dateIn.value = defDt.dateStr;
                timeIn.value = defDt.timeStr;
                if (starCb) starCb.checked = false;

                this.openModal('pinTaskModal');
                setTimeout(() => {
                    titleIn.focus();
                    titleIn.select();
                }, 40);
            },

            submitPinTaskModal(e) {
                e.preventDefault();
                const title = document.getElementById('ptModalTitleIn')?.value.trim() || '';
                if (!title) return;
                const due = document.getElementById('ptModalDateIn')?.value || this.getLocalDateStr();
                const dueTime = document.getElementById('ptModalTimeIn')?.value || '';
                const dueAt = this.computeTaskDueTimestamp(due, dueTime);
                const starred = Boolean(document.getElementById('ptModalStarCb')?.checked);
                const openDrawerAfter = Boolean(document.getElementById('ptModalOpenDrawerCb')?.checked);

                const { editTaskId, threadKey, msgId, senderLabel, snippetPreview } = this.pinTaskState || {};

                if (editTaskId) {
                    const existing = (this.meta.tasks || []).find(tk => tk.id === editTaskId);
                    if (existing) {
                        existing.title = title;
                        existing.due = due;
                        existing.dueTime = dueTime;
                        existing.dueAt = dueAt;
                        existing.starred = starred;
                        existing.notifiedDue = false;
                        existing.updatedAt = Date.now();
                    }
                    this.closeModal('pinTaskModal');
                    this.saveMeta(true);
                    this.renderTasks();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                    this.toast(`Updated task (${this.formatTaskDueLabel(due, dueTime) || 'Saved'})`);
                    return;
                }

                const taskOwnerEmail = (threadKey && threadKey.includes('::'))
                    ? threadKey.split('::')[0]
                    : ((this.accountScope && this.accountScope !== 'ALL') ? this.accountScope : (this.accounts[0]?.email || ''));
                this.meta.tasks.unshift({
                    id: 'tsk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
                    accountEmail: taskOwnerEmail,
                    title,
                    due,
                    dueTime,
                    dueAt,
                    starred,
                    done: false,
                    notifiedDue: false,
                    threadKey: threadKey || null,
                    msgId: msgId || null,
                    senderLabel: senderLabel || '',
                    snippetPreview: snippetPreview || '',
                    updatedAt: Date.now()
                });

                if (threadKey && threadKey.includes('::')) {
                    this.prefetchThreadOnHover(threadKey, true);
                    this.schedulePersistFastCache();
                }

                this.closeModal('pinTaskModal');
                this.saveMeta(true);
                this.renderTasks();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
                if (openDrawerAfter) this.toggleTasksDrawer(true);
                const scheduleSummary = this.formatTaskDueLabel(due, dueTime);
                this.toast(`Pinned to Tasks${scheduleSummary ? ` • ${scheduleSummary}` : ''}`);
            },

            pinActiveToTasks() {
                if (!this.activeKey) return;
                this.openPinTaskModal(this.activeKey, null);
            },

            addTask(e) {
                e.preventDefault();
                const titleEl = document.getElementById('taskTitleIn');
                const dueEl = document.getElementById('taskDueIn');
                const timeEl = document.getElementById('taskTimeIn');
                const title = titleEl?.value.trim() || '';
                if (!title) return;
                const due = dueEl?.value || this.getLocalDateStr();
                const dueTime = timeEl?.value || '';
                const dueAt = this.computeTaskDueTimestamp(due, dueTime);
                const isStarred = Boolean(this._newTaskStarred);

                const manualOwnerEmail = (this.accountScope && this.accountScope !== 'ALL')
                    ? this.accountScope
                    : (this.accounts[0]?.email || '');
                this.meta.tasks.unshift({
                    id: 'tsk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
                    accountEmail: manualOwnerEmail,
                    title,
                    due,
                    dueTime,
                    dueAt,
                    starred: isStarred,
                    done: false,
                    notifiedDue: false,
                    threadKey: null,
                    msgId: null,
                    senderLabel: '',
                    snippetPreview: '',
                    updatedAt: Date.now()
                });
                if (titleEl) titleEl.value = '';
                if (timeEl) timeEl.value = '';
                if (this._newTaskStarred) this.toggleNewTaskStar();
                this.saveMeta(true);
                this.renderTasks();
                const scheduleSummary = this.formatTaskDueLabel(due, dueTime);
                this.toast(`Added task${scheduleSummary ? ` (${scheduleSummary})` : ''}`);
            },

            toggleTask(id) {
                const t = (this.meta.tasks || []).find(x => x.id === id);
                if (t) {
                    t.done = !t.done;
                    t.updatedAt = Date.now();
                    this.saveMeta(true);
                    this.renderTasks();
                    this.renderThreadList();
                    if (this.activeKey) this.renderReader();
                }
            },

            deleteTask(id) {
                this.meta.tasks = (this.meta.tasks || []).filter(x => x.id !== id);
                const delSet = new Set(this.meta.deletedTaskIds || []);
                delSet.add(id);
                this.meta.deletedTaskIds = [...delSet].slice(-300);
                this.saveMeta(true);
                this.renderTasks();
                this.renderThreadList();
                if (this.activeKey) this.renderReader();
            },

            async openTaskLinkedMail(taskId) {
                const tk = (this.meta.tasks || []).find(x => x.id === taskId);
                if (!tk?.threadKey) return;
                // Close Tasks drawer immediately and hand exact focusMsgId + placeholderMeta directly to openThread!
                this.toggleTasksDrawer(false, true);
                if (tk.msgId) {
                    this.hiddenMsgIds[tk.threadKey]?.delete(tk.msgId);
                    this.collapsedMsgIds[tk.threadKey]?.delete(tk.msgId);
                }
                await this.openThread(tk.threadKey, {
                    readerOnly: true,
                    fromTaskDrawer: true,
                    focusMsgId: tk.msgId || null,
                    highlightOnOpen: true,
                    placeholderMeta: {
                        subject: tk.title || 'Linked Task Conversation',
                        sender: tk.senderLabel || '',
                        snippet: tk.snippetPreview || ''
                    }
                });
            },

            checkDueTaskReminders() {
                const now = Date.now();
                let changed = false;
                (this.meta.tasks || []).forEach(tk => {
                    if (tk.done || !tk.dueTime || tk.notifiedDue) return;
                    const dueMs = tk.dueAt || this.computeTaskDueTimestamp(tk.due, tk.dueTime);
                    if (!dueMs) return;
                    tk.dueAt = dueMs;
                    if (now >= dueMs && (now - dueMs) < 12 * 3600 * 1000) {
                        tk.notifiedDue = true;
                        changed = true;
                        if (this.prefs.notifications !== false && this.prefs.sound !== false) {
                            playChime();
                        }
                        this.toast(`⏰ Task Due: ${tk.title}`);
                    }
                });
                if (changed) {
                    this.saveMeta();
                    this.renderTasks();
                }
            },

            renderTasks() {
                const tasks = this.getScopedTasks();
                const open = tasks.filter(t => !t.done).length;
                const starredCount = tasks.filter(t => !t.done && t.starred).length;
                const badgeEl = document.getElementById('taskCountBadge');
                if (badgeEl) badgeEl.textContent = open;
                const headerBtn = document.getElementById('headerTasksBtn');
                if (headerBtn) {
                    headerBtn.classList.toggle('pm-tasks-has-open', open > 0);
                    headerBtn.classList.toggle('pm-tasks-empty', open === 0);
                    headerBtn.title = this.accountScope === 'ALL'
                        ? `Unified Work Tasks (${open} open across all accounts)`
                        : `Work Tasks for ${this.accountScope} (${open} open)`;
                }
                const el = document.getElementById('tasksListEl');
                if (!el) return;

                const filterStarred = this._taskFilterMode === 'starred';
                const filterPills = `
                    <div class="inline-flex items-center rounded-md bg-white dark:bg-slate-900 p-0.5 border border-slate-200 dark:border-slate-700 shrink-0 text-[10px]">
                        <button type="button" onclick="app.setTaskFilterMode('all')" class="px-1.5 py-0.5 rounded font-semibold transition-colors ${!filterStarred ? 'bg-brand-600 text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'}">All (${open})</button>
                        <button type="button" onclick="app.setTaskFilterMode('starred')" class="px-1.5 py-0.5 rounded font-semibold inline-flex items-center gap-0.5 transition-colors ${filterStarred ? 'bg-amber-500 text-white' : 'text-slate-500 hover:text-amber-500'}"><i class="ph-fill ph-star ${filterStarred ? 'text-white' : 'text-amber-400'} text-[9px]"></i><span>${starredCount}</span></button>
                    </div>
                `;
                const scopeNote = this.accountScope === 'ALL'
                    ? `<div class="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5"><span class="truncate">Unified Tasks</span>${filterPills}</div>`
                    : `<div class="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between gap-1.5"><span class="truncate">${esc(this.accountScope.split('@')[0])}</span>${filterPills}</div>`;

                const filteredTasks = filterStarred ? tasks.filter(t => t.starred) : tasks;
                if (!filteredTasks.length) {
                    el.innerHTML = `${scopeNote}<div class="text-center py-8 text-xs text-slate-400">${filterStarred ? 'No starred tasks yet. Click the ★ icon beside any task to star it.' : `No tasks for ${this.accountScope === 'ALL' ? 'any connected account' : esc(this.accountScope)} yet. Hover any conversation, click Pin on any reply, or add a task above.`}</div>`;
                    return;
                }
                const now = Date.now();
                const showAccPill = this.accountScope === 'ALL' && this.accounts.length > 1;

                // Preserve exact user-chosen manual order within Open tasks and Completed tasks!
                const openGroup = filteredTasks.filter(t => !t.done);
                const doneGroup = filteredTasks.filter(t => t.done);
                const ordered = [...openGroup, ...doneGroup];

                el.innerHTML = scopeNote + ordered.map(t => {
                    const groupArr = t.done ? doneGroup : openGroup;
                    const idxInGroup = groupArr.findIndex(x => x.id === t.id);
                    const isFirstInGroup = idxInGroup <= 0;
                    const isLastInGroup = idxInGroup < 0 || idxInGroup >= groupArr.length - 1;

                    const dueMs = t.dueAt || this.computeTaskDueTimestamp(t.due, t.dueTime);
                    const isOverdue = !t.done && Boolean(dueMs && now > dueMs);
                    const dueLabel = this.formatTaskDueLabel(t.due, t.dueTime);
                    const ownerEm = this.getTaskAccountEmail(t);
                    const accIdx = Math.max(0, this.accounts.findIndex(a => a.email.toLowerCase() === ownerEm.toLowerCase()));
                    const compactDueLabel = dueLabel ? dueLabel.replace(`, ${new Date().getFullYear()}`, '') : '';
                    const dueChipCls = t.done
                        ? 'text-slate-400'
                        : (isOverdue
                            ? 'px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300 font-semibold'
                            : (t.dueTime
                                ? 'px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                                : 'text-slate-400'));
                    const cardBorderCls = t.done
                        ? 'opacity-60 bg-slate-50 dark:bg-slate-800/30 border-slate-100 dark:border-slate-800'
                        : (t.starred
                            ? 'bg-amber-50/35 dark:bg-slate-800 border-amber-300/80 dark:border-amber-500/40 shadow-2xs'
                            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700');
                    const linkedClickAttr = t.threadKey
                        ? `onclick="app.openTaskLinkedMail('${esc(t.id)}')" onmouseenter="app.prefetchThreadOnHover('${esc(t.threadKey)}')"`
                        : '';
                    const isHighlightedTask = Boolean(
                        this._highlightedTaskState &&
                        Date.now() < this._highlightedTaskState.until &&
                        this._highlightedTaskState.ids?.has?.(t.id)
                    );
                    return `
                        <div data-task-id="${esc(t.id)}" class="${isHighlightedTask ? 'pm-task-card-highlight ' : ''}px-2.5 py-2 rounded-xl border text-xs transition-colors ${cardBorderCls} flex items-start gap-2">
                            <div class="flex flex-col items-center gap-1.5 pt-0.5 shrink-0">
                                <input type="checkbox" ${t.done ? 'checked' : ''} onchange="app.toggleTask('${esc(t.id)}')" class="rounded text-brand-600 cursor-pointer" title="Mark complete / incomplete">
                                <button type="button" onclick="event.stopPropagation();app.toggleTaskStar('${esc(t.id)}')" class="p-0.5 rounded transition-colors ${t.starred ? 'text-amber-400 hover:text-amber-500' : 'text-slate-300 dark:text-slate-600 hover:text-amber-400'}" title="${t.starred ? 'Unstar task' : 'Star task'}">
                                    <i class="${t.starred ? 'ph-fill ph-star text-amber-400' : 'ph ph-star'} text-sm leading-none"></i>
                                </button>
                            </div>
                            <div class="flex-1 min-w-0">
                                <div ${linkedClickAttr} class="${t.done ? 'line-through text-slate-400' : 'font-medium text-slate-800 dark:text-slate-100'} leading-snug ${t.threadKey ? 'cursor-pointer hover:text-brand-600 dark:hover:text-brand-400 transition-colors' : ''} break-words" ${t.threadKey ? 'title="Click to open exact linked conversation"' : ''}>${esc(t.title)}</div>
                                ${t.msgId && t.senderLabel ? `<div ${linkedClickAttr} class="text-[10px] text-slate-400 truncate mt-0.5 ${t.threadKey ? 'cursor-pointer hover:underline' : ''}"><i class="ph-bold ph-arrow-bend-up-left"></i> Reply from ${esc(t.senderLabel)}</div>` : ''}
                                <div class="flex flex-wrap items-center gap-1 mt-1.5 text-[10px]">
                                    ${showAccPill && ownerEm ? `<span class="text-[9px] font-semibold px-1.5 py-0.2 rounded text-white ${PALETTE[accIdx % PALETTE.length]}" title="${esc(ownerEm)}">${esc(ownerEm.split('@')[0])}</span>` : ''}
                                    ${compactDueLabel ? `<button type="button" onclick="app.openPinTaskModal(null, null, '${esc(t.id)}')" class="inline-flex items-center gap-1 hover:underline ${dueChipCls}" title="Due: ${esc(dueLabel)} — Click to change date &amp; time"><i class="ph-bold ${t.dueTime ? 'ph-clock' : 'ph-calendar-blank'} text-[10px] shrink-0"></i><span>${esc(compactDueLabel)}${isOverdue ? ' (Overdue)' : ''}</span></button>` : ''}
                                    ${t.threadKey ? `<button type="button" onmouseenter="app.prefetchThreadOnHover('${esc(t.threadKey)}', true)" onclick="app.openTaskLinkedMail('${esc(t.id)}')" class="px-1.5 py-0.5 rounded-md bg-brand-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-brand-500/15 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white font-semibold inline-flex items-center gap-1 ml-auto shrink-0 transition-colors"><i class="ph-bold ph-arrow-square-out text-[10px]"></i><span>${t.msgId ? 'Open Reply' : 'Open Mail'}</span></button>` : ''}
                                </div>
                            </div>
                            <div class="flex flex-col items-center gap-0.5 shrink-0 -my-0.5 -mr-0.5 pl-1 border-l border-slate-100 dark:border-slate-700/60">
                                <button type="button" ${isFirstInGroup ? 'disabled' : ''} onclick="event.stopPropagation();app.moveTask('${esc(t.id)}', -1)" class="w-5 h-4 inline-flex items-center justify-center leading-none rounded text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-700 disabled:opacity-25 disabled:pointer-events-none transition-colors" title="Move task up">
                                    <i class="ph-bold ph-caret-up text-[10px]"></i>
                                </button>
                                <button type="button" ${isLastInGroup ? 'disabled' : ''} onclick="event.stopPropagation();app.moveTask('${esc(t.id)}', 1)" class="w-5 h-4 inline-flex items-center justify-center leading-none rounded text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-700 disabled:opacity-25 disabled:pointer-events-none transition-colors" title="Move task down">
                                    <i class="ph-bold ph-caret-down text-[10px]"></i>
                                </button>
                                <button type="button" onclick="app.openPinTaskModal(null, null, '${esc(t.id)}')" class="w-5 h-4 inline-flex items-center justify-center leading-none rounded text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:text-brand-400 dark:hover:bg-slate-700 transition-colors" title="Edit task">
                                    <i class="ph ph-pencil-simple text-[11px]"></i>
                                </button>
                                <button type="button" onclick="app.deleteTask('${esc(t.id)}')" class="w-5 h-4 inline-flex items-center justify-center leading-none rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors" title="Delete task">
                                    <i class="ph ph-trash text-[11px]"></i>
                                </button>
                            </div>
                        </div>
                    `;
                }).join('');
            },

            async loadCloudMeta(preferredEmail = '') {
                const candidates = preferredEmail
                    ? [this.accounts.find(a => a.email.toLowerCase() === preferredEmail.toLowerCase()), ...this.accounts].filter(Boolean)
                    : [...this.accounts];
                const seenEmails = new Set();
                const orderedAccs = candidates.filter(a => {
                    const k = a.email.toLowerCase();
                    if (seenEmails.has(k)) return false;
                    seenEmails.add(k);
                    return true;
                });
                if (!orderedAccs.length) return;

                let anyLocalPushNeeded = false;
                for (const acc of orderedAccs) {
                    try {
                        const slot = await this.ensureSlotFirebaseAuth(acc);
                        if (!slot?.auth?.currentUser) continue;
                        const docKey = acc.email.toLowerCase();
                        const [coreSnap, sigSnap, ctSnap] = await Promise.all([
                            getDoc(doc(slot.db, 'puremail_workspaces', docKey)).catch(() => null),
                            getDoc(doc(slot.db, 'puremail_workspaces', `${docKey}__signatures`)).catch(() => null),
                            getDoc(doc(slot.db, 'puremail_workspaces', `${docKey}__contacts`)).catch(() => null)
                        ]);
                        // Backward-compatibility check if legacy doc used mixed-case email key
                        const effCoreSnap = (coreSnap && coreSnap.exists())
                            ? coreSnap
                            : (docKey !== acc.email ? await getDoc(doc(slot.db, 'puremail_workspaces', acc.email)).catch(() => null) : null);

                        this._cloudLoadedAccounts.add(docKey);

                        if (!effCoreSnap || !effCoreSnap.exists()) {
                            anyLocalPushNeeded = true;
                            continue;
                        }

                        const data = effCoreSnap.data() || {};
                        const sigData = (sigSnap && sigSnap.exists()) ? (sigSnap.data() || {}) : {};
                        const ctData = (ctSnap && ctSnap.exists()) ? (ctSnap.data() || {}) : {};

                        // 1. Restore Google OAuth Web Client ID & Firebase Config non-destructively
                        if (data.oauthClientId && (!this.oauthClientId || Number(data.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0))) {
                            this.oauthClientId = String(data.oauthClientId).trim();
                            this._configUpdatedAt = Math.max(Number(this._configUpdatedAt || 0), Number(data.configUpdatedAt || 0));
                            safeSetLocalStorage(KEYS.CLIENT_ID, this.oauthClientId);
                            safeSetLocalStorage('pm_cfg_updated_at_v1', String(this._configUpdatedAt));
                            setCookieBackup('pm_cid_bak', this.oauthClientId);
                            setCookieBackup('pm_cfg_ts_bak', String(this._configUpdatedAt));
                        } else if (this.oauthClientId && !data.oauthClientId) {
                            anyLocalPushNeeded = true;
                        }
                        if (data.fbConfig?.apiKey && Number(data.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0)) {
                            this.fbConfig = data.fbConfig;
                            safeSetLocalStorage(KEYS.CFG, JSON.stringify(this.fbConfig));
                        }
                        if (data.workerUrl && (!this.workerUrl || Number(data.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0))) {
                            this.workerUrl = String(data.workerUrl).trim().replace(/\/+$/, '');
                            safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                            setCookieBackup('pm_wurl_bak', this.workerUrl);
                        } else if (this.workerUrl && !data.workerUrl) {
                            anyLocalPushNeeded = true;
                        }
                        if (data.workerSecret && (!this.workerSecret || Number(data.configUpdatedAt || 0) > Number(this._configUpdatedAt || 0))) {
                            this.workerSecret = String(data.workerSecret).trim();
                            safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);
                            setCookieBackup('pm_wsec_bak', this.workerSecret);
                        } else if (this.workerSecret && !data.workerSecret) {
                            anyLocalPushNeeded = true;
                        }

                        // 2. Restore User Settings (prefs & theme) non-destructively
                        if (data.prefs && typeof data.prefs === 'object') {
                            const cloudPrefsTs = Number(data.prefsUpdatedAt || data.prefs._updatedAt || 0);
                            const localPrefsTs = Number(this.prefs._updatedAt || 0);
                            if (cloudPrefsTs > localPrefsTs || (!localPrefsTs && Object.keys(data.prefs).length > 0)) {
                                const prevInterval = this.prefs.intervalSec;
                                this.prefs = { ...this.prefs, ...data.prefs, _updatedAt: Math.max(localPrefsTs, cloudPrefsTs) };
                                safeSetLocalStorage(KEYS.PREFS, JSON.stringify(this.prefs));
                                setCookieBackup('pm_prefs_bak', JSON.stringify(this.prefs));
                                if (this.prefs.intervalSec !== prevInterval) {
                                    this.startSyncLoop();
                                }
                            } else if (localPrefsTs > cloudPrefsTs) {
                                anyLocalPushNeeded = true;
                            }
                        }

                        // 3. Restore Saved Profiles list
                        if (Array.isArray(data.savedProfiles) && data.savedProfiles.length) {
                            const profMap = new Map();
                            [...data.savedProfiles, ...this.savedProfiles].forEach(p => {
                                if (p?.email) profMap.set(p.email.toLowerCase(), p);
                            });
                            this.savedProfiles = [...profMap.values()];
                            safeSetLocalStorage(KEYS.PROFILES, JSON.stringify(this.savedProfiles));
                        }

                        // 4. Smart ID-based Union + Tombstone Merge for Tasks (NEVER wipes saved tasks!)
                        const localMetaTs = Number(this.meta.metaUpdatedAt || 0);
                        const cloudMetaTs = Number(data.metaUpdatedAt || 0);
                        const localNewer = localMetaTs > cloudMetaTs;

                        const mergedDeletedTaskIds = [...new Set([
                            ...(this.meta.deletedTaskIds || []),
                            ...(data.deletedTaskIds || [])
                        ])].slice(-300);

                        const mergedDeletedFolderIds = [...new Set([
                            ...(this.meta.deletedFolderIds || []),
                            ...(data.deletedFolderIds || [])
                        ])].slice(-300);
                        const delFolderSet = new Set(mergedDeletedFolderIds);

                        const mergedDeletedScheduledIds = [...new Set([
                            ...(this.meta.deletedScheduledIds || []),
                            ...(data.deletedScheduledIds || [])
                        ])].slice(-400);
                        const delSchedSet = new Set(mergedDeletedScheduledIds);

                        const prevTaskCount = (this.meta.tasks || []).length;
                        const mergedTasks = localNewer
                            ? this.mergeTaskArraysNonDestructive(this.meta.tasks, data.tasks, mergedDeletedTaskIds)
                            : this.mergeTaskArraysNonDestructive(data.tasks, this.meta.tasks, mergedDeletedTaskIds);
                        if (mergedTasks.length > (data.tasks || []).length || prevTaskCount > (data.tasks || []).length) {
                            anyLocalPushNeeded = true;
                        }

                        // 5. Merge Custom Folders, Filter Rules, Snippets, Signatures, Contacts & Groups non-destructively
                        const mergeById = (primaryArr = [], secondaryArr = []) => {
                            const m = new Map();
                            [...(Array.isArray(secondaryArr) ? secondaryArr : []), ...(Array.isArray(primaryArr) ? primaryArr : [])].forEach(it => {
                                if (it?.id) m.set(it.id, { ...(m.get(it.id) || {}), ...it });
                            });
                            return [...m.values()];
                        };
                        const cloudSigs = sigData.signatures || data.signatures || {};
                        const cloudSigCat = sigData.signatureCatalog || data.signatureCatalog || {};
                        const cloudContacts = ctData.contacts || data.contacts || [];
                        const cloudGroups = ctData.contactGroups || data.contactGroups || [];

                        const contactMap = new Map();
                        [...cloudContacts, ...(this.meta.contacts || [])].forEach(c => {
                            if (c?.email) {
                                const em = c.email.toLowerCase().trim();
                                const prev = contactMap.get(em);
                                contactMap.set(em, prev ? { ...prev, ...c, groups: [...new Set([...(prev.groups || []), ...(c.groups || [])])] } : c);
                            }
                        });

                        this.meta = {
                            ...this.meta,
                            folderOrder: (localNewer ? (this.meta.folderOrder || data.folderOrder) : (data.folderOrder || this.meta.folderOrder)) || this.meta.folderOrder,
                            customFolders: (localNewer
                                ? mergeById(this.meta.customFolders, data.customFolders)
                                : mergeById(data.customFolders, this.meta.customFolders)
                            ).filter(cf => cf && !delFolderSet.has(cf.id)),
                            deletedRuleIds: [...new Set([...(this.meta.deletedRuleIds || []), ...(data.deletedRuleIds || [])])].slice(-300),
                            deletedSnippetIds: [...new Set([...(this.meta.deletedSnippetIds || []), ...(data.deletedSnippetIds || [])])].slice(-300),
                            snippetsSeededV71: Boolean(this.meta.snippetsSeededV71 || data.snippetsSeededV71),
                            filterRules: (localNewer
                                ? mergeById(this.meta.filterRules, data.filterRules)
                                : mergeById(data.filterRules, this.meta.filterRules)
                            ).filter(r => r && ![...(this.meta.deletedRuleIds || []), ...(data.deletedRuleIds || [])].includes(r.id)),
                            snippets: (localNewer
                                ? mergeById(this.meta.snippets, data.snippets)
                                : mergeById(data.snippets, this.meta.snippets)
                            ).filter(s => s && ![...(this.meta.deletedSnippetIds || []), ...(data.deletedSnippetIds || [])].includes(s.id)),
                            contactGroups: localNewer
                                ? mergeById(this.meta.contactGroups, cloudGroups)
                                : mergeById(cloudGroups, this.meta.contactGroups),
                            contacts: [...contactMap.values()],
                            threadFolders: localNewer ? { ...(data.threadFolders || {}), ...(this.meta.threadFolders || {}) } : { ...(this.meta.threadFolders || {}), ...(data.threadFolders || {}) },
                            threadCategories: { ...(data.threadCategories || {}), ...(this.meta.threadCategories || {}) },
                            snoozed: localNewer ? { ...(data.snoozed || {}), ...(this.meta.snoozed || {}) } : { ...(this.meta.snoozed || {}), ...(data.snoozed || {}) },
                            archivedIds: [...new Set([...(this.meta.archivedIds || []), ...(data.archivedIds || [])])].slice(-1000),
                            manualInboxMsgIds: localNewer ? { ...(data.manualInboxMsgIds || {}), ...(this.meta.manualInboxMsgIds || {}) } : { ...(this.meta.manualInboxMsgIds || {}), ...(data.manualInboxMsgIds || {}) },
                            forwardedOrigins: { ...(data.forwardedOrigins || {}), ...(this.meta.forwardedOrigins || {}) },
                            scheduled: (localNewer
                                ? mergeById(this.meta.scheduled, data.scheduled)
                                : mergeById(data.scheduled, this.meta.scheduled)
                            ).filter(s => s && !delSchedSet.has(s.id)),
                            tasks: mergedTasks,
                            deletedTaskIds: mergedDeletedTaskIds,
                            deletedFolderIds: mergedDeletedFolderIds,
                            deletedScheduledIds: mergedDeletedScheduledIds,
                            signatures: localNewer ? { ...cloudSigs, ...(this.meta.signatures || {}) } : { ...(this.meta.signatures || {}), ...cloudSigs },
                            signatureCatalog: localNewer ? { ...cloudSigCat, ...(this.meta.signatureCatalog || {}) } : { ...(this.meta.signatureCatalog || {}), ...cloudSigCat },
                            signatureDefaults: localNewer ? { ...(data.signatureDefaults || {}), ...(this.meta.signatureDefaults || {}) } : { ...(this.meta.signatureDefaults || {}), ...(data.signatureDefaults || {}) },
                            sigPrefs: (localNewer ? (this.meta.sigPrefs || data.sigPrefs) : (data.sigPrefs || this.meta.sigPrefs)) || this.meta.sigPrefs,
                            metaUpdatedAt: Math.max(localMetaTs, cloudMetaTs)
                        };
                    } catch (_) {}
                }

                this._contactsDirty = true;
                safeSetLocalStorage(KEYS.META, JSON.stringify(this.meta), this.meta);
                this.persistVaultToIndexedDB();
                this.syncSettingsInputsUI();
                this.applySidebarState();
                this.renderTasks();
                this.renderSidebar();
                this.renderSnippetBars();
                if (this.activeKey) this.renderReader();

                if (anyLocalPushNeeded) {
                    this.saveCloudMeta().catch(() => {});
                }
            },

            async saveCloudMeta() {
                if (!this.accounts.length) return;
                if (this._savingCloudInFlight) {
                    this._cloudSaveQueued = true;
                    return;
                }
                this._savingCloudInFlight = true;
                try {
                    for (const acc of this.accounts) {
                        const docKey = acc.email.toLowerCase();
                        // Ensure we have merged existing cloud data at least once for this account before writing, so fresh sessions NEVER overwrite cloud tasks/settings!
                        if (!this._cloudLoadedAccounts.has(docKey)) {
                            await this.loadCloudMeta(acc.email);
                        }
                        const slot = await this.ensureSlotFirebaseAuth(acc);
                        if (!slot?.auth?.currentUser) continue;

                        const currentTheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
                        const corePayload = sanitizeForFirestore({
                            folderOrder: this.meta.folderOrder || [],
                            customFolders: this.meta.customFolders || [],
                            threadFolders: this.meta.threadFolders || {},
                            threadCategories: this.meta.threadCategories || {},
                            filterRules: this.meta.filterRules || [],
                            snoozed: this.meta.snoozed || {},
                            archivedIds: (this.meta.archivedIds || []).slice(-1000),
                            manualInboxMsgIds: this.meta.manualInboxMsgIds || {},
                            forwardedOrigins: this.meta.forwardedOrigins || {},
                            scheduled: this.meta.scheduled || [],
                            tasks: this.meta.tasks || [],
                            deletedTaskIds: (this.meta.deletedTaskIds || []).slice(-300),
                            deletedFolderIds: (this.meta.deletedFolderIds || []).slice(-300),
                            deletedScheduledIds: (this.meta.deletedScheduledIds || []).slice(-400),
                            deletedRuleIds: (this.meta.deletedRuleIds || []).slice(-300),
                            deletedSnippetIds: (this.meta.deletedSnippetIds || []).slice(-300),
                            snippetsSeededV71: Boolean(this.meta.snippetsSeededV71),
                            signatureDefaults: this.meta.signatureDefaults || {},
                            sigPrefs: this.meta.sigPrefs || { autoNew: true, autoReply: true },
                            snippets: this.meta.snippets || [],
                            prefs: { ...this.prefs, theme: currentTheme },
                            prefsUpdatedAt: Number(this.prefs._updatedAt || Date.now()),
                            oauthClientId: this.oauthClientId || '',
                            workerUrl: this.workerUrl || '',
                            workerSecret: this.workerSecret || '',
                            fbConfig: this.fbConfig || DEFAULT_FIREBASE_CONFIG,
                            configUpdatedAt: Number(this._configUpdatedAt || Date.now()),
                            savedProfiles: this.savedProfiles || [],
                            metaUpdatedAt: Number(this.meta.metaUpdatedAt || Date.now())
                        });

                        const sigPayload = sanitizeForFirestore({
                            signatures: this.meta.signatures || {},
                            signatureCatalog: this.meta.signatureCatalog || {},
                            metaUpdatedAt: Number(this.meta.metaUpdatedAt || Date.now())
                        });

                        const prioritizedContacts = [
                            ...(this.meta.contacts || []).filter(c => (c?.groups && c.groups.length > 0) || c?.company || c?.phone),
                            ...(this.meta.contacts || []).filter(c => !(c?.groups && c.groups.length > 0) && !c?.company && !c?.phone)
                        ].slice(0, 600);

                        const ctPayload = sanitizeForFirestore({
                            contactGroups: this.meta.contactGroups || [],
                            contacts: prioritizedContacts,
                            metaUpdatedAt: Number(this.meta.metaUpdatedAt || Date.now())
                        });

                        await setDoc(doc(slot.db, 'puremail_workspaces', docKey), corePayload, { merge: true });
                        await Promise.all([
                            setDoc(doc(slot.db, 'puremail_workspaces', `${docKey}__signatures`), sigPayload, { merge: true }).catch(() => {}),
                            setDoc(doc(slot.db, 'puremail_workspaces', `${docKey}__contacts`), ctPayload, { merge: true }).catch(() => {})
                        ]);
                    }
                } catch (_) {} finally {
                    this._savingCloudInFlight = false;
                    if (this._cloudSaveQueued) {
                        this._cloudSaveQueued = false;
                        setTimeout(() => this.saveCloudMeta(), 300);
                    }
                }
            },

            setSyncInterval(val) {
                this.prefs.intervalSec = Number(val);
                this.savePrefs();
                this.startSyncLoop();
                this.toast(this.prefs.intervalSec ? `Auto-sync every ${this.prefs.intervalSec}s` : 'Auto-sync paused');
            },

            syncNotificationButtonsUI() {
                const notifOn = this.prefs.notifications !== false;
                const soundOn = notifOn && this.prefs.sound !== false;
                const hasNotifApi = ('Notification' in window);
                const browserPerm = hasNotifApi ? Notification.permission : 'unsupported';
                const desktopOn = notifOn && this.prefs.desktopAlerts !== false && browserPerm === 'granted';

                const statusBox = document.getElementById('notifPermStatusBox');
                const statusTxt = document.getElementById('notifPermStatusText');
                const grantBtn = document.getElementById('notifGrantNowBtn');
                if (statusBox && statusTxt && grantBtn) {
                    if (!hasNotifApi) {
                        statusTxt.textContent = 'OS banner unsupported here (In-app + Sound active)';
                        grantBtn.classList.add('hidden');
                    } else if (browserPerm === 'granted' && desktopOn) {
                        statusTxt.textContent = '✓ Strong Desktop & Mobile OS Alerts Active';
                        statusTxt.className = 'text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold';
                        grantBtn.classList.add('hidden');
                    } else if (browserPerm === 'denied') {
                        statusTxt.textContent = 'OS Alert blocked in Browser Site Settings';
                        statusTxt.className = 'text-[11px] text-rose-600 dark:text-rose-400 font-semibold';
                        grantBtn.classList.add('hidden');
                    } else {
                        statusTxt.textContent = 'Tap Grant to allow Desktop & Mobile popups';
                        statusTxt.className = 'text-[11px] text-amber-700 dark:text-amber-300 font-semibold';
                        grantBtn.classList.remove('hidden');
                    }
                }

                const onCls = 'px-2 py-0.5 rounded-md font-semibold bg-emerald-600 text-white transition-colors';
                const offActiveCls = 'px-2 py-0.5 rounded-md font-semibold bg-rose-600 text-white transition-colors';
                const idleCls = 'px-2 py-0.5 rounded-md font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors';

                const nEn = document.getElementById('notifEnableBtn');
                const nDis = document.getElementById('notifDisableBtn');
                if (nEn && nDis) {
                    nEn.className = notifOn ? onCls : idleCls;
                    nDis.className = !notifOn ? offActiveCls : idleCls;
                }

                const sEn = document.getElementById('soundEnableBtn');
                const sDis = document.getElementById('soundDisableBtn');
                if (sEn && sDis) {
                    sEn.className = soundOn ? onCls : idleCls;
                    sDis.className = !soundOn ? offActiveCls : idleCls;
                }

                const dEn = document.getElementById('desktopEnableBtn');
                const dDis = document.getElementById('desktopDisableBtn');
                if (dEn && dDis) {
                    dEn.className = desktopOn ? onCls : idleCls;
                    dDis.className = !desktopOn ? offActiveCls : idleCls;
                }
            },

            setNotificationsEnabled(enabled) {
                this.prefs.notifications = Boolean(enabled);
                if (!enabled) {
                    document.getElementById('bellDot')?.classList.add('hidden');
                    document.getElementById('newMailStack').innerHTML = '';
                }
                this.savePrefs();
                this.syncNotificationButtonsUI();
                this.toast(enabled ? 'Notifications enabled' : 'Notifications disabled');
            },

            setSoundEnabled(enabled) {
                this.prefs.sound = Boolean(enabled);
                if (enabled && this.prefs.notifications === false) this.prefs.notifications = true;
                this.savePrefs();
                this.syncNotificationButtonsUI();
                if (enabled) playChime();
                this.toast(enabled ? 'Notification sound enabled' : 'Notification sound disabled');
            },

            async setDesktopAlertsEnabled(enabled) {
                if (!enabled) {
                    this.prefs.desktopAlerts = false;
                    this.savePrefs();
                    this.syncNotificationButtonsUI();
                    this.toast('Desktop alerts disabled');
                    return;
                }
                if (!('Notification' in window)) {
                    this.toast('Browser desktop notifications are unsupported here');
                    return;
                }
                let perm = Notification.permission;
                if (perm !== 'granted') {
                    perm = await Notification.requestPermission();
                }
                if (perm === 'granted') {
                    this.prefs.desktopAlerts = true;
                    if (this.prefs.notifications === false) this.prefs.notifications = true;
                    this.savePrefs();
                    this.syncNotificationButtonsUI();
                    playChime();
                    await this.fireNativeOSNotification('PureMail Strong Alerts Enabled', 'You will now receive instant desktop & mobile notifications for new emails.');
                    this.toast('Desktop & mobile OS alerts enabled');
                } else {
                    this.prefs.desktopAlerts = false;
                    this.savePrefs();
                    this.syncNotificationButtonsUI();
                    this.toast('Permission blocked — allow Notifications in browser Site Settings');
                }
            },

            saveSetupConfig() {
                try {
                    const rawFb = (document.getElementById('firebaseJsonIn')?.value || '').trim();
                    const parsed = rawFb ? JSON.parse(rawFb) : (this.fbConfig || DEFAULT_FIREBASE_CONFIG);
                    if (!parsed?.apiKey) throw new Error('Missing apiKey');
                    this.fbConfig = parsed;
                    this.oauthClientId = (document.getElementById('oauthClientIdIn')?.value || '').trim() || (this.getEffectiveOAuthClientId ? this.getEffectiveOAuthClientId() : '');
                    const rawWUrl = (document.getElementById('workerUrlIn')?.value || '').trim();
                    this.workerUrl = this.normalizeWorkerUrl ? this.normalizeWorkerUrl(rawWUrl) : rawWUrl.replace(/\/+$/, '');
                    this.workerSecret = (document.getElementById('workerSecretIn')?.value || '').trim();
                    this._configUpdatedAt = Date.now();
                    const cfgStr = JSON.stringify(parsed);
                    safeSetLocalStorage(KEYS.CFG, cfgStr);
                    safeSetLocalStorage(KEYS.CLIENT_ID, this.oauthClientId);
                    safeSetLocalStorage('pm_cf_worker_url_v1', this.workerUrl);
                    safeSetLocalStorage('pm_cf_worker_sec_v1', this.workerSecret);
                    safeSetLocalStorage('pm_cfg_updated_at_v1', String(this._configUpdatedAt));
                    setCookieBackup('pm_cid_bak', this.oauthClientId);
                    setCookieBackup('pm_wurl_bak', this.workerUrl);
                    setCookieBackup('pm_wsec_bak', this.workerSecret);
                    setCookieBackup('pm_cfg_ts_bak', String(this._configUpdatedAt));
                    setCookieBackup('pm_cfg_bak', cfgStr);
                    this.persistVaultToIndexedDB();
                    this.saveCloudMeta();
                    if (this.hasCloudWorkerConfigured?.()) {
                        this.syncScheduledWithCloudWorker(true).catch(() => {});
                    }
                    this.closeModal('setupModal');
                    this.toast(this.hasCloudWorkerConfigured?.() ? 'Saved Config & connected 24/7 Cloud Scheduler' : 'Saved Firebase & OAuth Config permanently');
                } catch (_) {
                    this.toast('Invalid JSON in Firebase Config');
                }
            },

            toggleSidebar() {
                if (window.innerWidth < 1024) {
                    const sb = document.getElementById('sidebar');
                    const isHidden = sb.classList.contains('-translate-x-full');
                    this.toggleMobileSidebar(isHidden);
                    return;
                }
                this.prefs.sidebarMinimized = !this.prefs.sidebarMinimized;
                this.savePrefs();
                this.applySidebarState();
                setTimeout(() => this.updateSplitPaneLayout(), 30);
            },

            applySidebarState() {
                const sb = document.getElementById('sidebar');
                const expNav = document.getElementById('sidebarExpandedNav');
                const colNav = document.getElementById('sidebarCollapsedNav');
                const compBtn = document.getElementById('sidebarComposeBtn');
                const compLbl = document.getElementById('sidebarComposeLabel');
                const compKbd = document.getElementById('sidebarComposeKbd');
                const colBtn = document.getElementById('sidebarCollapseBtn');
                const topWrap = document.getElementById('sidebarTopWrap');
                if (!sb || !expNav || !colNav) return;

                const isDesktop = window.innerWidth >= 1024;
                const min = Boolean(this.prefs.sidebarMinimized) && isDesktop;

                if (min) {
                    sb.classList.remove('lg:w-56', 'xl:w-60');
                    sb.classList.add('lg:w-16');
                    expNav.classList.add('hidden');
                    colNav.classList.remove('hidden');
                    colNav.classList.add('flex');
                    topWrap.className = 'p-2.5 flex flex-col items-center gap-1';
                    compBtn.className = 'w-10 h-10 rounded-xl bg-brand-600 hover:bg-brand-700 text-white shadow-md shadow-brand-600/20 flex items-center justify-center';
                    compLbl.classList.add('hidden');
                    compKbd.classList.add('hidden');
                    colBtn.classList.add('hidden');
                    colBtn.classList.remove('lg:inline-flex');
                } else {
                    sb.classList.remove('lg:w-16');
                    sb.classList.add('lg:w-56', 'xl:w-60');
                    expNav.classList.remove('hidden');
                    colNav.classList.add('hidden');
                    colNav.classList.remove('flex');
                    topWrap.className = 'p-3 flex items-center gap-1.5';
                    compBtn.className = 'flex-1 py-2.5 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs shadow-md shadow-brand-600/20 flex items-center justify-center gap-2';
                    compLbl.classList.remove('hidden');
                    compKbd.classList.remove('hidden');
                    colBtn.classList.remove('hidden');
                    colBtn.classList.add('lg:inline-flex');
                }
            },

            toggleMobileSidebar(show) {
                if (show) {
                    this.closeAllPopovers();
                    // Ensure mobile drawer always displays full expanded navigation
                    const expNav = document.getElementById('sidebarExpandedNav');
                    const colNav = document.getElementById('sidebarCollapsedNav');
                    expNav?.classList.remove('hidden');
                    colNav?.classList.add('hidden');
                    colNav?.classList.remove('flex');
                }
                document.getElementById('sidebar').classList.toggle('-translate-x-full', !show);
                document.getElementById('mobileBackdrop').classList.toggle('hidden', !show);
            },

            openModal(id) {
                if (id === 'setupModal') {
                    if (!this.oauthClientId) {
                        this.oauthClientId = this.getEffectiveOAuthClientId
                            ? this.getEffectiveOAuthClientId()
                            : (localStorage.getItem(KEYS.CLIENT_ID) || getCookieBackup('pm_cid_bak') || '').trim();
                    }
                    if (!this.workerUrl) {
                        this.workerUrl = (localStorage.getItem('pm_cf_worker_url_v1') || getCookieBackup('pm_wurl_bak') || '').trim().replace(/\/+$/, '');
                    }
                    if (!this.workerSecret) {
                        this.workerSecret = (localStorage.getItem('pm_cf_worker_sec_v1') || getCookieBackup('pm_wsec_bak') || '').trim();
                    }
                    const cidEl = document.getElementById('oauthClientIdIn');
                    if (cidEl) cidEl.value = this.oauthClientId || '';
                    const fbEl = document.getElementById('firebaseJsonIn');
                    if (fbEl) fbEl.value = JSON.stringify(this.fbConfig || DEFAULT_FIREBASE_CONFIG, null, 2);
                    const wUrlEl = document.getElementById('workerUrlIn');
                    if (wUrlEl) wUrlEl.value = this.workerUrl || '';
                    const wSecEl = document.getElementById('workerSecretIn');
                    if (wSecEl) wSecEl.value = this.workerSecret || '';
                    this.updateWorkerCallbackPreview?.();
                    this.renderWorkerAccountsAuthList?.();
                    if (this.hasCloudWorkerConfigured?.()) {
                        this.testCloudWorkerConnection?.(true);
                    }
                }
                document.getElementById(id)?.classList.remove('hidden');
                if (id === 'filterModal') {
                    const fBody = document.getElementById('filterModalScrollBody');
                    if (fBody) fBody.scrollTop = 0;
                }
            },
            closeModal(id) { document.getElementById(id)?.classList.add('hidden'); },

            togglePopover(id) {
                const el = document.getElementById(id);
                if (!el) return;
                const hidden = el.classList.contains('hidden');
                this.closeAllPopovers();
                if (hidden) {
                    el.classList.remove('hidden');
                    if (id === 'bellPopover') document.getElementById('bellDot')?.classList.add('hidden');
                }
            },

            closeAllPopovers() {
                const advEl = document.getElementById('advSearchPopover');
                const advWasOpen = Boolean(advEl && !advEl.classList.contains('hidden'));
                document.querySelectorAll('.popover-panel').forEach(p => p.classList.add('hidden'));
                if (advWasOpen && !this._reopenAdvSearchAfterContactPick) {
                    this.resetAdvSearch?.();
                }
            },

            confirm(title, desc, onOk) {
                document.getElementById('confirmTitle').textContent = title;
                document.getElementById('confirmDesc').textContent = desc;
                const btn = document.getElementById('confirmOkBtn');
                btn.onclick = () => { this.closeModal('confirmModal'); onOk(); };
                this.openModal('confirmModal');
            },

            toast(msg, undoFn = null) {
                const stack = document.getElementById('toastStack');
                const el = document.createElement('div');
                el.className = 'pointer-events-auto px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium shadow-xl border border-slate-700 flex items-center gap-3 animate-slide-up';
                const sp = document.createElement('span');
                sp.textContent = msg;
                el.appendChild(sp);
                if (undoFn) {
                    const ub = document.createElement('button');
                    ub.className = 'text-brand-400 hover:text-brand-300 font-bold underline';
                    ub.textContent = 'Undo';
                    ub.onclick = () => { undoFn(); el.remove(); };
                    el.appendChild(ub);
                }
                stack.appendChild(el);
                setTimeout(() => el.remove(), 4600);
            },

            bindKeysAndOutsideClicks() {
                this.bindContactHoverAndImageRecovery();

                window.addEventListener('resize', () => {
                    if (this.accounts.length) {
                        this.applySidebarState();
                        this.updateSplitPaneLayout();
                    }
                });

                document.addEventListener('copy', (e) => {
                    if (!document.documentElement.classList.contains('dark')) return;
                    const sel = window.getSelection();
                    if (!sel || sel.isCollapsed || !sel.rangeCount || !e.clipboardData) return;
                    const range = sel.getRangeAt(0);
                    const anc = range.commonAncestorContainer.nodeType === 1
                        ? range.commonAncestorContainer
                        : range.commonAncestorContainer.parentElement;
                    const bodyRoot = anc?.closest?.('.gmail-html-body');
                    if (!bodyRoot) return;

                    // Serialize the clean original DOM markup (without html.dark CSS #ededed / #34d399 / transparent overrides)
                    const holder = document.createElement('div');
                    holder.appendChild(range.cloneContents());
                    holder.querySelectorAll('[data-pm-divider]').forEach(d => d.removeAttribute('data-pm-divider'));

                    let cur = anc;
                    while (cur && cur !== bodyRoot) {
                        if (['TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'TD', 'TH', 'DIV', 'P', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'A'].includes(cur.tagName)) {
                            const shell = cur.cloneNode(false);
                            shell.removeAttribute('data-pm-divider');
                            while (holder.firstChild) shell.appendChild(holder.firstChild);
                            holder.appendChild(shell);
                        }
                        cur = cur.parentElement;
                    }

                    e.clipboardData.setData('text/html', holder.innerHTML);
                    e.clipboardData.setData('text/plain', sel.toString());
                    e.preventDefault();
                });

                document.addEventListener('click', (e) => {
                    const path = e.composedPath ? e.composedPath() : [];
                    const inDropdownRoot = e.target.closest('.dropdown-root') || path.some(n => n?.classList?.contains?.('dropdown-root') || n?.id === 'advSearchPopover');
                    const inAcDropdown = e.target.closest('#acDropdown') || path.some(n => n?.id === 'acDropdown');
                    const inContactCard = e.target.closest('#contactHoverCard') || path.some(n => n?.id === 'contactHoverCard');
                    const suppressed = Date.now() < (this._suppressOutsideCloseUntil || 0);
                    if (!suppressed && !inDropdownRoot && !inAcDropdown && !inContactCard) {
                        this.closeAllPopovers();
                    }
                    if (!inAcDropdown && !e.target.closest('[data-ac]')) {
                        document.getElementById('acDropdown')?.classList.add('hidden');
                    }
                    if (!inContactCard && !e.target.closest('[data-contact-email]')) {
                        this.hideContactHoverCardNow();
                    }
                    if (!e.target.closest('.rich-editor') && !e.target.closest('#editorMediaBubble') && !e.target.closest('#editorImgResizeOverlay') && !e.target.closest('#editorTablePopover') && !e.target.closest('#linkModal') && !e.target.closest('#imgUrlModal') && !e.target.closest('#pasteModePill') && !e.target.closest('[onclick*="openLinkModal"]')) {
                        this.clearSelectedImage();
                        this.hideMediaBubble();
                        this.hidePasteModePill();
                    }
                });

                document.addEventListener('keydown', (e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                        const activeEd = document.activeElement?.closest?.('.rich-editor');
                        if (activeEd || this.selectedImg) {
                            e.preventDefault();
                            this.openLinkModal(activeEd?.id || this.activeEditorId);
                            return;
                        }
                    }

                    const tag = document.activeElement?.tagName;
                    const editing = document.activeElement?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
                    if (e.key === 'Escape') {
                        this.closeAllPopovers();
                        this.hideMediaBubble();
                        this.hidePasteModePill();
                        this.hideContactHoverCardNow();
                        document.getElementById('acDropdown')?.classList.add('hidden');
                        for (const topModalId of ['confirmModal', 'linkModal', 'imgUrlModal']) {
                            const mEl = document.getElementById(topModalId);
                            if (mEl && !mEl.classList.contains('hidden')) {
                                this.closeModal(topModalId);
                                return;
                            }
                        }
                        this.clearSelectedImage();
                        let closedAnyModal = false;
                        ['contactsModal', 'snippetModal', 'filterModal', 'newFolderModal', 'folderAccountsModal', 'sigModal', 'setupModal', 'scheduleModal', 'pinTaskModal'].forEach(id => {
                            const mEl = document.getElementById(id);
                            if (mEl && !mEl.classList.contains('hidden')) {
                                this.closeModal(id);
                                closedAnyModal = true;
                            }
                        });
                        if (!closedAnyModal && this.selectedKeys.size > 0) {
                            this.clearSelection();
                        }
                        return;
                    }
                    if (editing || !this.accounts.length) return;
                    const k = e.key.toLowerCase();
                    if (k === 'c' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); this.openCompose(); }
                    else if (e.key === '/') { e.preventDefault(); document.getElementById('searchInput').focus(); }
                    else if (k === 'e' && this.activeKey) { e.preventDefault(); this.archiveActiveThread(); }
                    else if (k === 'r' && this.activeKey) { e.preventDefault(); this.startThreadReply('reply', null); }
                    else if (k === 'u') { e.preventDefault(); this.syncNow(true); }
                });
            }
};
