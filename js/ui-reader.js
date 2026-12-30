// PureMail v45 — Workspace UI Rendering, Smooth/Instant Scroll Helpers & Conversation Reader
import { SYSTEM_FOLDERS, CATEGORIES, FOLDER_COLORS, PALETTE, FastDB, esc, formatInboxDateTime, extractEmailsFromHeader, renderAvatar, extractPlainVisibleTextFromHtml, parseSearchQueryAST, highlightTextWithTerms, normalizeInlineBodyAttachmentChips } from './shared.js?v=58';

export const uiReaderMethods = {
            // =====================================================================
            // UI RENDERING (CLEAR PROMINENT SUBJECT LINE + SPLIT VIEW + DOCK)
            // =====================================================================
            renderAll() {
                this.updateSplitPaneLayout();
                this.renderAccountControls();
                this.renderSidebar();
                this.renderCategoryTabs();
                this.renderScopeDropdownInSearch();
                this.renderThreadList();
                this.renderReader();
                this.renderMinimizedDock();
                this.renderTasks();
                this.renderSnippetBars();
            },

            setHtmlIfChanged(el, nextHtml) {
                if (!el) return;
                if (el._pmLastHtml !== nextHtml) {
                    el._pmLastHtml = nextHtml;
                    el.innerHTML = nextHtml;
                }
            },

            renderAccountControls() {
                const chip = document.getElementById('activeScopeChip');
                if (chip) chip.textContent = this.accountScope === 'ALL' ? `All Accounts (${this.accounts.length})` : this.accountScope;
                const sInp = document.getElementById('searchInput');
                if (sInp) {
                    sInp.placeholder = 'search in PureMail';
                }

                const headerStackHtml = this.accounts.slice(0, 4).map((a, i) =>
                    renderAvatar(a.photoURL, a.displayName, a.email, PALETTE[i % PALETTE.length], 'w-5 h-5 text-[10px]', 'rounded-full ring-1 ring-white dark:ring-slate-900')
                ).join('');
                this.setHtmlIfChanged(document.getElementById('headerAvatarStack'), headerStackHtml);

                const railUni = document.getElementById('railUnifiedBtn');
                if (railUni) {
                    const uniActive = this.accountScope === 'ALL';
                    railUni.setAttribute('aria-current', uniActive ? 'true' : 'false');
                    railUni.setAttribute('aria-pressed', uniActive ? 'true' : 'false');
                    railUni.className = uniActive
                        ? 'pm-rail-acc-btn pm-acc-active relative w-8 h-8 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0 focus:outline-none'
                        : 'pm-rail-acc-btn pm-acc-idle relative w-8 h-8 rounded-xl bg-white dark:bg-slate-900 text-slate-500 hover:text-brand-600 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 focus:outline-none';
                }

                const railHtml = this.accounts.map((a, i) => {
                    const isActive = this.accountScope === a.email;
                    return `
                    <button type="button" tabindex="0" data-acc-email="${esc(a.email)}" aria-current="${isActive ? 'true' : 'false'}" aria-pressed="${isActive ? 'true' : 'false'}" onclick="app.selectAccountScope('${esc(a.email)}')" class="pm-rail-acc-btn ${isActive ? 'pm-acc-active' : 'pm-acc-idle'} relative rounded-xl shrink-0 focus:outline-none" title="${esc(a.email)}${isActive ? ' (Open & Active)' : ''} — ${a.unread || 0} unread">
                        ${renderAvatar(a.photoURL, a.displayName, a.email, PALETTE[i % PALETTE.length], 'w-7 h-7 text-[11px]', 'rounded-xl')}
                        ${a.unread > 0 ? `<span class="absolute -top-1.5 -right-1.5 px-1 min-w-[14px] h-3.5 rounded-full bg-rose-600 text-white text-[8px] font-bold flex items-center justify-center shadow-xs pointer-events-none">${a.unread > 99 ? '99+' : a.unread}</span>` : ''}
                    </button>
                `;
                }).join('');
                this.setHtmlIfChanged(document.getElementById('accountRailAvatars'), railHtml);

                const mobUniBtn = document.getElementById('mobileUnifiedBtn');
                if (mobUniBtn) {
                    const uniActive = this.accountScope === 'ALL';
                    mobUniBtn.setAttribute('aria-current', uniActive ? 'true' : 'false');
                    mobUniBtn.className = uniActive
                        ? 'pm-mob-acc-btn pm-acc-active px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 bg-brand-600 text-white focus:outline-none'
                        : 'pm-mob-acc-btn pm-acc-idle px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 focus:outline-none';
                }
                const mobChips = document.getElementById('mobileAccountChips');
                if (mobChips) {
                    const mobHtml = this.accounts.map((a, i) => {
                        const active = this.accountScope === a.email;
                        return `
                            <button type="button" tabindex="0" data-mob-acc-email="${esc(a.email)}" aria-current="${active ? 'true' : 'false'}" onclick="app.selectAccountScope('${esc(a.email)}')" class="pm-mob-acc-btn ${active ? 'pm-acc-active bg-brand-50 dark:bg-brand-500/20 border-brand-500 font-semibold text-brand-700 dark:text-white' : 'pm-acc-idle bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'} px-2 py-1 rounded-lg text-[11px] flex items-center gap-1.5 shrink-0 border focus:outline-none">
                                ${renderAvatar(a.photoURL, a.displayName, a.email, PALETTE[i % PALETTE.length], 'w-4 h-4 text-[9px]', 'rounded-full')}
                                <span class="max-w-[105px] truncate">${esc(a.email.split('@')[0])}</span>
                                ${a.unread > 0 ? `<span class="px-1 rounded-full bg-rose-600 text-white text-[8.5px] font-bold">${a.unread}</span>` : ''}
                            </button>
                        `;
                    }).join('');
                    this.setHtmlIfChanged(mobChips, mobHtml);
                }

                const popHtml = this.accounts.map((a, i) => `
                    <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border ${this.accountScope === a.email ? 'border-brand-500' : 'border-slate-200 dark:border-slate-700'} flex items-center justify-between gap-2">
                        <button onclick="app.selectAccountScope('${esc(a.email)}')" class="flex items-center gap-2 min-w-0 flex-1 text-left">
                            ${renderAvatar(a.photoURL, a.displayName, a.email, PALETTE[i % PALETTE.length], 'w-6 h-6 text-[10px]', 'rounded-lg')}
                            <div class="min-w-0">
                                <div class="font-semibold truncate">${esc(a.displayName)}</div>
                                <div class="text-[10px] text-slate-400 truncate">${esc(a.email)}</div>
                            </div>
                        </button>
                        <div class="flex items-center gap-1">
                            <button onclick="app.signInAccount('${esc(a.email)}')" class="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500" title="Refresh OAuth Token"><i class="ph-bold ph-arrows-clockwise"></i></button>
                            <button onclick="app.removeAccount('${esc(a.email)}')" class="p-1 rounded hover:bg-rose-100 text-rose-500" title="Sign out account"><i class="ph-bold ph-sign-out"></i></button>
                        </div>
                    </div>
                `).join('');
                this.setHtmlIfChanged(document.getElementById('accountPopoverList'), popHtml);
            },

            renderSidebar() {
                const totalUnread = this.getTargetAccounts().reduce((s, a) => s + (Number(a.unread) || 0), 0);
                const activeScheduledCount = this.getActiveScheduledItems ? this.getActiveScheduledItems(this.accountScope).length : 0;
                const orderedFolders = this.getOrderedSystemFolders();
                const sysFoldersHtml = orderedFolders.map((f, idx) => {
                    const active = this.currentFolder === f.id;
                    const isFirst = idx === 0;
                    const isLast = idx === orderedFolders.length - 1;
                    const snoozedCount = f.id === 'snoozed'
                        ? Object.values(this.meta.snoozed || {}).filter(t => this.accountScope === 'ALL' || t.accountEmail === this.accountScope).length
                        : 0;
                    const scheduledCount = f.id === 'scheduled' ? activeScheduledCount : 0;
                    const badge = f.id === 'inbox' && totalUnread > 0
                        ? `<span class="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full bg-brand-600 text-white">${totalUnread}</span>`
                        : (snoozedCount > 0
                            ? `<span class="ml-auto text-[10px] font-semibold px-1.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">${snoozedCount}</span>`
                            : (scheduledCount > 0
                                ? `<span class="ml-auto text-[10px] font-semibold px-1.5 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">${scheduledCount}</span>`
                                : ''));
                    return `
                        <li class="group flex items-center gap-0.5 rounded-xl transition-colors ${active ? 'bg-brand-50 dark:bg-brand-500/15' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}">
                            <button onclick="app.selectFolder('${f.id}')" class="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium ${active ? 'text-brand-700 dark:text-brand-300 font-semibold' : 'text-slate-600 dark:text-slate-400'}">
                                <i class="ph ${active ? 'ph-fill' : ''} ${f.icon} text-base shrink-0"></i>
                                <span class="truncate">${f.name}</span>
                                ${badge}
                            </button>
                            <div class="flex flex-col pr-1 shrink-0 ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity">
                                <button type="button" ${isFirst ? 'disabled' : ''} onclick="event.stopPropagation();app.moveSystemFolder('${f.id}', -1)" class="p-0.5 leading-none rounded text-slate-400 hover:text-brand-600 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none" title="Move Up">
                                    <i class="ph-bold ph-caret-up text-[10px]"></i>
                                </button>
                                <button type="button" ${isLast ? 'disabled' : ''} onclick="event.stopPropagation();app.moveSystemFolder('${f.id}', 1)" class="p-0.5 leading-none rounded text-slate-400 hover:text-brand-600 dark:hover:text-white disabled:opacity-25 disabled:pointer-events-none" title="Move Down">
                                    <i class="ph-bold ph-caret-down text-[10px]"></i>
                                </button>
                            </div>
                        </li>
                    `;
                }).join('');
                const sysListEl = document.getElementById('systemFolderList');
                this.setHtmlIfChanged(sysListEl, sysFoldersHtml);
                const sysCollapsed = Boolean(this.prefs.sysFoldersCollapsed);
                sysListEl?.classList.toggle('hidden', sysCollapsed);
                const sysIcon = document.getElementById('sysFoldersCollapseIcon');
                if (sysIcon) {
                    sysIcon.classList.toggle('ph-caret-right', sysCollapsed);
                    sysIcon.classList.toggle('ph-caret-down', !sysCollapsed);
                }
                document.getElementById('sysFoldersCollapsedHint')?.classList.toggle('hidden', !sysCollapsed);

                const folderCountMap = {};
                const folderMemUnreadByAcc = {};
                const countedPairs = new Set();
                this.threadCache.forEach(th => {
                    if (this.accountScope !== 'ALL' && th.accountEmail !== this.accountScope) return;
                    const inTrashOrSpam = Boolean(th.inTrash || th.inSpam || (th.labelIds || []).includes('TRASH') || (th.labelIds || []).includes('SPAM'));
                    if (inTrashOrSpam) return;
                    this.getThreadCustomFolderIds(th).forEach(fid => {
                        const pair = `${th.compositeKey}::${fid}`;
                        if (!countedPairs.has(pair)) {
                            countedPairs.add(pair);
                            folderCountMap[fid] = (folderCountMap[fid] || 0) + 1;
                            if (th.unread) {
                                if (!folderMemUnreadByAcc[fid]) folderMemUnreadByAcc[fid] = {};
                                folderMemUnreadByAcc[fid][th.accountEmail] = (folderMemUnreadByAcc[fid][th.accountEmail] || 0) + 1;
                            }
                        }
                    });
                });
                Object.entries(this.meta.threadFolders || {}).forEach(([ck, arr]) => {
                    if (this.accountScope !== 'ALL' && !ck.startsWith(`${this.accountScope}::`)) return;
                    if (Array.isArray(arr)) {
                        arr.forEach(fid => {
                            const pair = `${ck}::${fid}`;
                            if (!countedPairs.has(pair) && !this.isFolderLabelSuppressed(ck, fid)) {
                                countedPairs.add(pair);
                                folderCountMap[fid] = (folderCountMap[fid] || 0) + 1;
                            }
                        });
                    }
                });
                const targetSidebarAccs = this.getTargetAccounts();
                const folderUnreadMap = {};
                const scopedFolders = this.getScopedCustomFolders();
                scopedFolders.forEach(cf => {
                    let unreadTotal = 0;
                    targetSidebarAccs.forEach(acc => {
                        const memU = Number(folderMemUnreadByAcc[cf.id]?.[acc.email] || 0);
                        const srvU = Number(cf.serverUnreadByAcc?.[acc.email] || 0);
                        const folderVk = this.getViewCacheKey(acc.email, cf.id, 'ALL', '');
                        unreadTotal += this.completedViews.has(folderVk) ? memU : Math.max(memU, srvU);
                    });
                    folderUnreadMap[cf.id] = unreadTotal;
                });
                const openMenuFid = (!document.getElementById('customFolderOptionsMenu')?.classList.contains('hidden'))
                    ? this._activeCustomFolderMenuId
                    : null;
                const customFoldersHtml = scopedFolders.map(cf => {
                    const active = this.currentFolder === cf.id;
                    const menuOpen = openMenuFid === cf.id;
                    const col = FOLDER_COLORS.find(c => c.id === cf.color) || FOLDER_COLORS[0];
                    const unreadCnt = folderUnreadMap[cf.id] || 0;
                    const count = Math.max(folderCountMap[cf.id] || 0, unreadCnt);
                    const linkedAccs = Object.keys(cf.gmailLabelIds || {}).filter(k => cf.gmailLabelIds[k] && cf.gmailLabelIds[k] !== '__pending__');
                    const accTag = (this.accountScope === 'ALL' && this.accounts.length > 1 && linkedAccs.length > 0)
                        ? `<span class="text-[9px] px-1 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[62px]" title="${esc(linkedAccs.join(', '))}">${esc(linkedAccs[0].split('@')[0])}${linkedAccs.length > 1 ? `+${linkedAccs.length - 1}` : ''}</span>`
                        : '';
                    const rightBadgeHtml = unreadCnt > 0
                        ? `<span class="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shadow-2xs shrink-0" title="${unreadCnt} new unread message(s) in ${esc(cf.name)}"><i class="ph-fill ph-envelope-simple text-[10px]"></i><span>${unreadCnt}</span></span>`
                        : (count > 0 ? `<span class="ml-auto text-[10px] text-slate-400 pl-1">${count}</span>` : '');
                    return `
                        <li class="pm-sidebar-row group relative flex items-center rounded-xl transition-colors ${active ? 'bg-slate-200/80 dark:bg-slate-800' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}">
                            <button type="button" onclick="app.selectFolder('${esc(cf.id)}')" class="pm-row-main-btn flex-1 min-w-0 flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl text-xs ${active || unreadCnt > 0 ? 'text-slate-900 dark:text-white font-bold' : 'text-slate-600 dark:text-slate-300 font-medium'}">
                                <span class="w-2.5 h-2.5 rounded-full ${col.dot} shrink-0 ${unreadCnt > 0 ? 'ring-2 ring-emerald-400/60' : ''}"></span>
                                <span class="truncate">${esc(cf.name)}</span>
                                ${accTag}
                                ${rightBadgeHtml}
                            </button>
                            <button type="button" onmousedown="event.stopPropagation()" onclick="event.stopPropagation();app.toggleCustomFolderMenu('${esc(cf.id)}', this)" class="pm-row-act-btn dropdown-root ${menuOpen ? 'opacity-100 text-brand-600 dark:text-white bg-slate-200/80 dark:bg-slate-700' : 'opacity-75 group-hover:opacity-100 focus:opacity-100 text-slate-400'} p-1.5 mr-1 rounded-lg hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 shrink-0 transition-colors" title="Folder options">
                                <i class="ph-bold ph-dots-three-vertical text-xs pointer-events-none"></i>
                            </button>
                        </li>
                    `;
                }).join('');
                const cfListEl = document.getElementById('customFolderList');
                this.setHtmlIfChanged(cfListEl, customFoldersHtml);
                const cfCollapsed = Boolean(this.prefs.customFoldersCollapsed);
                cfListEl?.classList.toggle('hidden', cfCollapsed);
                const cfIcon = document.getElementById('customFoldersCollapseIcon');
                if (cfIcon) {
                    cfIcon.classList.toggle('ph-caret-right', cfCollapsed);
                    cfIcon.classList.toggle('ph-caret-down', !cfCollapsed);
                }
                const cfColBadge = document.getElementById('customFoldersCollapsedCount');
                if (cfColBadge) {
                    const totalFolderUnread = Object.values(folderUnreadMap).reduce((s, n) => s + (Number(n) || 0), 0);
                    cfColBadge.textContent = totalFolderUnread > 0 ? `${totalFolderUnread} new` : `${scopedFolders.length}`;
                    cfColBadge.classList.toggle('hidden', !cfCollapsed);
                }

                // Contacts & Mail Groups in Sidebar (O(1) fast count — no 5,000-contact sort on click!)
                const allContactsCount = this.getUnifiedContactsCount();
                const scBadge = document.getElementById('sidebarContactsCount');
                if (scBadge) scBadge.textContent = allContactsCount;

                const sgList = document.getElementById('sidebarGroupsList');
                if (sgList) {
                    const groupCountMap = {};
                    this.getUnifiedContacts().forEach(c => {
                        (c.groups || []).forEach(gid => { groupCountMap[gid] = (groupCountMap[gid] || 0) + 1; });
                    });
                    const sgHtml = this.getScopedContactGroups().map(g => {
                        const cnt = groupCountMap[g.id] || 0;
                        return `
                            <li class="pm-sidebar-row group relative flex items-center justify-between rounded-xl transition-colors text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                                <button type="button" onclick="app.openContactsModal(null, null, '${esc(g.id)}')" class="pm-row-main-btn flex items-center gap-2 flex-1 min-w-0 pl-2.5 pr-1.5 py-1.5 text-left truncate">
                                    <i class="ph-bold ph-users-three text-emerald-500 text-xs shrink-0"></i>
                                    <span class="truncate">${esc(g.name)}</span>
                                    <span class="text-[10px] text-slate-400 shrink-0">(${cnt})</span>
                                </button>
                                <button type="button" onclick="event.stopPropagation();app.emailEntireGroup('${esc(g.id)}')" class="opacity-0 group-hover:opacity-100 mr-1.5 px-1.5 py-0.5 rounded-md bg-brand-600 hover:bg-brand-700 text-white text-[10px] font-semibold shrink-0 transition-opacity" title="Compose to group">Mail</button>
                            </li>
                        `;
                    }).join('');
                    this.setHtmlIfChanged(sgList, sgHtml);
                }

                const rulesCntEl = document.getElementById('activeRulesCount');
                if (rulesCntEl) rulesCntEl.textContent = this.getScopedFilterRules().length;

                // Populate Minimized Compact Icon Rail (#sidebarCollapsedNav)
                const colNav = document.getElementById('sidebarCollapsedNav');
                if (colNav) {
                    const sysIcons = orderedFolders.map(f => {
                        const active = this.currentFolder === f.id;
                        const badge = f.id === 'inbox' && totalUnread > 0
                            ? `<span class="absolute -top-1 -right-1 px-1 min-w-[15px] h-3.5 rounded-full bg-brand-600 text-white text-[9px] font-bold flex items-center justify-center">${totalUnread > 99 ? '99+' : totalUnread}</span>`
                            : (f.id === 'scheduled' && activeScheduledCount > 0
                                ? `<span class="absolute -top-1 -right-1 px-1 min-w-[15px] h-3.5 rounded-full bg-emerald-600 text-white text-[9px] font-bold flex items-center justify-center">${activeScheduledCount > 99 ? '99+' : activeScheduledCount}</span>`
                                : '');
                        const cntHint = f.id === 'inbox' && totalUnread ? ` (${totalUnread})` : (f.id === 'scheduled' && activeScheduledCount ? ` (${activeScheduledCount})` : '');
                        return `
                            <button onclick="app.selectFolder('${f.id}')" title="${esc(f.name)}${cntHint}" class="relative w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${active ? 'bg-brand-50 dark:bg-brand-500/20 text-brand-600 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'}">
                                <i class="ph ${active ? 'ph-fill' : ''} ${f.icon} text-lg"></i>
                                ${badge}
                            </button>
                        `;
                    }).join('');

                    const cfIcons = scopedFolders.map(cf => {
                        const active = this.currentFolder === cf.id;
                        const col = FOLDER_COLORS.find(c => c.id === cf.color) || FOLDER_COLORS[0];
                        const unreadCnt = folderUnreadMap[cf.id] || 0;
                        const unreadBadge = unreadCnt > 0
                            ? `<span class="absolute -top-1 -right-1 px-1 min-w-[15px] h-3.5 rounded-full bg-emerald-600 text-white text-[9px] font-bold flex items-center justify-center shadow-2xs">${unreadCnt > 99 ? '99+' : unreadCnt}</span>`
                            : '';
                        return `
                            <button onclick="app.selectFolder('${esc(cf.id)}')" title="Folder: ${esc(cf.name)}${unreadCnt > 0 ? ` (${unreadCnt} new)` : ''}" class="relative w-10 h-9 rounded-xl flex items-center justify-center transition-colors ${active ? 'bg-slate-200 dark:bg-slate-800 ring-1 ring-brand-500' : 'hover:bg-slate-200/70 dark:hover:bg-slate-800'}">
                                <span class="w-3 h-3 rounded-full ${col.dot}"></span>
                                ${unreadBadge}
                            </button>
                        `;
                    }).join('');

                    this.setHtmlIfChanged(colNav, `
                        ${sysIcons}
                        <div class="w-6 h-px bg-slate-200 dark:bg-slate-800 my-1"></div>
                        <button onclick="app.toggleFolderSectionCollapse('custom')" title="${cfCollapsed ? 'Expand Custom Folders' : 'Minimize Custom Folders'}" class="w-9 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-brand-600 hover:bg-slate-200/70 dark:hover:bg-slate-800">
                            <i class="ph-bold ${cfCollapsed ? 'ph-caret-right' : 'ph-caret-down'} text-xs"></i>
                        </button>
                        ${cfCollapsed ? '' : cfIcons}
                        <button onclick="app.openNewFolderModal()" title="New Custom Folder" class="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-brand-600 hover:bg-slate-200/70 dark:hover:bg-slate-800">
                            <i class="ph-bold ph-folder-plus text-base"></i>
                        </button>
                        <div class="w-6 h-px bg-slate-200 dark:bg-slate-800 my-1"></div>
                        <button onclick="app.openSavedSnippetsThread()" title="+ Snippet" class="relative w-10 h-10 rounded-xl flex items-center justify-center text-brand-600 dark:text-emerald-400 hover:bg-brand-50 dark:hover:bg-emerald-500/15">
                            <i class="ph ph-file-text text-lg"></i>
                            <i class="ph-bold ph-plus text-[9px] absolute top-2 right-2"></i>
                        </button>
                        <button onclick="app.openContactsModal(null, null, 'ALL')" title="Contacts &amp; Mail Groups (${allContactsCount})" class="w-10 h-10 rounded-xl flex items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/15">
                            <i class="ph-bold ph-address-book text-lg"></i>
                        </button>
                        <button onclick="app.toggleSidebar()" title="Expand Folder Panel" class="mt-auto w-10 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800">
                            <i class="ph-bold ph-caret-double-right text-sm"></i>
                        </button>
                    `);
                }
            },

            renderCategoryTabs() {
                const bar = document.getElementById('categoryTabsBar');
                const sBar = document.getElementById('searchControlsBar');
                if (sBar) {
                    if (this.searchQuery) {
                        sBar.classList.remove('hidden');
                        sBar.classList.add('flex');
                        const multiAcc = this.accounts.length > 1;
                        const btnCls = (on) => on
                            ? 'px-2 py-0.5 rounded-md bg-brand-600 text-white font-semibold shadow-2xs'
                            : 'px-2 py-0.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white';
                        sBar.innerHTML = `
                            <div class="flex flex-wrap items-center gap-1.5 w-full">
                                <div class="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg" title="Sort search results: Newest first or Older (very oldest mail first, serially)">
                                    <button type="button" onclick="app.setSearchSort('date')" class="${btnCls(this.searchSortBy !== 'older')}">Newest</button>
                                    <button type="button" onclick="app.setSearchSort('older')" class="${btnCls(this.searchSortBy === 'older')}">Older</button>
                                </div>
                                <div class="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg" title="Smart Match (ranks exact words first + finds partial/plural/IDs) vs strict Exact Word only">
                                    <button type="button" onclick="app.setSearchPrecision(false)" class="${btnCls(!this.searchExactMatch || this.searchFallbackUsed)}">Smart Match</button>
                                    <button type="button" onclick="app.setSearchPrecision(true)" class="${btnCls(this.searchExactMatch && !this.searchFallbackUsed)}">Exact Word</button>
                                </div>
                                <div class="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg" title="Include attachment filenames &amp; PDF/Office contents or Mail Text Only">
                                    <button type="button" onclick="app.setSearchIncludeAttachments(true)" class="${btnCls(this.searchIncludeAttachments)} flex items-center gap-1"><i class="ph-bold ph-paperclip text-[10px]"></i><span>All + Attach</span></button>
                                    <button type="button" onclick="app.setSearchIncludeAttachments(false)" class="${btnCls(!this.searchIncludeAttachments)}">Mail Only</button>
                                </div>
                                <div class="inline-flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg" title="Where to search">
                                    <button type="button" onclick="app.setSearchPlace('anywhere')" class="${btnCls(this.searchScopeMode === 'anywhere')}">Entire Mail</button>
                                    <button type="button" onclick="app.setSearchPlace('nospamtrash')" class="${btnCls(this.searchScopeMode === 'nospamtrash')}">No Spam/Trash</button>
                                    <button type="button" onclick="app.setSearchPlace('folder')" class="${btnCls(this.searchScopeMode === 'folder')}">This Folder</button>
                                </div>
                                <button type="button" onclick="app.toggleSearchAccountScope()" class="px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-semibold truncate max-w-[200px]" title="${multiAcc ? 'Click to switch between This Account and All Connected Accounts' : esc(this.accountScope)}">
                                    ${(() => {
                                        const tAccs = this.getSearchTargetAccounts();
                                        return tAccs.length > 1 ? `All Mail IDs (${tAccs.length})` : esc(tAccs[0]?.email || this.accountScope);
                                    })()}
                                </button>
                                <button type="button" onclick="app.clearSearch()" class="ml-auto text-[11px] text-rose-500 hover:underline font-semibold flex items-center gap-0.5">
                                    <i class="ph-bold ph-x text-[10px]"></i> Clear
                                </button>
                            </div>
                        `;
                    } else {
                        sBar.classList.add('hidden');
                        sBar.classList.remove('flex');
                    }
                }

                if (!bar) return;
                if (this.currentFolder !== 'inbox' || this.searchQuery) {
                    bar.classList.add('hidden');
                    bar.classList.remove('inline-flex');
                    return;
                }
                bar.classList.remove('hidden');
                bar.classList.add('inline-flex');
                bar.innerHTML = CATEGORIES.map(cat => {
                    const active = this.currentCategory === cat.id;
                    return `
                        <button type="button" onclick="app.selectCategory('${cat.id}')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'}">
                            <i class="ph-bold ${cat.icon}"></i><span>${cat.name}</span>
                        </button>
                    `;
                }).join('');
            },

            getDefaultActiveSearchAccounts() {
                if (!this.accounts.length) return [];
                if (this.accountScope === 'ALL') return ['ALL'];
                const match = this.accounts.find(a => (a.email || '').toLowerCase() === String(this.accountScope || '').toLowerCase());
                return match ? [match.email] : [this.accounts[0].email];
            },

            getDefaultAdvSearchAccounts() {
                if (!this.accounts.length) return [];
                if (this.accountScope === 'ALL') return [];
                if (this.accountScope && this.accounts.some(a => a.email === this.accountScope)) {
                    return [this.accountScope];
                }
                return [this.accounts[0].email];
            },

            toggleAdvSearchAccount(email) {
                if (!Array.isArray(this.searchSelectedAccounts)) {
                    this.searchSelectedAccounts = this.getDefaultAdvSearchAccounts();
                }
                if (email === 'ALL') {
                    this.searchSelectedAccounts = [];
                } else {
                    if (this.searchSelectedAccounts.includes(email)) {
                        const rem = this.searchSelectedAccounts.filter(e => e !== email);
                        this.searchSelectedAccounts = rem.length ? rem : this.getDefaultAdvSearchAccounts();
                    } else {
                        this.searchSelectedAccounts.push(email);
                    }
                    if (this.accounts.length > 1 && this.searchSelectedAccounts.length === this.accounts.length) {
                        this.searchSelectedAccounts = [];
                    }
                }
                this.renderScopeDropdownInSearch();
            },

            renderScopeDropdownInSearch(overrideAccScope = null) {
                if (!Array.isArray(this.searchSelectedAccounts)) {
                    this.searchSelectedAccounts = this.getDefaultAdvSearchAccounts();
                }
                const isUnifiedView = this.accountScope === 'ALL';
                const allSelected = this.searchSelectedAccounts.length === 0 || (this.accounts.length > 1 && this.searchSelectedAccounts.length === this.accounts.length);
                const multiWrap = document.getElementById('asAccountMultiWrap');
                if (multiWrap) {
                    const allBtnCls = allSelected
                        ? 'bg-brand-600 text-white border-brand-600 font-semibold'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400';
                    const pills = [];
                    // Show "All Mail IDs" option prominently when using Unified Mailbox (and also allow multi-account selection when 2+ accounts exist)
                    if (isUnifiedView || this.accounts.length > 1) {
                        pills.push(`<button type="button" onclick="app.toggleAdvSearchAccount('ALL')" class="px-2 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1 transition-colors ${allBtnCls}"><i class="ph-bold ${allSelected ? 'ph-check-square' : 'ph-square'} text-xs shrink-0"></i><span>All Mail IDs (${this.accounts.length})</span></button>`);
                    }
                    this.accounts.forEach(a => {
                        const on = !allSelected && this.searchSelectedAccounts.includes(a.email);
                        const cls = on
                            ? 'bg-emerald-600 text-white border-emerald-600 font-semibold'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400';
                        pills.push(`<button type="button" onclick="app.toggleAdvSearchAccount('${esc(a.email)}')" class="px-2 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1 max-w-full truncate transition-colors ${cls}" title="${esc(a.email)}"><i class="ph-bold ${on ? 'ph-check-square' : 'ph-square'} text-xs shrink-0"></i><span class="truncate">${esc(a.email)}</span></button>`);
                    });
                    multiWrap.innerHTML = pills.join('');
                }

                const effAcc = overrideAccScope || (!allSelected && this.searchSelectedAccounts.length === 1 ? this.searchSelectedAccounts[0] : 'ALL');
                const sel = document.getElementById('asScope');
                if (sel) {
                    const prevVal = sel.value;
                    sel.innerHTML = [
                        `<option value="in:anywhere">Entire Mail Place (All Mail, Sent, Drafts, Folders, Spam &amp; Trash)</option>`,
                        `<option value="-in:spam -in:trash">All Mail (Exclude Spam &amp; Trash)</option>`,
                        `<option value="in:inbox">Inbox</option>`,
                        `<option value="-in:inbox -in:trash -in:spam">Archived</option>`,
                        `<option value="in:sent">Sent Mail</option>`,
                        `<option value="in:drafts">Drafts</option>`,
                        `<option value="is:starred">Starred</option>`,
                        `<option value="is:important">Important</option>`,
                        `<option value="in:spam">Spam</option>`,
                        `<option value="in:trash">Trash</option>`,
                        ...this.getScopedCustomFolders(effAcc).map(cf => {
                            const lblVal = cf.name.includes(' ') ? `label:"${esc(cf.name)}"` : `label:${esc(cf.name)}`;
                            return `<option value="${lblVal}">Custom Folder: ${esc(cf.name)}</option>`;
                        })
                    ].join('');
                    if (prevVal && [...sel.options].some(o => o.value === prevVal)) {
                        sel.value = prevVal;
                    }
                }
            },

            renderReaderPreservingComposer() {
                if (!this.activeKey) return;
                const rs = document.getElementById('readerScroll');
                const prevTop = rs ? rs.scrollTop : 0;
                const inlineOpenOnThis = Boolean(this.inlineReplyState?.open && this.inlineReplyState.threadKey === this.activeKey);
                const activeEl = document.activeElement;
                const hadInlineFocus = Boolean(inlineOpenOnThis && activeEl && document.getElementById('inlineReplyBox')?.contains(activeEl));
                if (hadInlineFocus && activeEl.id === 'inlineReplyEditor') {
                    this.saveEditorSelection('inlineReplyEditor');
                }
                if (inlineOpenOnThis && this.inlineReplyState.msgId) {
                    this.collapsedMsgIds[this.activeKey]?.delete(this.inlineReplyState.msgId);
                }
                this.renderReader();
                if (rs) this.setScrollInstant(rs, prevTop, 0);
                if (hadInlineFocus && activeEl) {
                    if (activeEl.id === 'inlineReplyEditor') this.restoreEditorSelection('inlineReplyEditor');
                    else activeEl.focus({ preventScroll: true });
                }
            },

            formatThreadParticipantFlow(t) {
                const msgs = (t?.messages || []).filter(m => !m.isDraft);
                const effMsgs = msgs.length ? msgs : (t?.messages || []);
                if (this.currentFolder === 'sent' && !this.searchQuery && effMsgs.length > 0) {
                    // In Sent view: ALWAYS show the initiating message first, then step-by-step reply participants!
                    const first = effMsgs[0] || {};
                    const initSender = this.resolveContactDetails(first.senderEmail || '', first.senderName || '');
                    const initLabel = (initSender.name || first.senderName || first.senderEmail || 'Me').trim();
                    const rawRecips = (first.to && first.to.trim()) ? first.to : (first.cc || t.accountEmail || '');
                    const parsedFirstRecips = extractEmailsFromHeader(rawRecips);
                    let baseFlow = initLabel;
                    if (parsedFirstRecips.length) {
                        const r0 = parsedFirstRecips[0];
                        const r0Info = this.resolveContactDetails(r0.email || '', r0.name || '');
                        const r0Lbl = (r0Info.name || r0.name || r0.email || '').trim();
                        const extra = parsedFirstRecips.length > 1 ? ` +${parsedFirstRecips.length - 1}` : '';
                        if (r0Lbl) baseFlow = `${initLabel} > ${r0Lbl}${extra}`;
                    }
                    if (effMsgs.length > 1) {
                        const replyChainNames = [];
                        effMsgs.slice(1).forEach(rm => {
                            const rInf = this.resolveContactDetails(rm.senderEmail || '', rm.senderName || '');
                            const nm = (rInf.name || rm.senderName || rm.senderEmail || '').trim();
                            if (nm && replyChainNames[replyChainNames.length - 1] !== nm) {
                                replyChainNames.push(nm);
                            }
                        });
                        if (replyChainNames.length) {
                            return `${baseFlow} → ${replyChainNames.join(' → ')}`;
                        }
                    }
                    return baseFlow;
                }

                const refMsg = (this.searchQuery && this.searchSortBy === 'older')
                    ? (effMsgs.find(m => m.id === t._oldestMatchedMsgId) || effMsgs[0] || {})
                    : (effMsgs[effMsgs.length - 1] || {});
                const senderInfo = this.resolveContactDetails(refMsg.senderEmail || '', refMsg.senderName || '');
                const senderLabel = (senderInfo.name || refMsg.senderName || refMsg.senderEmail || 'Unknown').trim();

                const rawRecipients = (refMsg.to && refMsg.to.trim()) ? refMsg.to : (refMsg.cc || t.accountEmail || '');
                const parsedRecips = extractEmailsFromHeader(rawRecipients);
                if (!parsedRecips.length) {
                    const cleanRaw = String(rawRecipients || '').replace(/["<>]/g, '').split(',')[0].trim();
                    return cleanRaw ? `${senderLabel} > ${cleanRaw}` : senderLabel;
                }
                const firstRecip = parsedRecips[0];
                const recipInfo = this.resolveContactDetails(firstRecip.email || '', firstRecip.name || '');
                const recipLabel = (recipInfo.name || firstRecip.name || firstRecip.email || '').trim();
                if (!recipLabel) return senderLabel;
                const extraCount = parsedRecips.length > 1 ? ` +${parsedRecips.length - 1}` : '';
                return `${senderLabel} > ${recipLabel}${extraCount}`;
            },

            getVisibleThreads() {
                const allowedSearchEmails = this.searchQuery
                    ? new Set(this.getSearchTargetAccounts().map(a => (a.email || '').toLowerCase()))
                    : null;
                return this.threads.filter(t => {
                    if (this.searchQuery) {
                        if (allowedSearchEmails && allowedSearchEmails.size > 0) {
                            if (!allowedSearchEmails.has((t.accountEmail || '').toLowerCase())) return false;
                        }
                    } else if (this.accountScope && this.accountScope !== 'ALL' && (t.accountEmail || '').toLowerCase() !== this.accountScope.toLowerCase()) {
                        return false;
                    }
                    if (this.quickTab === 'unread' && !t.unread && t.compositeKey !== this.activeKey) return false;
                    if (this.quickTab === 'attachments' && !t.hasAttachment && t.compositeKey !== this.activeKey) return false;
                    if (this.currentFolder === 'inbox' && !this.searchQuery && this.currentCategory !== 'ALL') {
                        if (t.category !== this.currentCategory && t.compositeKey !== this.activeKey) return false;
                    }
                    return true;
                });
            },

            renderThreadList() {
                const listEl = document.getElementById('threadListEl');
                if (!listEl) return;
                const visible = this.getVisibleThreads();
                const inTrash = this.currentFolder === 'trash';
                const customF = this.meta.customFolders.find(f => f.id === this.currentFolder);
                const sysF = SYSTEM_FOLDERS.find(f => f.id === this.currentFolder);
                const splitOpen = Boolean(this.activeKey);

                document.getElementById('listTitle').textContent = this.searchQuery
                    ? `Search: ${this.searchQuery}`
                    : (customF ? customF.name : (sysF?.name || 'Inbox'));
                document.getElementById('listCount').textContent = visible.length;

                const banner = document.getElementById('contextBanner');
                if (inTrash && visible.length > 0) {
                    banner.classList.remove('hidden');
                    banner.classList.add('flex');
                    document.getElementById('contextBannerText').textContent = 'Items in Trash are permanently deleted when removed here.';
                    const btn = document.getElementById('contextBannerBtn');
                    btn.textContent = 'Empty Trash Now';
                    btn.onclick = () => this.emptyTrashNow();
                } else {
                    banner.classList.add('hidden');
                    banner.classList.remove('flex');
                }

                this.syncBulkBarUI();

                const activeViewSig = `${this.accountScope}|${this.currentFolder}|${this.currentCategory}|${this.quickTab}|${this.searchQuery}`;
                if (!visible.length) {
                    if (this.isPaginating) {
                        const skelHtml = Array.from({ length: 6 }).map(() => `
                            <div class="px-4 py-3.5 animate-pulse flex items-start gap-3">
                                <div class="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0"></div>
                                <div class="flex-1 space-y-2">
                                    <div class="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-800"></div>
                                    <div class="h-3.5 w-3/4 rounded bg-slate-200 dark:bg-slate-800"></div>
                                    <div class="h-2.5 w-1/2 rounded bg-slate-100 dark:bg-slate-800/70"></div>
                                </div>
                            </div>
                        `).join('');
                        listEl._pmLastHtml = skelHtml;
                        listEl._pmLastViewSig = activeViewSig;
                        listEl.innerHTML = skelHtml;
                        return;
                    }
                    const emptyHtml = `
                        <div class="py-16 px-6 text-center text-xs text-slate-400">
                            <i class="ph ph-tray text-3xl block mx-auto mb-2"></i>
                            <div class="font-semibold text-slate-600 dark:text-slate-300">No conversations found</div>
                            <div class="mt-1">Try another category tab, folder, or search filter.</div>
                        </div>
                    `;
                    listEl._pmLastHtml = emptyHtml;
                    listEl._pmLastViewSig = activeViewSig;
                    listEl.innerHTML = emptyHtml;
                    return;
                }

                const isSearching = Boolean(this.searchQuery);
                const searchAst = isSearching ? parseSearchQueryAST(this.searchQuery) : null;
                const hlTerms = searchAst
                    ? [
                        ...searchAst.positiveTerms,
                        ...searchAst.fromTerms.flatMap(x => x.split(/\s+OR\s+/i)),
                        ...searchAst.toTerms.flatMap(x => x.split(/\s+OR\s+/i))
                    ].map(x => x.trim()).filter(Boolean)
                    : [];
                const effExactHl = this.searchExactMatch && !this.searchFallbackUsed;
                const showAccBadge = this.accountScope === 'ALL' && this.accounts.length > 1;
                if (this.activeKey) {
                    const activeIdx = visible.findIndex(x => x.compositeKey === this.activeKey);
                    if (activeIdx >= this.renderLimit) {
                        this.renderLimit = activeIdx + 25;
                    }
                }
                const sliced = visible.slice(0, this.renderLimit);

                const isOlderSearch = Boolean(isSearching && this.searchSortBy === 'older');
                const rowsHtml = sliced.map(t => {
                    const nonDraftMsgs = (t.messages || []).filter(m => !m.isDraft);
                    const firstInitiating = nonDraftMsgs[0] || t.messages[0] || {};
                    const last = t.messages[t.messages.length - 1] || {};
                    const leadMsg = (this.currentFolder === 'sent' && !isSearching)
                        ? firstInitiating
                        : (isOlderSearch ? ((t.messages || []).find(m => m.id === t._oldestMatchedMsgId) || firstInitiating) : last);
                    const active = this.activeKey === t.compositeKey;
                    const checked = this.selectedKeys.has(t.compositeKey);
                    const accIdx = Math.max(0, this.accounts.findIndex(a => a.email === t.accountEmail));
                    const senderAcc = this.accounts.find(a => a.email.toLowerCase() === (leadMsg.senderEmail || '').toLowerCase());
                    const folderIds = this.getThreadCustomFolderIds(t);

                    const folderChips = folderIds.map(fid => {
                        const fObj = this.meta.customFolders.find(x => x.id === fid);
                        if (!fObj) return '';
                        const col = FOLDER_COLORS.find(c => c.id === fObj.color) || FOLDER_COLORS[0];
                        return `<span onclick="event.stopPropagation();app.selectFolder('${esc(fObj.id)}')" class="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.2 rounded border ${col.chip} hover:opacity-90 cursor-pointer" title="Tagged in ${esc(fObj.name)} — click to open folder"><i class="ph-fill ph-folder text-[10px]"></i><span>${esc(fObj.name)}</span><button type="button" onclick="event.stopPropagation();app.removeThreadFromCustomFolder('${esc(t.compositeKey)}','${esc(fObj.id)}')" class="ml-0.5 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center" title="Remove ${esc(fObj.name)} tag"><i class="ph-bold ph-x text-[8.5px]"></i></button></span>`;
                    }).join('');

                    let locChip = '';
                    if (isSearching) {
                        const lbls = t.labelIds || [];
                        if (t.inTrash || lbls.includes('TRASH')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300 font-semibold">Trash</span>`;
                        else if (t.inSpam || lbls.includes('SPAM')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold">Spam</span>`;
                        else if (t._isScheduled || lbls.includes('SCHEDULED')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1"><i class="ph-bold ph-clock"></i> Scheduled</span>`;
                        else if (t.isDraft || lbls.includes('DRAFT')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">Drafts</span>`;
                        else if (t.snoozedUntil) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-600 font-semibold inline-flex items-center gap-1"><i class="ph-bold ph-bell-slash"></i> Snoozed</span>`;
                        else if (lbls.includes('INBOX')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">Inbox</span>`;
                        else if (lbls.includes('SENT')) locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold">Sent</span>`;
                        else locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium">Archive</span>`;
                    } else if (customF && (t.labelIds || []).includes('INBOX')) {
                        locChip = `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">Inbox</span>`;
                    }

                    const attMatchChip = (isSearching && t._searchMatchedAttName)
                        ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium truncate max-w-[180px]"><i class="ph-bold ph-paperclip"></i> ${highlightTextWithTerms(t._searchMatchedAttName, hlTerms, false)}</span>`
                        : (isSearching && t._searchInsideAttOnly
                            ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium"><i class="ph-bold ph-file-magnifying-glass"></i> Matched in attachment</span>`
                            : '');

                    const catChip = (!isSearching && t.category && t.category !== 'ALL' && t.category !== 'PRIMARY')
                        ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-medium">${esc(t.category.toLowerCase())}</span>`
                        : '';

                    const rowIsScheduled = Boolean(t._isScheduled || this.currentFolder === 'scheduled');
                    const rowHasDraft = !rowIsScheduled && Boolean(t.isDraft || this.currentFolder === 'drafts' || (t.labelIds || []).includes('DRAFT') || t.messages?.some(m => m.isDraft));
                    const draftMsgForRow = rowHasDraft ? ([...(t.messages || [])].reverse().find(m => m.isDraft) || last) : null;
                    const draftRecipLabel = draftMsgForRow
                        ? (draftMsgForRow.to ? `To: ${draftMsgForRow.to.replace(/"/g, '').split(',')[0].trim()}` : '(No recipient yet)')
                        : '';
                    const schedRecipLabel = rowIsScheduled
                        ? (last?.to ? `To: ${last.to.replace(/"/g, '').split(',')[0].trim()}` : `From: ${t.accountEmail}`)
                        : '';

                    const senderRawLabel = rowIsScheduled
                        ? schedRecipLabel
                        : ((this.currentFolder === 'drafts' && draftRecipLabel) ? draftRecipLabel : this.formatThreadParticipantFlow(t));
                    const senderDisplayHtml = isSearching ? highlightTextWithTerms(senderRawLabel, hlTerms, effExactHl) : esc(senderRawLabel);
                    const subjectRaw = t.subject || '(No Subject)';
                    const subjectDisplayHtml = isSearching ? highlightTextWithTerms(subjectRaw, hlTerms, effExactHl) : esc(subjectRaw);
                    const snippetRaw = isSearching
                        ? (isOlderSearch ? (t._searchSnippetOldest || t._searchSnippet || firstInitiating.snippet || t.snippet || '') : (t._searchSnippet || t.snippet || ''))
                        : ((this.currentFolder === 'sent' && (t.messages?.length || 0) > 1 && last.snippet) ? last.snippet : (t.snippet || ''));
                    const snippetDisplayHtml = isSearching ? highlightTextWithTerms(snippetRaw, hlTerms, effExactHl) : esc(snippetRaw);
                    const rowDisplayDate = isOlderSearch
                        ? (t._oldestMatchDate || t.firstDate || t.lastDate)
                        : t.lastDate;

                    const schedInlineBtns = rowIsScheduled && t._scheduledId ? `
                        <div class="inline-flex items-center gap-1 ml-auto z-10" onclick="event.stopPropagation()">
                            <button type="button" onclick="app.undoScheduledSend('${esc(t._scheduledId)}')" class="px-2.5 py-0.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shadow-2xs transition-colors" title="Undo scheduled send &amp; edit in Compose">
                                <i class="ph-bold ph-arrow-u-up-left text-[11px]"></i><span>Undo</span>
                            </button>
                            <button type="button" onclick="app.deleteScheduledSend('${esc(t._scheduledId)}')" class="px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors" title="Delete from Scheduled list">
                                <i class="ph-bold ph-trash text-[11px]"></i><span>Delete</span>
                            </button>
                        </div>
                    ` : '';

                    const draftInlineBtns = rowHasDraft ? `
                        <div class="inline-flex items-center gap-1 ml-auto z-10" onclick="event.stopPropagation()">
                            <button type="button" onclick="app.editDraftThread('${esc(t.compositeKey)}')" class="px-2.5 py-0.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shadow-2xs transition-colors" title="Open &amp; edit this draft">
                                <i class="ph-bold ph-pencil-simple text-[11px]"></i><span>Edit Draft</span>
                            </button>
                            ${this.currentFolder === 'drafts' ? `
                                <button type="button" onclick="app.discardDraftThread('${esc(t.compositeKey)}')" class="px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors" title="Discard draft">
                                    <i class="ph-bold ph-trash text-[11px]"></i><span class="hidden sm:inline">Discard</span>
                                </button>
                            ` : ''}
                        </div>
                    ` : '';

                    const openTaskForRow = (this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === t.compositeKey);
                    const rowTaskChipHtml = openTaskForRow ? (() => {
                        const dueBadge = this.formatTaskDueShort(openTaskForRow.due, openTaskForRow.dueTime);
                        return `<span onclick="event.stopPropagation();app.focusTaskInDrawer('${esc(openTaskForRow.id)}','${esc(t.compositeKey)}')" class="text-[10px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1 cursor-pointer hover:underline" title="Pinned Task: ${esc(openTaskForRow.title)} — click to highlight in Tasks">${openTaskForRow.starred ? '<i class="ph-fill ph-star text-amber-400 text-[10px]"></i>' : '<i class="ph-fill ph-push-pin text-[10px]"></i>'}${dueBadge ? `<span>${esc(dueBadge)}</span>` : ''}</span>`;
                    })() : '';
                    const schedChipHtml = rowIsScheduled
                        ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1"><i class="ph-bold ph-clock"></i><span>Sends ${esc(formatInboxDateTime(t._scheduledSendAt || t.lastDate))}</span></span>${t._cloudQueued ? `<span class="text-[9.5px] px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-bold inline-flex items-center gap-0.5" title="Synced to Cloudflare Worker — sends 24/7 even when PC is off"><i class="ph-fill ph-cloud-check"></i><span>Cloud 24/7</span></span>` : ''}`
                        : '';
                    const hasBottomMetaRow = Boolean(
                        showAccBadge || locChip || folderChips || attMatchChip || catChip ||
                        (!isSearching && t.snoozedUntil) || schedChipHtml || rowTaskChipHtml || draftInlineBtns || schedInlineBtns
                    );

                    return `
                        <div data-ck="${esc(t.compositeKey)}" data-unread="${t.unread ? '1' : '0'}" aria-selected="${active ? 'true' : 'false'}" onpointerdown="app.prefetchThreadOnHover('${esc(t.compositeKey)}', true)" onclick="app.openThread('${esc(t.compositeKey)}')" ${rowHasDraft ? `ondblclick="app.editDraftThread('${esc(t.compositeKey)}')"` : ''} onmouseenter="app.prefetchThreadOnHover('${esc(t.compositeKey)}')" onmouseleave="app.cancelHoverPrefetch()" class="email-row group relative px-3 sm:px-4 py-2.5 cursor-pointer transition-colors ${active ? 'pm-active-row' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'} ${t.unread ? 'bg-white dark:bg-slate-900' : 'bg-slate-50/30 dark:bg-slate-900/40'}">
                            <div class="flex items-start gap-2.5 sm:gap-3 min-w-0">
                                <div class="flex items-center gap-1.5 pt-1 shrink-0" onclick="event.stopPropagation()" onpointerdown="event.stopPropagation()">
                                    <input type="checkbox" data-row-cb="1" ${checked ? 'checked' : ''} onchange="app.toggleSelectThread('${esc(t.compositeKey)}', this.checked)" class="pm-list-cb w-3.5 h-3.5 rounded cursor-pointer">
                                    <button onclick="app.toggleStarThread('${esc(t.compositeKey)}')" class="text-slate-300 dark:text-slate-600 hover:text-amber-400">
                                        <i data-row-star="1" class="${t.starred ? 'ph-fill ph-star text-amber-400' : 'ph ph-star'} text-sm"></i>
                                    </button>
                                </div>
                                <div class="flex flex-col items-center shrink-0 mt-0.5 ${hasBottomMetaRow && t.hasAttachment ? 'self-stretch justify-between' : 'gap-1.5'}">
                                    <span data-contact-email="${esc(leadMsg.senderEmail || '')}" data-contact-name="${esc(leadMsg.senderName || '')}" class="shrink-0">
                                        ${renderAvatar(senderAcc?.photoURL || '', leadMsg.senderName, leadMsg.senderEmail, PALETTE[(leadMsg.senderName || 'U').charCodeAt(0) % PALETTE.length], 'w-6 h-6 text-[10px]', 'rounded-full')}
                                    </span>
                                    ${t.hasAttachment ? `<i class="ph-bold ph-paperclip text-xs text-slate-400 dark:text-slate-400 ${hasBottomMetaRow ? 'mb-0.5' : ''}" title="Has attachment"></i>` : ''}
                                </div>
                                <div class="flex-1 min-w-0">
                                    <div class="flex items-center justify-between gap-2">
                                        <div class="flex items-center gap-1.5 min-w-0">
                                            <span data-row-unread-dot="1" class="${t.unread ? '' : 'hidden '}w-2 h-2 rounded-full bg-brand-600 shrink-0"></span>
                                            ${rowIsScheduled ? '<span class="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 shrink-0"><i class="ph-bold ph-clock text-[10px]"></i>Scheduled</span>' : ''}
                                            ${rowHasDraft ? '<span class="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.2 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 shrink-0">Draft</span>' : ''}
                                            <span data-row-sender="1" data-contact-email="${esc(leadMsg.senderEmail || '')}" data-contact-name="${esc(leadMsg.senderName || '')}" class="text-xs truncate hover:underline ${t.unread ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-600 dark:text-slate-300'}">${senderDisplayHtml}</span>
                                            ${t.important ? '<i class="ph-fill ph-bookmark-simple text-amber-500 text-xs shrink-0" title="Important"></i>' : ''}
                                            ${t.messages.length > 1 ? `<span class="text-[10px] px-1.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold shrink-0">${t.messages.length}</span>` : ''}
                                        </div>
                                        <span data-row-time="1" class="row-time text-[11px] whitespace-nowrap shrink-0 ${t.unread ? 'font-semibold text-brand-600 dark:text-brand-400' : 'text-slate-400'}">${esc(formatInboxDateTime(rowDisplayDate))}</span>
                                    </div>
                                    <div data-row-subject="1" title="${esc(subjectRaw)}" class="text-[13px] sm:text-[13.5px] leading-snug tracking-[-0.01em] mt-0.5 ${splitOpen ? 'line-clamp-2 break-words' : 'truncate'} ${t.unread ? 'font-bold text-slate-950 dark:text-white' : 'font-semibold text-slate-800 dark:text-slate-100'}">${subjectDisplayHtml}</div>
                                    <div class="text-[11.5px] text-slate-500 dark:text-slate-400 ${isSearching ? 'line-clamp-2 break-words' : 'truncate'} mt-0.5">${snippetDisplayHtml}</div>
                                    ${hasBottomMetaRow ? `
                                    <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
                                        ${showAccBadge ? `<span class="text-[9px] font-semibold px-1.5 py-0.2 rounded text-white ${PALETTE[accIdx % PALETTE.length]}">${esc(t.accountEmail.split('@')[0])}</span>` : ''}
                                        ${locChip}
                                        ${folderChips}
                                        ${attMatchChip}
                                        ${catChip}
                                        ${(!isSearching && t.snoozedUntil) ? `<span class="text-[10px] px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-600 inline-flex items-center gap-1"><i class="ph ph-bell-slash"></i> ${esc(t.snoozedUntil)}</span>` : ''}
                                        ${schedChipHtml}
                                        ${rowTaskChipHtml}
                                        ${draftInlineBtns}
                                        ${schedInlineBtns}
                                    </div>
                                    ` : ''}
                                </div>
                            </div>
                            <div class="quick-actions ${(rowHasDraft || rowIsScheduled) ? 'hidden' : 'absolute bottom-2 right-2.5 flex items-center gap-0.5 bg-white dark:bg-slate-800 shadow-md border border-slate-200 dark:border-slate-700 rounded-lg px-1 py-0.5'}" onclick="event.stopPropagation()">
                                <button type="button" onclick="app.toggleRowFolderMenu('${esc(t.compositeKey)}', this)" class="p-1 rounded hover:bg-brand-50 dark:hover:bg-slate-700 ${folderIds.length ? 'text-brand-600 dark:text-emerald-400' : 'text-slate-500 hover:text-brand-600'}" title="Tag to Folder (Keep in Inbox) or Move to Folder"><i class="${folderIds.length ? 'ph-fill' : 'ph'} ph-folder-simple-plus text-xs"></i></button>
                                <button type="button" onclick="app.openPinTaskModal('${esc(t.compositeKey)}')" class="p-1 rounded hover:bg-amber-50 dark:hover:bg-amber-500/20 ${(this.meta.tasks || []).some(tk => !tk.done && tk.threadKey === t.compositeKey) ? 'text-amber-500 dark:text-amber-400' : 'text-slate-500 hover:text-amber-600 dark:hover:text-amber-400'}" title="Pin to Tasks (Select Date &amp; Time)"><i class="${(this.meta.tasks || []).some(tk => !tk.done && tk.threadKey === t.compositeKey) ? 'ph-fill' : 'ph'} ph-push-pin text-xs"></i></button>
                                ${(inTrash || this.currentFolder === 'spam' || this.currentFolder === 'archived' || t.inTrash || t.inSpam || this.canMoveThreadToInbox?.(t))
                                    ? `<button type="button" onclick="app.quickRestoreThread('${esc(t.compositeKey)}')" class="px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white dark:bg-emerald-500/20 dark:text-emerald-300 dark:hover:bg-emerald-600 dark:hover:text-white text-[10px] font-semibold inline-flex items-center gap-1 transition-colors" title="Move to Inbox"><i class="ph-bold ph-tray text-xs"></i><span>Move to Inbox</span></button>`
                                    : `<button type="button" onclick="app.quickArchiveThread('${esc(t.compositeKey)}')" class="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500" title="Archive"><i class="ph ph-archive text-xs"></i></button>`}
                                <button type="button" onclick="app.quickToggleUnread('${esc(t.compositeKey)}')" class="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500" title="Toggle Read/Unread"><i data-row-unread-icon="1" class="ph ${t.unread ? 'ph-envelope-open' : 'ph-envelope-simple'} text-xs"></i></button>
                                <button type="button" onclick="app.quickDeleteThread('${esc(t.compositeKey)}')" class="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-500/20 text-rose-500" title="${(inTrash || t.inTrash) ? 'Delete Forever' : 'Move to Trash'}"><i class="ph ph-trash text-xs"></i></button>
                            </div>
                        </div>
                    `;
                }).join('');

                const moreBtn = visible.length > sliced.length ? `
                    <div class="p-3 text-center">
                        <button onclick="app.renderLimit+=100;app.renderThreadList()" class="px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Showing ${sliced.length} of ${visible.length} — Show More
                        </button>
                    </div>
                ` : '';

                const nextHtml = rowsHtml + moreBtn;
                if (listEl._pmLastHtml !== nextHtml || listEl._pmLastViewSig !== activeViewSig || !listEl.querySelector('.email-row')) {
                    const autoAnchor = (!this._suppressListAutoAnchor && listEl.scrollTop > 0 && listEl._pmLastViewSig === activeViewSig)
                        ? this.captureThreadListAnchor()
                        : null;
                    listEl._pmLastHtml = nextHtml;
                    listEl._pmLastViewSig = activeViewSig;
                    listEl.innerHTML = nextHtml;
                    if (autoAnchor) {
                        this.restoreThreadListAnchor(autoAnchor);
                    }
                }
            },

            setBulkFolderMode(mode) {
                this.bulkFolderActionMode = mode === 'move' ? 'move' : 'tag';
                const menu = document.getElementById('bulkMoveMenu');
                if (menu && !menu.classList.contains('hidden')) {
                    menu.innerHTML = this.buildBulkMoveMenuHtml();
                }
            },

            buildThreadFolderMenuHtml(t, includeCategories = false) {
                if (!t) return '';
                const folderIds = this.getThreadCustomFolderIds(t);
                const inInbox = (t.labelIds || []).includes('INBOX');
                const scoped = this.getScopedCustomFolders(t.accountEmail);
                const rows = scoped.length
                    ? scoped.map(f => {
                        const has = folderIds.includes(f.id);
                        const col = FOLDER_COLORS.find(c => c.id === f.color) || FOLDER_COLORS[0];
                        return `
                            <div class="px-3 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-1.5">
                                <button type="button" onclick="app.assignThreadToCustomFolder('${esc(t.compositeKey)}','${esc(f.id)}', false)" class="flex items-center gap-2 min-w-0 flex-1 text-left" title="${has ? 'Tagged in ' + esc(f.name) : 'Tag &amp; Keep in Inbox'}">
                                    <span class="w-2.5 h-2.5 rounded-full shrink-0 ${col.dot}"></span>
                                    <span class="truncate font-medium text-slate-800 dark:text-slate-100">${esc(f.name)}</span>
                                </button>
                                <div class="flex items-center gap-1 shrink-0">
                                    ${has ? `
                                        ${inInbox
                                            ? `<button type="button" onclick="app.assignThreadToCustomFolder('${esc(t.compositeKey)}','${esc(f.id)}', true)" class="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-slate-700 dark:text-slate-200 text-[10px] font-semibold transition-colors" title="Move out of Inbox into ${esc(f.name)}">Move</button>`
                                            : `<button type="button" onclick="app.restoreThreadToInboxKeepFolders('${esc(t.compositeKey)}')" class="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-semibold transition-colors" title="Also keep in Inbox">+ Inbox</button>`}
                                        <button type="button" onclick="app.removeThreadFromCustomFolder('${esc(t.compositeKey)}','${esc(f.id)}')" class="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-500/20 dark:text-rose-300 text-[10px] font-semibold transition-colors">Remove</button>
                                    ` : `
                                        <button type="button" onclick="app.assignThreadToCustomFolder('${esc(t.compositeKey)}','${esc(f.id)}', false)" class="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-semibold transition-colors" title="Tag with ${esc(f.name)} and KEEP in Inbox">Keep</button>
                                        <button type="button" onclick="app.assignThreadToCustomFolder('${esc(t.compositeKey)}','${esc(f.id)}', true)" class="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-slate-700 dark:text-slate-200 text-[10px] font-semibold transition-colors" title="Move from Inbox to ${esc(f.name)}">Move</button>
                                    `}
                                </div>
                            </div>
                        `;
                    }).join('')
                    : `<div class="px-3 py-2 text-[11px] text-slate-400 italic">No custom folders yet.</div>`;

                const rFoldersCollapsed = Boolean(this.prefs.readerFoldersCollapsed);
                const rCatsCollapsed = Boolean(this.prefs.readerCatsCollapsed);
                const catsSection = includeCategories ? `
                    <div class="my-1 border-t border-slate-100 dark:border-slate-700"></div>
                    <button type="button" onclick="app.toggleFolderSectionCollapse('readerCats')" class="w-full px-3 py-1 flex items-center justify-between text-[10px] font-bold uppercase text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
                        <span>Gmail Category Tab</span>
                        <i class="ph-bold ${rCatsCollapsed ? 'ph-caret-right' : 'ph-caret-down'} text-[10px]"></i>
                    </button>
                    <div class="${rCatsCollapsed ? 'hidden' : ''}">
                        ${CATEGORIES.filter(c => c.id !== 'ALL').map(c => `
                            <button type="button" onclick="app.setThreadCategory('${esc(t.compositeKey)}','${c.id}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between">
                                <span>${c.name}</span>
                                ${t.category === c.id ? '<i class="ph-bold ph-check text-brand-600"></i>' : ''}
                            </button>
                        `).join('')}
                    </div>
                ` : '';

                return `
                    <button type="button" onclick="app.toggleFolderSectionCollapse('reader')" class="w-full px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Folders — Tag or Move (${scoped.length})</span>
                        <i class="ph-bold ${rFoldersCollapsed ? 'ph-caret-right' : 'ph-caret-down'} text-[10px] text-slate-400"></i>
                    </button>
                    <div class="${rFoldersCollapsed ? 'hidden' : 'py-1'}">${rows}</div>
                    <div class="pt-1 border-t border-slate-100 dark:border-slate-800">
                        <button type="button" onclick="app.closeAllPopovers();app.openNewFolderModal()" class="w-full px-3 py-1.5 text-left text-brand-600 dark:text-brand-400 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700">+ New Custom Folder</button>
                    </div>
                    ${catsSection}
                `;
            },

            toggleFolderSectionCollapse(section = 'custom') {
                if (section === 'system') {
                    this.prefs.sysFoldersCollapsed = !Boolean(this.prefs.sysFoldersCollapsed);
                    this.savePrefs();
                    this.renderSidebar();
                    return;
                }
                if (section === 'reader' || section === 'readerCats') {
                    if (section === 'reader') this.prefs.readerFoldersCollapsed = !Boolean(this.prefs.readerFoldersCollapsed);
                    else this.prefs.readerCatsCollapsed = !Boolean(this.prefs.readerCatsCollapsed);
                    this.savePrefs();
                    const rMenu = document.getElementById('readerFolderMenu');
                    const rowMenu = document.getElementById('rowFolderMenu');
                    if (rMenu && !rMenu.classList.contains('hidden') && this.activeKey) {
                        const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                        if (t) rMenu.innerHTML = this.buildThreadFolderMenuHtml(t, true);
                    }
                    if (rowMenu && !rowMenu.classList.contains('hidden') && this._activeRowFolderCk) {
                        const rt = this.threads.find(x => x.compositeKey === this._activeRowFolderCk) || this.threadCache.get(this._activeRowFolderCk);
                        if (rt) rowMenu.innerHTML = this.buildThreadFolderMenuHtml(rt, false);
                    }
                    return;
                }
                this.prefs.customFoldersCollapsed = !Boolean(this.prefs.customFoldersCollapsed);
                this.savePrefs();
                this.renderSidebar();
            },

            toggleCustomFolderMenu(folderId, btnEl) {
                const menu = document.getElementById('customFolderOptionsMenu');
                const cf = (this.meta.customFolders || []).find(f => f.id === folderId);
                if (!menu || !cf) return;
                const isSameOpen = !menu.classList.contains('hidden') && this._activeCustomFolderMenuId === folderId;
                this.closeAllPopovers();
                if (isSameOpen) {
                    this._activeCustomFolderMenuId = null;
                    return;
                }
                this._activeCustomFolderMenuId = folderId;
                menu.innerHTML = `
                    <div class="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate border-b border-slate-100 dark:border-slate-800 mb-1">${esc(cf.name)}</div>
                    <div class="px-1 space-y-0.5">
                        <button type="button" onclick="app.openEditFolderModal('${esc(cf.id)}')" class="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                            <i class="ph-bold ph-pencil-simple text-brand-600 dark:text-emerald-400"></i><span>Edit</span>
                        </button>
                        <button type="button" onclick="app.openFolderAccountsModal('${esc(cf.id)}')" class="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                            <i class="ph-bold ph-user-plus text-emerald-500"></i><span>Add Account</span>
                        </button>
                    </div>
                    <div class="px-3 py-2 border-y border-slate-100 dark:border-slate-800 my-1">
                        <div class="text-[10px] font-semibold uppercase text-slate-400 mb-1.5 flex items-center gap-1.5"><i class="ph-bold ph-palette"></i><span>Color</span></div>
                        <div class="flex items-center gap-2">
                            ${FOLDER_COLORS.map(c => `<button type="button" onclick="app.setCustomFolderColor('${esc(cf.id)}','${c.id}')" class="pm-color-swatch w-4 h-4 rounded-full ${c.dot} ${cf.color === c.id ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-110' : 'opacity-80 hover:opacity-100 hover:scale-110'} transition-transform" title="${c.id}"></button>`).join('')}
                        </div>
                    </div>
                    <div class="px-1">
                        <button type="button" onclick="app.closeAllPopovers();app.deleteCustomFolder('${esc(cf.id)}')" class="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-50 dark:hover:bg-rose-500/15 flex items-center gap-2 text-rose-600 dark:text-rose-400 font-medium">
                            <i class="ph-bold ph-trash"></i><span>Delete</span>
                        </button>
                    </div>
                `;
                const rowEl = btnEl?.closest?.('li') || btnEl;
                this.positionFloatingPopover(menu, rowEl, true, 300);
            },

            toggleRowFolderMenu(ck, btnEl) {
                const menu = document.getElementById('rowFolderMenu');
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!menu || !t) return;
                const isSameOpen = !menu.classList.contains('hidden') && this._activeRowFolderCk === ck;
                this.closeAllPopovers();
                if (isSameOpen) return;
                this._activeRowFolderCk = ck;
                menu.innerHTML = this.buildThreadFolderMenuHtml(t, false);
                this.positionFloatingPopover(menu, btnEl, true, 310);
            },

            buildBulkMoveMenuHtml() {
                const selectedThreads = [...this.selectedKeys]
                    .map(ck => this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck))
                    .filter(Boolean);
                const selectedAccEmails = [...new Set(selectedThreads.map(t => t.accountEmail))];
                const folders = selectedAccEmails.length === 1
                    ? this.getScopedCustomFolders(selectedAccEmails[0])
                    : this.getScopedCustomFolders(this.accountScope);
                const isMoveMode = this.bulkFolderActionMode === 'move';

                const itemsHtml = folders.length
                    ? folders.map(f => {
                        const col = FOLDER_COLORS.find(c => c.id === f.color) || FOLDER_COLORS[0];
                        const anyHas = selectedThreads.some(t => this.getThreadCustomFolderIds(t).includes(f.id));
                        return `
                            <div class="px-3 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-1.5">
                                <button type="button" onclick="app.bulkApplyFolder('${esc(f.id)}', ${isMoveMode})" class="flex items-center gap-2 min-w-0 flex-1 text-left text-slate-700 dark:text-slate-200 font-medium">
                                    <span class="w-2.5 h-2.5 rounded-full shrink-0 ${col.dot}"></span>
                                    <span class="truncate">${esc(f.name)}</span>
                                </button>
                                <div class="flex items-center gap-1 shrink-0">
                                    <button type="button" onclick="app.bulkApplyFolder('${esc(f.id)}', false)" class="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white dark:bg-emerald-500/20 dark:text-emerald-300 text-[10px] font-semibold transition-colors" title="Tag &amp; Keep in Inbox">Keep</button>
                                    <button type="button" onclick="app.bulkApplyFolder('${esc(f.id)}', true)" class="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-brand-600 text-brand-700 hover:text-white dark:bg-slate-700 dark:text-slate-200 text-[10px] font-semibold transition-colors" title="Move from Inbox to ${esc(f.name)}">Move</button>
                                    ${anyHas ? `<button type="button" onclick="app.bulkRemoveFromFolder('${esc(f.id)}')" class="px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-500/20 dark:text-rose-300 text-[10px] font-semibold transition-colors" title="Remove tag">×</button>` : ''}
                                </div>
                            </div>
                        `;
                    }).join('')
                    : `<div class="px-3 py-2.5 text-[11px] text-slate-400 italic">No custom folders for this Mail ID yet.</div>`;

                return `
                    <div class="px-3 py-2 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Folder Action (${this.selectedKeys.size} Selected)</div>
                        <div class="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10.5px]">
                            <button type="button" onclick="app.setBulkFolderMode('tag')" class="py-1 px-2 rounded-md font-semibold transition-colors ${!isMoveMode ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 dark:text-slate-300'}">Keep in Inbox</button>
                            <button type="button" onclick="app.setBulkFolderMode('move')" class="py-1 px-2 rounded-md font-semibold transition-colors ${isMoveMode ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 dark:text-slate-300'}">Move to Folder</button>
                        </div>
                    </div>
                    <div class="py-1">${itemsHtml}</div>
                    <div class="pt-1 border-t border-slate-100 dark:border-slate-800">
                        <button type="button" onclick="app.closeAllPopovers();app.openNewFolderModal()" class="w-full px-3 py-1.5 text-left hover:bg-brand-50 dark:hover:bg-slate-800 text-brand-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                            <i class="ph-bold ph-folder-plus"></i><span>+ Create New Folder</span>
                        </button>
                    </div>
                `;
            },

            toggleBulkMoveMenu(btnEl) {
                const menu = document.getElementById('bulkMoveMenu');
                if (!menu) return;
                const wasHidden = menu.classList.contains('hidden');
                this.closeAllPopovers();
                if (!wasHidden) return;
                menu.innerHTML = this.buildBulkMoveMenuHtml();
                this.positionFloatingPopover(menu, btnEl || document.getElementById('bulkFolderBtn'), true, 280);
            },

            syncBulkBarUI() {
                const bulkBar = document.getElementById('bulkBar');
                if (!bulkBar) return;
                const selectedArr = [...this.selectedKeys].map(k => this.threads.find(x => x.compositeKey === k) || this.threadCache.get(k)).filter(Boolean);
                const anyCanMoveToInbox = ['trash', 'spam', 'archived'].includes(this.currentFolder) || selectedArr.some(th => this.canMoveThreadToInbox?.(th));
                const hideBulkArchive = ['trash', 'spam', 'archived', 'scheduled', 'drafts'].includes(this.currentFolder) || (selectedArr.length > 0 && selectedArr.every(th => !(th.labelIds || []).includes('INBOX')));
                const restoreBtn = document.getElementById('bulkRestoreBtn');
                const archiveBtn = document.getElementById('bulkArchiveBtn');
                if (restoreBtn) {
                    restoreBtn.classList.toggle('hidden', !anyCanMoveToInbox);
                    restoreBtn.classList.toggle('inline-flex', anyCanMoveToInbox);
                }
                if (archiveBtn) archiveBtn.classList.toggle('hidden', hideBulkArchive);

                const sa = document.getElementById('selectAllBox');
                const selCount = this.selectedKeys.size;
                if (selCount > 0) {
                    bulkBar.classList.remove('hidden');
                    bulkBar.classList.add('flex');
                    document.getElementById('bulkCountLabel').textContent = `${selCount} selected`;
                    if (sa) {
                        const visLen = this.getVisibleThreads().length;
                        sa.checked = visLen > 0 && selCount >= visLen;
                        sa.indeterminate = selCount > 0 && selCount < visLen;
                    }
                    const menu = document.getElementById('bulkMoveMenu');
                    if (menu && !menu.classList.contains('hidden')) {
                        menu.innerHTML = this.buildBulkMoveMenuHtml();
                    }
                } else {
                    bulkBar.classList.add('hidden');
                    bulkBar.classList.remove('flex');
                    document.getElementById('bulkMoveMenu')?.classList.add('hidden');
                    if (sa) {
                        sa.checked = false;
                        sa.indeterminate = false;
                    }
                }
            },

            captureThreadListAnchor(preferredKey = null) {
                const listEl = document.getElementById('threadListEl');
                if (!listEl || listEl.clientHeight === 0) return null;
                const listRect = listEl.getBoundingClientRect();
                if (listRect.height === 0) return null;

                if (preferredKey) {
                    const row = listEl.querySelector(`[data-ck="${CSS.escape(preferredKey)}"]`);
                    if (row) {
                        const rr = row.getBoundingClientRect();
                        const wasVisible = rr.bottom > listRect.top + 2 && rr.top < listRect.bottom - 2;
                        if (wasVisible) {
                            return { ck: preferredKey, offsetTop: rr.top - listRect.top, wasVisible: true };
                        }
                    }
                    return { ck: preferredKey, offsetTop: 0, wasVisible: false };
                }

                // Prefer keeping the currently open conversation steady if it is visible on screen
                if (this.activeKey) {
                    const activeRow = listEl.querySelector(`[data-ck="${CSS.escape(this.activeKey)}"]`);
                    if (activeRow) {
                        const ar = activeRow.getBoundingClientRect();
                        if (ar.bottom > listRect.top + 4 && ar.top < listRect.bottom - 4) {
                            return { ck: this.activeKey, offsetTop: ar.top - listRect.top, wasVisible: true };
                        }
                    }
                }

                // Otherwise anchor to the topmost visible conversation row in the list
                const rows = listEl.querySelectorAll('.email-row[data-ck]');
                for (const r of rows) {
                    const rr = r.getBoundingClientRect();
                    if (rr.bottom > listRect.top + 4) {
                        return { ck: r.dataset.ck, offsetTop: rr.top - listRect.top, wasVisible: true };
                    }
                }
                return null;
            },

            setScrollInstant(el, topVal, leftVal = 0) {
                if (!el) return;
                el.classList.add('pm-instant-scroll');
                try {
                    el.scrollTo({ top: topVal, left: leftVal, behavior: 'instant' });
                } catch (_) {
                    el.scrollTop = topVal;
                    el.scrollLeft = leftVal;
                }
                requestAnimationFrame(() => el.classList.remove('pm-instant-scroll'));
            },

            restoreThreadListAnchor(anchor, ensureVisibleKey = null) {
                const listEl = document.getElementById('threadListEl');
                if (!listEl || listEl.clientHeight === 0) return;
                const listRect = listEl.getBoundingClientRect();
                if (listRect.height === 0) return;

                if (anchor && anchor.ck && anchor.wasVisible) {
                    const anchorRow = listEl.querySelector(`[data-ck="${CSS.escape(anchor.ck)}"]`);
                    if (anchorRow) {
                        const newRect = anchorRow.getBoundingClientRect();
                        const delta = (newRect.top - listRect.top) - anchor.offsetTop;
                        if (Math.abs(delta) > 0.5) {
                            this.setScrollInstant(listEl, listEl.scrollTop + delta, listEl.scrollLeft);
                        }
                    }
                    if (ensureVisibleKey) {
                        const targetRow = (anchor.ck === ensureVisibleKey && anchorRow)
                            ? anchorRow
                            : listEl.querySelector(`[data-ck="${CSS.escape(ensureVisibleKey)}"]`);
                        if (targetRow) {
                            const afterRect = targetRow.getBoundingClientRect();
                            if (afterRect.top < listRect.top + 2) {
                                this.setScrollInstant(listEl, listEl.scrollTop - (listRect.top + 2 - afterRect.top), listEl.scrollLeft);
                            } else if (afterRect.bottom > listRect.bottom - 2 && afterRect.height <= listRect.height) {
                                this.setScrollInstant(listEl, listEl.scrollTop + (afterRect.bottom - (listRect.bottom - 2)), listEl.scrollLeft);
                            }
                        }
                    }
                    return;
                }

                if (ensureVisibleKey) {
                    const targetRow = listEl.querySelector(`[data-ck="${CSS.escape(ensureVisibleKey)}"]`);
                    if (targetRow) {
                        const rr = targetRow.getBoundingClientRect();
                        const isFullyVisible = rr.top >= listRect.top + 4 && rr.bottom <= listRect.bottom - 4;
                        if (!isFullyVisible) {
                            const desiredOffset = Math.max(12, Math.round((listRect.height - rr.height) * 0.25));
                            listEl.scrollTo({ top: Math.max(0, listEl.scrollTop + (rr.top - listRect.top) - desiredOffset), left: 0, behavior: 'smooth' });
                        }
                    }
                }
            },

            updateActiveRowHighlight(prevKey, nextKey) {
                const listEl = document.getElementById('threadListEl');
                if (!listEl) return false;
                const hadSplit = Boolean(prevKey);
                const hasSplit = Boolean(nextKey);
                // If split state changed (0 -> 1 or 1 -> 0), subject truncation class toggles once; if switching between two open emails (1 -> 1), update in 0ms without touching 80 rows!
                if (hadSplit !== hasSplit) {
                    listEl._pmLastHtml = null;
                    this.renderThreadList();
                    return true;
                }
                listEl.querySelectorAll('.email-row.pm-active-row').forEach(row => {
                    if (row.dataset.ck !== nextKey) {
                        row.classList.remove('pm-active-row');
                        row.classList.add('hover:bg-slate-50', 'dark:hover:bg-slate-800/50');
                        row.setAttribute('aria-selected', 'false');
                    }
                });
                if (nextKey) {
                    const nextRow = listEl.querySelector(`[data-ck="${CSS.escape(nextKey)}"]`);
                    if (nextRow) {
                        nextRow.classList.add('pm-active-row');
                        nextRow.classList.remove('hover:bg-slate-50', 'dark:hover:bg-slate-800/50');
                        nextRow.setAttribute('aria-selected', 'true');
                    } else {
                        listEl._pmLastHtml = null;
                        this.renderThreadList();
                        return true;
                    }
                }
                listEl._pmLastHtml = null;
                return true;
            },

            resetReaderScroll() {
                const rs = document.getElementById('readerScroll');
                if (rs) this.setScrollInstant(rs, 0, 0);
            },

            resetListScroll() {
                const ls = document.getElementById('threadListEl');
                if (ls) this.setScrollInstant(ls, 0, 0);
            },

            parkInlineReplyBox() {
                const inlineBoxEl = document.getElementById('inlineReplyBox');
                const parkingEl = document.getElementById('inlineReplyParking');
                if (inlineBoxEl && parkingEl && inlineBoxEl.parentElement !== parkingEl) {
                    inlineBoxEl.classList.add('hidden');
                    parkingEl.appendChild(inlineBoxEl);
                }
            },

            resetInlineReplyDOM() {
                const ed = document.getElementById('inlineReplyEditor');
                if (ed) ed.innerHTML = '';
                delete this.savedRanges['inlineReplyEditor'];
                this.activeInlineSigId = null;
                this.updateInlineSigButtonLabel();
                this.editorActiveFontSize.inlineReplyEditor = 14;
                if (this.editorActiveFontFamily) this.editorActiveFontFamily.inlineReplyEditor = 'sans';
                const inFontLbl = document.getElementById('inlineReplyEditorFontLabel');
                if (inFontLbl) inFontLbl.textContent = 'Sans Serif';
                this.setRecipientFieldValue('inlineFwdTo', '');
                this.setRecipientFieldValue('inlineFwdCc', '');
                this.setRecipientFieldValue('inlineFwdBcc', '');
                document.getElementById('inlineFwdCcRow')?.classList.add('hidden');
                document.getElementById('inlineFwdBccRow')?.classList.add('hidden');
                this.syncAddrToggleBtnStates();
                const szLbl = document.getElementById('inlineReplyEditorSizeLabel');
                if (szLbl) szLbl.textContent = '14';
                this.inlineFwdChain = null;
                const fwdBar = document.getElementById('inlineFwdChainBar');
                if (fwdBar) { fwdBar.innerHTML = ''; fwdBar.classList.add('hidden'); }
                this.inlineAtts = [];
                this.inlineFwdAtts = [];
                this.inlineRemovedAttKeys = new Set();
                this.renderInlineFwdAtts();
            },

            closeInlineReplyBox(reRender = true) {
                this.parkInlineReplyBox();
                this.inlineReplyState = { open: false, threadKey: null, msgId: null, scope: 'conv' };
                this.resetInlineReplyDOM();
                if (reRender && this.activeKey) this.renderReader();
            },

            startThreadReply(mode = 'reply', msgId = null, prefillText = '') {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                if (!t) return;
                const defaultMsg = [...(t.messages || [])].reverse().find(m => !m.isDraft) || t.messages[t.messages.length - 1] || null;
                const targetMsgObj = msgId ? (t.messages.find(m => m.id === msgId) || defaultMsg) : defaultMsg;
                const targetMsgId = targetMsgObj?.id || null;
                if (mode === 'replyAll' && !this.canReplyAllToMessage(targetMsgObj)) {
                    mode = 'reply';
                }
                if (msgId && this.collapsedMsgIds[t.compositeKey]?.has(msgId)) {
                    this.collapsedMsgIds[t.compositeKey].delete(msgId);
                }
                this.parkInlineReplyBox();
                this.resetInlineReplyDOM();
                this.inlineReplyState = {
                    open: true,
                    threadKey: t.compositeKey,
                    msgId: targetMsgId,
                    scope: msgId ? 'msg' : 'conv'
                };
                this.renderReader();
                this.setReplyMode(mode);
                const ed = document.getElementById('inlineReplyEditor');
                if (prefillText && ed) {
                    ed.innerHTML = `<p>${esc(prefillText)}</p>` + this.getSignatureBlockHtml(t.accountEmail, 'reply');
                }
                requestAnimationFrame(() => {
                    document.getElementById('inlineReplyBox')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    if (mode === 'forward') this.activateRecipientField('inlineFwdTo');
                    else ed?.focus({ preventScroll: true });
                });
            },

            syncRowReadStateDOM(ck, isUnread) {
                const listEl = document.getElementById('threadListEl');
                if (!listEl) return false;
                const row = listEl.querySelector(`[data-ck="${CSS.escape(ck)}"]`);
                if (!row) return false;

                row.setAttribute('data-unread', isUnread ? '1' : '0');
                row.classList.toggle('bg-white', isUnread);
                row.classList.toggle('dark:bg-slate-900', isUnread);
                row.classList.toggle('bg-slate-50/30', !isUnread);
                row.classList.toggle('dark:bg-slate-900/40', !isUnread);

                const dot = row.querySelector('[data-row-unread-dot="1"]') || row.querySelector('.w-2.h-2.rounded-full.bg-brand-600');
                if (dot) dot.classList.toggle('hidden', !isUnread);

                const senderEl = row.querySelector('[data-row-sender="1"]');
                if (senderEl) {
                    senderEl.classList.toggle('font-bold', isUnread);
                    senderEl.classList.toggle('text-slate-900', isUnread);
                    senderEl.classList.toggle('dark:text-white', isUnread);
                    senderEl.classList.toggle('font-medium', !isUnread);
                    senderEl.classList.toggle('text-slate-600', !isUnread);
                    senderEl.classList.toggle('dark:text-slate-300', !isUnread);
                }

                const timeEl = row.querySelector('[data-row-time="1"]') || row.querySelector('.row-time');
                if (timeEl) {
                    timeEl.classList.toggle('font-semibold', isUnread);
                    timeEl.classList.toggle('text-brand-600', isUnread);
                    timeEl.classList.toggle('dark:text-brand-400', isUnread);
                    timeEl.classList.toggle('text-slate-400', !isUnread);
                }

                const subjectEl = row.querySelector('[data-row-subject="1"]') || row.querySelector('[title]');
                if (subjectEl) {
                    subjectEl.classList.toggle('font-bold', isUnread);
                    subjectEl.classList.toggle('text-slate-950', isUnread);
                    subjectEl.classList.toggle('dark:text-white', isUnread);
                    subjectEl.classList.toggle('font-semibold', !isUnread);
                    subjectEl.classList.toggle('text-slate-800', !isUnread);
                    subjectEl.classList.toggle('dark:text-slate-100', !isUnread);
                }

                const envIcon = row.querySelector('[data-row-unread-icon="1"]');
                if (envIcon) {
                    envIcon.classList.toggle('ph-envelope-open', isUnread);
                    envIcon.classList.toggle('ph-envelope-simple', !isUnread);
                }

                listEl._pmLastHtml = null;
                return true;
            },

            applyThreadReadStateLocally(ck, isUnread, { syncBadges = true, syncDom = true, persist = true } = {}) {
                const targetUnread = Boolean(isUnread);
                const refs = new Set();

                const cachedT = this.threadCache.get(ck);
                if (cachedT) refs.add(cachedT);
                this.threads.forEach(x => { if (x?.compositeKey === ck) refs.add(x); });
                this.viewMap.forEach(arr => {
                    arr.forEach(x => { if (x?.compositeKey === ck) refs.add(x); });
                });
                if (this.meta.snoozed?.[ck]) refs.add(this.meta.snoozed[ck]);

                if (!refs.size) return false;

                let stateChanged = false;
                let accountEmail = '';
                let wasInInbox = false;
                let lastMsgId = '';

                refs.forEach(th => {
                    accountEmail = accountEmail || th.accountEmail || '';
                    if ((th.labelIds || []).includes('INBOX')) wasInInbox = true;
                    const lastM = th.messages?.[th.messages.length - 1];
                    if (lastM?.id) lastMsgId = lastM.id;

                    if (Boolean(th.unread) !== targetUnread || ((th.labelIds || []).includes('UNREAD') !== targetUnread)) {
                        stateChanged = true;
                    }
                    th.unread = targetUnread;
                    th.labelIds = targetUnread
                        ? [...new Set([...(th.labelIds || []), 'UNREAD'])]
                        : (th.labelIds || []).filter(l => l !== 'UNREAD');

                    if (Array.isArray(th.messages)) {
                        th.messages.forEach((m, idx) => {
                            if (!targetUnread) {
                                m.labelIds = (m.labelIds || []).filter(l => l !== 'UNREAD');
                            } else if (idx === th.messages.length - 1) {
                                m.labelIds = [...new Set([...(m.labelIds || []), 'UNREAD'])];
                            }
                        });
                    }
                });

                // Unify object reference across threadCache, threads, and viewMap so they never drift
                const bestRef = (cachedT?.fullLoaded ? cachedT : null) || [...refs][0];
                if (bestRef) {
                    this.threadCache.set(ck, bestRef);
                    const tIdx = this.threads.findIndex(x => x.compositeKey === ck);
                    if (tIdx >= 0) this.threads[tIdx] = bestRef;
                    this.viewMap.forEach((arr) => {
                        const vIdx = arr.findIndex(x => x.compositeKey === ck);
                        if (vIdx >= 0) arr[vIdx] = bestRef;
                    });
                }

                if (!this._optimisticReadState) this._optimisticReadState = new Map();
                this._optimisticReadState.set(ck, {
                    unread: targetUnread,
                    until: Date.now() + 15000,
                    lastMsgId
                });

                if (stateChanged && accountEmail) {
                    const acc = this.accounts.find(a => a.email === accountEmail);
                    if (acc) {
                        const inboxVk = this.getViewCacheKey(accountEmail, 'inbox', 'ALL', '');
                        if (this.completedViews.has(inboxVk) && this.viewMap.has(inboxVk)) {
                            const inboxArr = this.viewMap.get(inboxVk) || [];
                            acc.unread = inboxArr.filter(x => x.unread && (x.labelIds || []).includes('INBOX')).length;
                        } else if (wasInInbox) {
                            acc.unread = Math.max(0, (Number(acc.unread) || 0) + (targetUnread ? 1 : -1));
                        }
                    }
                    if (bestRef) {
                        (this.getThreadCustomFolderIds(bestRef) || []).forEach(fid => {
                            const cf = (this.meta.customFolders || []).find(f => f.id === fid);
                            if (cf?.serverUnreadByAcc && typeof cf.serverUnreadByAcc[accountEmail] === 'number') {
                                cf.serverUnreadByAcc[accountEmail] = Math.max(0, cf.serverUnreadByAcc[accountEmail] + (targetUnread ? 1 : -1));
                            }
                        });
                    }
                }

                if (syncDom) {
                    this.syncRowReadStateDOM(ck, targetUnread);
                }
                if (syncBadges && stateChanged) {
                    this.updateDocTitle();
                    this.renderSidebar();
                    this.renderAccountControls();
                }
                if (persist && stateChanged) {
                    this.saveQuickSnapshot(this.getViewCacheKey(), this.threads);
                    this.schedulePersistFastCache();
                }
                return stateChanged;
            },

            renderReaderLoadingSkeleton(compositeKey, placeholderMeta = null) {
                const sep = (compositeKey || '').indexOf('::');
                const accEmail = sep > 0 ? compositeKey.slice(0, sep) : '';
                const subj = placeholderMeta?.subject || 'Loading conversation…';
                const sender = placeholderMeta?.sender || accEmail || 'Fetching message';
                const snip = placeholderMeta?.snippet || 'Retrieving full message content from Gmail…';
                const headEl = document.getElementById('threadHeadEl');
                const msgsEl = document.getElementById('threadMsgsEl');
                if (headEl) {
                    headEl.innerHTML = `
                        <div class="p-3.5 sm:p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-2">
                            <span class="text-[10px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400 block">Loading Conversation</span>
                            <h1 class="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug break-words">${esc(subj)}</h1>
                            ${accEmail ? `<span class="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">${esc(accEmail)}</span>` : ''}
                        </div>
                    `;
                }
                if (msgsEl) {
                    msgsEl.innerHTML = `
                        <article class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-2xs space-y-3 animate-pulse">
                            <div class="flex items-center gap-3">
                                <div class="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0"></div>
                                <div class="space-y-1.5 flex-1 min-w-0">
                                    <div class="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">${esc(sender)}</div>
                                    <div class="h-2.5 w-1/3 rounded bg-slate-200 dark:bg-slate-800"></div>
                                </div>
                            </div>
                            <div class="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                                <div class="text-xs text-slate-500 dark:text-slate-400">${esc(snip)}</div>
                                <div class="h-3 w-5/6 rounded bg-slate-200/80 dark:bg-slate-800"></div>
                                <div class="h-3 w-2/3 rounded bg-slate-200/70 dark:bg-slate-800"></div>
                            </div>
                        </article>
                    `;
                }
                document.getElementById('smartRepliesEl').innerHTML = '';
                const convBar = document.getElementById('convActionButtonsBar');
                if (convBar) convBar.innerHTML = '';
            },

            scrollReaderToTargetMessage(ck, focusMsgId = null, applyPulse = true) {
                if (this.activeKey !== ck) return;
                const rs = document.getElementById('readerScroll');
                if (!rs) return;

                if (focusMsgId) {
                    this.hiddenMsgIds[ck]?.delete(focusMsgId);
                    this.collapsedMsgIds[ck]?.delete(focusMsgId);
                }

                const findTargetCard = () => {
                    if (focusMsgId) {
                        const exact = document.getElementById(`msgCard_${focusMsgId}`);
                        if (exact) return exact;
                    }
                    const allCards = [...rs.querySelectorAll('#threadMsgsEl > article')];
                    return allCards[allCards.length - 1] || null;
                };

                const alignCard = (smooth = false) => {
                    if (this.activeKey !== ck) return;
                    const card = findTargetCard();
                    if (!card) return;
                    const allCards = [...rs.querySelectorAll('#threadMsgsEl > article')];
                    if (!focusMsgId && allCards.length <= 1) {
                        rs.scrollTop = 0;
                    } else if (focusMsgId && allCards[0] === card) {
                        rs.scrollTop = 0;
                    } else {
                        const rsRect = rs.getBoundingClientRect();
                        const cardRect = card.getBoundingClientRect();
                        const targetTop = Math.max(0, rs.scrollTop + (cardRect.top - rsRect.top) - 12);
                        if (smooth && Math.abs(rs.scrollTop - targetTop) > 40) {
                            rs.scrollTo({ top: targetTop, left: 0, behavior: 'smooth' });
                        } else {
                            rs.scrollTop = targetTop;
                        }
                    }

                    if (applyPulse) {
                        const resolvedMid = focusMsgId || (card.id || '').replace(/^msgCard_/, '');
                        if (this._jumpHighlightTimer) clearTimeout(this._jumpHighlightTimer);
                        document.querySelectorAll('.pm-reply-jump-highlight').forEach(el => el.classList.remove('pm-reply-jump-highlight'));
                        this._activeJumpHighlight = { ck, msgId: resolvedMid, until: Date.now() + 2600 };
                        card.classList.add('pm-reply-jump-highlight');
                        this._jumpHighlightTimer = setTimeout(() => {
                            card.classList.remove('pm-reply-jump-highlight');
                            if (resolvedMid) document.getElementById(`msgCard_${resolvedMid}`)?.classList.remove('pm-reply-jump-highlight');
                            this._activeJumpHighlight = null;
                        }, 2600);
                    }
                };

                alignCard(false);
                requestAnimationFrame(() => {
                    alignCard(false);
                    setTimeout(() => {
                        if (this._pendingFocusLock && this._pendingFocusLock.ck === ck && !this._pendingFocusLock.userScrolled) {
                            alignCard(false);
                        }
                    }, 120);
                });
            },

            async openThread(compositeKey, opts = {}) {
                const openSeq = ++this._openThreadSeq || (this._openThreadSeq = 1);
                this.cancelHoverPrefetch();
                this.markUserPriorityWindow(2800);
                if (this._prewarmTimer) clearTimeout(this._prewarmTimer);
                this._prewarmGen = (this._prewarmGen || 0) + 1;

                const prevKey = this.activeKey;
                const nextReaderOnly = Boolean(opts.readerOnly);
                const searchOldestMsgId = (!opts.focusMsgId && this.searchQuery && this.searchSortBy === 'older')
                    ? ((this.threadCache.get(compositeKey) || this.threads.find(x => x.compositeKey === compositeKey))?._oldestMatchedMsgId || null)
                    : null;
                const focusMsgId = opts.focusMsgId ? String(opts.focusMsgId).trim() : searchOldestMsgId;
                const shouldHighlightFocus = Boolean(opts.highlightOnOpen || opts.focusMsgId || searchOldestMsgId);

                if (shouldHighlightFocus) {
                    this._pendingFocusLock = {
                        ck: compositeKey,
                        msgId: focusMsgId,
                        until: Date.now() + 3500,
                        userScrolled: false
                    };
                    const rs = document.getElementById('readerScroll');
                    if (rs && !rs._pmWheelBound) {
                        rs._pmWheelBound = true;
                        const markManual = () => { if (this._pendingFocusLock) this._pendingFocusLock.userScrolled = true; };
                        rs.addEventListener('wheel', markManual, { passive: true });
                        rs.addEventListener('touchmove', markManual, { passive: true });
                    }
                } else if (prevKey !== compositeKey) {
                    this._pendingFocusLock = null;
                }

                // Capture the exact visual offset of the clicked row BEFORE right-panel expansion narrows #listPane
                const rowAnchor = !nextReaderOnly ? this.captureThreadListAnchor(compositeKey) : null;
                if (rowAnchor?.wasVisible) {
                    this._lastOpenRowAnchor = rowAnchor;
                }
                if (prevKey !== compositeKey) {
                    this.closeInlineReplyBox(false);
                }
                this.activeKey = compositeKey;
                this.readerOnlyMode = nextReaderOnly;
                const wasDocked = this.minimizedThreads.includes(compositeKey);
                if (wasDocked) {
                    this.minimizedThreads = this.minimizedThreads.filter(k => k !== compositeKey);
                }
                this.hideContactHoverCardNow?.();

                const rBar = document.getElementById('readerLoadingBar');
                const snoozedT = this.meta.snoozed?.[compositeKey] || null;
                const schedT = compositeKey?.includes('::sched_')
                    ? (this.buildScheduledVirtualThreads?.('ALL') || []).find(x => x.compositeKey === compositeKey) || null
                    : null;
                const cachedT = this.threadCache.get(compositeKey);
                const listT = this.threads.find(x => x.compositeKey === compositeKey);
                let t = schedT || ((cachedT?.fullLoaded && (!listT?.fullLoaded || (cachedT.messages?.length || 0) >= (listT.messages?.length || 0)))
                    ? cachedT
                    : (listT || cachedT || snoozedT));

                // If thread is not in memory yet (e.g. clicked from Tasks right after boot or archived thread), open Reader immediately in 0ms with skeleton!
                if (!t && compositeKey && compositeKey.includes('::') && !compositeKey.includes('::sched_')) {
                    const sep = compositeKey.indexOf('::');
                    const accEmail = compositeKey.slice(0, sep);
                    const threadId = compositeKey.slice(sep + 2);
                    if (this.accounts.some(a => a.email === accEmail) && threadId) {
                        this.updateSplitPaneLayout();
                        if (wasDocked) this.renderMinimizedDock();
                        rBar?.classList.remove('hidden');
                        this.renderReaderLoadingSkeleton(compositeKey, opts.placeholderMeta || null);
                        this.resetReaderScroll();
                        this._activeUserOpenCount = (this._activeUserOpenCount || 0) + 1;
                        try {
                            t = await this.fetchThreadSummary(accEmail, threadId, 'full', Boolean(opts.forceFreshCheck));
                        } catch (_) {} finally {
                            this._activeUserOpenCount = Math.max(0, (this._activeUserOpenCount || 1) - 1);
                        }
                        if (this._openThreadSeq !== openSeq || this.activeKey !== compositeKey) return;
                    }
                }

                if (!t) {
                    rBar?.classList.add('hidden');
                    this.activeKey = null;
                    this.readerOnlyMode = false;
                    this.updateSplitPaneLayout();
                    this.toast('Could not load linked conversation.');
                    return;
                }

                t._lastOpenedAt = Date.now();
                if (focusMsgId) {
                    this.hiddenMsgIds[compositeKey]?.delete(focusMsgId);
                    this.collapsedMsgIds[compositeKey]?.delete(focusMsgId);
                }

                // Check unread state across ALL references (both listT and cachedT) so prewarmed threads never miss marking read!
                const wasUnreadAnywhere = Boolean(
                    t.unread ||
                    listT?.unread ||
                    cachedT?.unread ||
                    (t.labelIds || []).includes('UNREAD') ||
                    (listT?.labelIds || []).includes('UNREAD') ||
                    (cachedT?.labelIds || []).includes('UNREAD')
                );

                let markedReadNow = false;
                if (wasUnreadAnywhere) {
                    markedReadNow = true;
                    this.applyThreadReadStateLocally(compositeKey, false, {
                        syncBadges: true,
                        syncDom: false,
                        persist: true
                    });
                    t = this.threadCache.get(compositeKey) || t;
                    this.gmailReq(t.accountEmail, `/threads/${t.id}/modify`, {
                        method: 'POST',
                        body: JSON.stringify({ removeLabelIds: ['UNREAD'] })
                    }).then(() => {
                        const opt = this._optimisticReadState?.get(compositeKey);
                        if (opt && !opt.unread) opt.until = Date.now() + 8000;
                    }).catch(() => {});
                }

                this._suppressListAutoAnchor = true;
                try {
                    this.updateSplitPaneLayout();
                    if (!nextReaderOnly) {
                        if (this.quickTab === 'unread') {
                            this.renderThreadList();
                        } else {
                            this.updateActiveRowHighlight(prevKey, compositeKey);
                            if (markedReadNow) {
                                this.syncRowReadStateDOM(compositeKey, false);
                            }
                        }
                        this.restoreThreadListAnchor(rowAnchor, compositeKey);
                    } else if (markedReadNow) {
                        const listEl = document.getElementById('threadListEl');
                        if (listEl) listEl._pmLastHtml = null;
                    }
                } finally {
                    this._suppressListAutoAnchor = false;
                }

                if (wasDocked) this.renderMinimizedDock();
                this.renderReader();

                if (!opts.fromTaskDrawer) {
                    const linkedOpenTask = (this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === compositeKey);
                    if (linkedOpenTask) {
                        const drawerEl = document.getElementById('tasksDrawer');
                        if (drawerEl && !drawerEl.classList.contains('hidden')) {
                            this.focusTaskInDrawer?.(linkedOpenTask.id, compositeKey, { keepCurrentOpenState: true });
                        }
                    }
                }

                if (shouldHighlightFocus && (t.fullLoaded || !focusMsgId || t.messages?.some(m => m.id === focusMsgId))) {
                    this.scrollReaderToTargetMessage(compositeKey, focusMsgId, true);
                } else if (typeof opts.restoreReaderScrollTop === 'number') {
                    const rs = document.getElementById('readerScroll');
                    if (rs) {
                        rs.scrollTop = opts.restoreReaderScrollTop;
                        requestAnimationFrame(() => { rs.scrollTop = opts.restoreReaderScrollTop; });
                    }
                } else if (prevKey !== compositeKey && !opts.preserveReaderScroll) {
                    this.resetReaderScroll();
                }

                if (typeof opts.restoreListScrollTop === 'number' && !nextReaderOnly) {
                    const ls = document.getElementById('threadListEl');
                    if (ls) {
                        ls.scrollTop = opts.restoreListScrollTop;
                        requestAnimationFrame(() => { ls.scrollTop = opts.restoreListScrollTop; });
                    }
                }

                // Second-pass frame lock in case flex/avatar reflow settles on the next animation frame
                requestAnimationFrame(() => {
                    if (this.activeKey === compositeKey && !this.readerOnlyMode && typeof opts.restoreListScrollTop !== 'number') {
                        this.restoreThreadListAnchor(rowAnchor, compositeKey);
                    }
                });

                if (t.fullLoaded && t.schemaV === 2) {
                    rBar?.classList.add('hidden');
                    FastDB.set('activeThreadFull_v1', t);
                    this.schedulePersistFastCache();
                    this.saveViewState();
                    this.hydrateCompanionConversationMessages?.(t).then(stitched => {
                        if (stitched && this.activeKey === compositeKey) {
                            this.renderReaderPreservingComposer();
                            this.renderThreadList();
                        }
                    }).catch(() => {});
                    if (this.currentFolder !== 'snoozed' && this.currentFolder !== 'scheduled' && !t.snoozedUntil && !t._isScheduled && (opts.forceFreshCheck || (Date.now() - (t._fullVerifiedAt || 0) > 25000))) {
                        this.verifyAndRefreshOpenThreadIfChanged(compositeKey).catch(() => {});
                    }
                    return;
                }

                this.saveViewState();
                if (this.currentFolder !== 'snoozed' && this.currentFolder !== 'scheduled' && !t.snoozedUntil && !t._isScheduled) {
                    rBar?.classList.remove('hidden');
                    this._activeUserOpenCount = (this._activeUserOpenCount || 0) + 1;
                    try {
                        const full = await this.fetchThreadSummary(t.accountEmail, t.id, 'full', Boolean(opts.forceFreshCheck), t.historyId || '');
                        if (this._openThreadSeq !== openSeq) return;
                        if (full) {
                            full.unread = false;
                            full.labelIds = (full.labelIds || []).filter(l => l !== 'UNREAD');
                            full._lastOpenedAt = Date.now();
                            this.replaceThreadEverywhere(full);
                            this.hydrateCompanionConversationMessages?.(full).then(stitched => {
                                if (stitched && this.activeKey === compositeKey) {
                                    this.renderReaderPreservingComposer();
                                    this.renderThreadList();
                                }
                            }).catch(() => {});
                            this.applyThreadReadStateLocally(compositeKey, false, { syncBadges: false, syncDom: !this.readerOnlyMode, persist: true });
                            FastDB.set('activeThreadFull_v1', full);
                            if (this.activeKey === compositeKey) {
                                if (focusMsgId) {
                                    this.hiddenMsgIds[compositeKey]?.delete(focusMsgId);
                                    this.collapsedMsgIds[compositeKey]?.delete(focusMsgId);
                                }
                                const rs = document.getElementById('readerScroll');
                                const currentScroll = rs?.scrollTop || 0;
                                const targetScroll = typeof opts.restoreReaderScrollTop === 'number'
                                    ? opts.restoreReaderScrollTop
                                    : currentScroll;
                                const userAlreadyScrolled = targetScroll > 40;
                                this.renderReader();
                                if (shouldHighlightFocus) {
                                    this.scrollReaderToTargetMessage(compositeKey, focusMsgId, true);
                                } else if (typeof opts.restoreReaderScrollTop === 'number' || userAlreadyScrolled) {
                                    if (rs) {
                                        rs.scrollTop = targetScroll;
                                        requestAnimationFrame(() => { rs.scrollTop = targetScroll; });
                                    }
                                } else if (!this.inlineReplyState.open) {
                                    this.resetReaderScroll();
                                }
                                if (this.inlineReplyState.open && this.inlineReplyState.threadKey === compositeKey && this.replyMode === 'forward') {
                                    this.setReplyMode('forward');
                                }
                                this.saveViewState();
                            }
                        }
                    } catch (_) {} finally {
                        this._activeUserOpenCount = Math.max(0, (this._activeUserOpenCount || 1) - 1);
                        if (this.activeKey === compositeKey) rBar?.classList.add('hidden');
                    }
                }
            },

            minimizeActiveThread() {
                if (!this.activeKey) return;
                const minimizingKey = this.activeKey;
                const minThread = this.threadCache.get(minimizingKey) || this.threads.find(x => x.compositeKey === minimizingKey);
                if (minThread && minThread.hasAttachment && !minThread.fullLoaded && !minThread._isScheduled) {
                    this.fetchThreadSummary(minThread.accountEmail, minThread.id, 'full').then(() => {
                        if (this.minimizedThreads.includes(minimizingKey)) this.renderMinimizedDock();
                    }).catch(() => {});
                }
                const rowAnchor = this.captureThreadListAnchor(minimizingKey) || this.captureThreadListAnchor() || (this._lastOpenRowAnchor?.ck === minimizingKey ? this._lastOpenRowAnchor : null);
                this.closeInlineReplyBox(false);
                if (!this.minimizedThreads.includes(minimizingKey)) {
                    this.minimizedThreads.push(minimizingKey);
                }
                this.activeKey = null;
                this.readerOnlyMode = false;
                FastDB.set('activeThreadFull_v1', null);
                this.resetReaderScroll();
                this._suppressListAutoAnchor = true;
                try {
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                    if (rowAnchor) this.restoreThreadListAnchor(rowAnchor);
                } finally {
                    this._suppressListAutoAnchor = false;
                }
                this.renderMinimizedDock();
                this.saveViewState();
            },

            closeActiveThread() {
                if (!this.activeKey) return;
                const closingKey = this.activeKey;
                const rowAnchor = this.captureThreadListAnchor(closingKey) || this.captureThreadListAnchor() || (this._lastOpenRowAnchor?.ck === closingKey ? this._lastOpenRowAnchor : null);
                this.closeInlineReplyBox(false);
                this.minimizedThreads = this.minimizedThreads.filter(k => k !== closingKey);
                this.activeKey = null;
                this.readerOnlyMode = false;
                FastDB.set('activeThreadFull_v1', null);
                this.resetReaderScroll();
                this._suppressListAutoAnchor = true;
                try {
                    this.updateSplitPaneLayout();
                    this.renderThreadList();
                    if (rowAnchor) this.restoreThreadListAnchor(rowAnchor);
                } finally {
                    this._suppressListAutoAnchor = false;
                }
                this.renderMinimizedDock();
                this.saveViewState();
            },

            restoreMinimizedThread(ck) {
                this.openThread(ck);
            },

            removeMinimizedThread(ck) {
                this.minimizedThreads = this.minimizedThreads.filter(k => k !== ck);
                this.renderMinimizedDock();
            },

            syncAddrToggleBtnStates() {
                const pairs = [
                    ['compCcRow', 'compToggleCcBtn'],
                    ['compBccRow', 'compToggleBccBtn'],
                    ['inlineFwdCcRow', 'inlineFwdToggleCcBtn'],
                    ['inlineFwdBccRow', 'inlineFwdToggleBccBtn']
                ];
                pairs.forEach(([rowId, btnId]) => {
                    const row = document.getElementById(rowId);
                    const btn = document.getElementById(btnId);
                    if (!row || !btn) return;
                    const open = !row.classList.contains('hidden');
                    btn.className = open
                        ? 'px-1.5 py-0.5 rounded text-[11px] bg-brand-600 text-white font-semibold'
                        : 'px-1.5 py-0.5 rounded text-[11px] text-slate-500 dark:text-slate-300 hover:text-brand-600 font-medium';
                });
            },

            toggleComposeAddrRow(kind) {
                const isCc = kind === 'cc';
                const row = document.getElementById(isCc ? 'compCcRow' : 'compBccRow');
                if (!row) return;
                const willShow = row.classList.contains('hidden');
                row.classList.toggle('hidden', !willShow);
                this.syncAddrToggleBtnStates();
                if (willShow) {
                    setTimeout(() => this.activateRecipientField(isCc ? 'compCc' : 'compBcc'), 20);
                }
            },

            toggleInlineFwdAddrRow(kind) {
                const isCc = kind === 'cc';
                const row = document.getElementById(isCc ? 'inlineFwdCcRow' : 'inlineFwdBccRow');
                if (!row) return;
                const willShow = row.classList.contains('hidden');
                row.classList.toggle('hidden', !willShow);
                this.syncAddrToggleBtnStates();
                if (willShow) {
                    setTimeout(() => this.activateRecipientField(isCc ? 'inlineFwdCc' : 'inlineFwdBcc'), 20);
                }
            },

            resetComposeDOM() {
                delete this.savedRanges['composeEditor'];
                this.clearSelectedImage();
                this.hideMediaBubble();
                this.setRecipientFieldValue('compTo', '');
                this.setRecipientFieldValue('compCc', '');
                this.setRecipientFieldValue('compBcc', '');
                document.getElementById('compCcRow')?.classList.add('hidden');
                document.getElementById('compBccRow')?.classList.add('hidden');
                this.syncAddrToggleBtnStates();
                const subEl = document.getElementById('compSubject');
                if (subEl) subEl.value = '';
                const ed = document.getElementById('composeEditor');
                if (ed) ed.innerHTML = '';
                this.editorActiveFontSize.composeEditor = 14;
                if (this.editorActiveFontFamily) this.editorActiveFontFamily.composeEditor = 'sans';
                const compSzLbl = document.getElementById('composeEditorSizeLabel');
                if (compSzLbl) compSzLbl.textContent = '14';
                const compFontLbl = document.getElementById('composeEditorFontLabel');
                if (compFontLbl) compFontLbl.textContent = 'Sans Serif';
                const attEl = document.getElementById('compAttList');
                if (attEl) attEl.innerHTML = '';
                this.composeAtts = [];
                this.composeRemovedAttKeys = new Set();
                this.composeReplyMeta = {};
                this.composeFwdChain = null;
                const cFwdBar = document.getElementById('compFwdChainBar');
                if (cFwdBar) { cFwdBar.innerHTML = ''; cFwdBar.classList.add('hidden'); }
                this.activeComposeSigId = null;
            },

            purgeComposeSessionsForThread(ck, threadId = null) {
                if (!ck && !threadId) return;
                const matchesThread = (meta) => Boolean(
                    (ck && meta?.compositeKey === ck) ||
                    (threadId && meta?.threadId === threadId)
                );
                if (matchesThread(this.composeReplyMeta)) {
                    this.closeCompose();
                }
                const matchingIds = this.composeSessions
                    .filter(s => matchesThread(s.replyMeta))
                    .map(s => s.id);
                if (matchingIds.length) {
                    this.composeSessions = this.composeSessions.filter(s => !matchingIds.includes(s.id));
                    this.minimizedComposes = this.minimizedComposes.filter(id => !matchingIds.includes(id));
                    if (this.activeComposeId && matchingIds.includes(this.activeComposeId)) {
                        this.activeComposeId = null;
                        this.resetComposeDOM();
                        document.getElementById('composeModal')?.classList.add('hidden');
                    }
                    this.syncComposeModalLayout();
                    this.renderMinimizedDock();
                }
            },

            syncActiveComposeSessionFromDOM() {
                if (!this.activeComposeId) return null;
                const modal = document.getElementById('composeModal');
                if (!modal || modal.classList.contains('hidden')) return null;
                const sess = this.composeSessions.find(s => s.id === this.activeComposeId);
                if (!sess) return null;
                sess.fromEmail = document.getElementById('compFrom')?.value || sess.fromEmail || this.accounts[0]?.email || '';
                sess.to = this.getRecipientFieldValue('compTo');
                sess.cc = this.getRecipientFieldValue('compCc');
                sess.bcc = this.getRecipientFieldValue('compBcc');
                sess.subject = document.getElementById('compSubject')?.value || '';
                sess.bodyHtml = document.getElementById('composeEditor')?.innerHTML || '<p><br></p>';
                sess.sigId = this.activeComposeSigId;
                sess.attachments = [...this.composeAtts];
                sess.removedAttKeys = [...(this.composeRemovedAttKeys || [])];
                sess.replyMeta = { ...this.composeReplyMeta };
                sess.fwdChain = this.composeFwdChain ? {
                    threadKey: this.composeFwdChain.threadKey,
                    items: this.composeFwdChain.items.map(it => ({ ...it })),
                    removedIds: [...this.composeFwdChain.removedIds],
                    cachedHtml: { ...this.composeFwdChain.cachedHtml }
                } : null;
                return sess;
            },

            loadComposeSessionIntoDOM(sess, focusBody = false) {
                if (!sess) return;
                delete this.savedRanges['composeEditor'];
                this.clearSelectedImage();
                this.hideMediaBubble();

                const modal = document.getElementById('composeModal');
                modal.classList.remove('hidden');
                document.getElementById('composeBodyWrap').classList.remove('hidden');

                const fromSel = document.getElementById('compFrom');
                const defaultFrom = sess.fromEmail || (this.accountScope !== 'ALL' ? this.accountScope : this.accounts[0]?.email);
                fromSel.innerHTML = this.accounts.map(a => `<option value="${esc(a.email)}" ${a.email === defaultFrom ? 'selected' : ''}>${esc(a.email)}</option>`).join('');

                this.setRecipientFieldValue('compTo', sess.to || '');
                this.setRecipientFieldValue('compCc', sess.cc || '');
                this.setRecipientFieldValue('compBcc', sess.bcc || '');
                document.getElementById('compCcRow')?.classList.toggle('hidden', !Boolean(sess.cc && String(sess.cc).trim()));
                document.getElementById('compBccRow')?.classList.toggle('hidden', !Boolean(sess.bcc && String(sess.bcc).trim()));
                this.syncAddrToggleBtnStates();
                document.getElementById('compSubject').value = sess.subject || '';
                this.composeAtts = sess.attachments ? [...sess.attachments] : [];
                this.composeRemovedAttKeys = new Set(sess.removedAttKeys || []);
                this.composeReplyMeta = { ...(sess.replyMeta || {}) };
                this.composeFwdChain = sess.fwdChain ? {
                    threadKey: sess.fwdChain.threadKey,
                    items: (sess.fwdChain.items || []).map(it => ({ ...it })),
                    removedIds: new Set(sess.fwdChain.removedIds || []),
                    cachedHtml: { ...(sess.fwdChain.cachedHtml || {}) }
                } : null;
                this.activeComposeSigId = sess.sigId ?? null;

                const ed = document.getElementById('composeEditor');
                ed.innerHTML = sess.bodyHtml ?? `<p><br></p>${this.getSignatureBlockHtml(fromSel.value, 'new')}`;
                const existingSigEl = ed.querySelector('[data-pm-sig]');
                if (existingSigEl?.dataset?.sigId) {
                    this.activeComposeSigId = existingSigEl.dataset.sigId;
                }
                this.updateComposeSigButtonLabel();
                this.updateComposeTitle();
                this.renderSnippetBars?.();
                this.renderCompAtts();
                this.renderForwardChainBar('composeEditor');
                this.syncComposeModalLayout();
                this.renderMinimizedDock();
                const csa = document.getElementById('composeScrollArea');
                if (csa) csa.scrollTop = 0;
                setTimeout(() => {
                    if (focusBody) {
                        ed?.focus();
                    } else if ((this.recipChips.compTo?.length || 0) === 0) {
                        this.activateRecipientField('compTo');
                    }
                }, 40);
            },

            syncComposeModalLayout() {
                const modal = document.getElementById('composeModal');
                if (!modal) return;
                const isHidden = modal.classList.contains('hidden');
                const hasSidePills = (this.minimizedComposes.length + this.minimizedThreads.length) > 0;
                if (this.composeMaximized) {
                    modal.className = `${isHidden ? 'hidden ' : ''}pm-compose-maximized pointer-events-auto fixed inset-x-2 sm:inset-x-6 top-[3.75rem] bottom-2.5 sm:bottom-3.5 z-[75] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col min-h-0 overflow-hidden transition-all duration-200`;
                    document.getElementById('composeBodyWrap').className = 'flex-1 min-h-0 flex flex-col overflow-hidden';
                } else {
                    const widthCls = hasSidePills
                        ? 'w-full sm:w-[min(565px,calc(100vw-16.5rem))]'
                        : 'w-full sm:w-[590px]';
                    modal.className = `${isHidden ? 'hidden ' : ''}pm-compose-docked pointer-events-auto ${widthCls} max-w-full max-h-[calc(100dvh-3.75rem)] shrink-0 bg-white dark:bg-slate-900 rounded-t-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col min-h-0 overflow-hidden transition-all duration-200`;
                    document.getElementById('composeBodyWrap').className = 'flex-1 min-h-0 flex flex-col overflow-hidden';
                }
            },

            minimizeComposeToDock() {
                const modal = document.getElementById('composeModal');
                if (!this.activeComposeId || !modal || modal.classList.contains('hidden')) return;
                this.syncActiveComposeSessionFromDOM();
                if (!this.minimizedComposes.includes(this.activeComposeId)) {
                    this.minimizedComposes.push(this.activeComposeId);
                }
                this.activeComposeId = null;
                this.composeMaximized = false;
                this.clearSelectedImage();
                this.hideMediaBubble();
                document.getElementById('acDropdown')?.classList.add('hidden');
                modal.classList.add('hidden');
                this.syncComposeModalLayout();
                this.renderMinimizedDock();
            },

            restoreComposeSession(sessionId) {
                const targetSess = this.composeSessions.find(s => s.id === sessionId);
                if (!targetSess) return;
                const modal = document.getElementById('composeModal');
                const isCurrentlyOpen = this.activeComposeId && modal && !modal.classList.contains('hidden');

                // If another compose is open right now, auto-minimize it so both stay preserved side-by-side!
                if (isCurrentlyOpen && this.activeComposeId !== sessionId) {
                    this.syncActiveComposeSessionFromDOM();
                    if (!this.minimizedComposes.includes(this.activeComposeId)) {
                        this.minimizedComposes.push(this.activeComposeId);
                    }
                }

                this.minimizedComposes = this.minimizedComposes.filter(id => id !== sessionId);
                this.activeComposeId = sessionId;
                this.loadComposeSessionIntoDOM(targetSess, Boolean(targetSess.to));
            },

            closeMinimizedCompose(sessionId) {
                this.composeSessions = this.composeSessions.filter(s => s.id !== sessionId);
                this.minimizedComposes = this.minimizedComposes.filter(id => id !== sessionId);
                this.syncComposeModalLayout();
                this.renderMinimizedDock();
            },

            setMaximizeCompose(flag) {
                this.composeMaximized = Boolean(flag);
                this.syncComposeModalLayout();
            },

            toggleMaximizeCompose() {
                this.setMaximizeCompose(!this.composeMaximized);
            },

            clearComposeSubject() {
                const subEl = document.getElementById('compSubject');
                if (!subEl) return;
                subEl.value = '';
                this.updateComposeTitle();
                subEl.focus();
            },

            focusComposeBodyStart() {
                const ed = document.getElementById('composeEditor');
                if (!ed) return;
                const range = this.ensureEditableBodyRange(ed);
                const sel = window.getSelection();
                if (range && sel) {
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
                ed.focus();
            },

            updateComposeTitle() {
                const sub = document.getElementById('compSubject')?.value?.trim();
                document.getElementById('compSubjectClearBtn')?.classList.toggle('hidden', !Boolean(sub));
                const isEditingExistingDraft = Boolean(this.composeReplyMeta?.draftId || this.composeReplyMeta?.draftMessageId);
                const prefix = isEditingExistingDraft ? 'Editing Draft' : 'New Message';
                document.getElementById('composeHeaderTitle').innerHTML = `<i class="ph-bold ph-pencil-simple text-brand-400"></i> ${esc(sub ? (isEditingExistingDraft ? `Draft: ${sub}` : sub) : prefix)}`;
                const saveLbl = document.getElementById('compSaveDraftLabel');
                if (saveLbl) saveLbl.textContent = isEditingExistingDraft ? 'Update Draft' : 'Save Draft';
                const discLbl = document.getElementById('compDiscardLabel');
                if (discLbl) discLbl.textContent = isEditingExistingDraft ? 'Discard Draft' : 'Discard';
                this.syncActiveComposeSessionFromDOM();
            },

            renderMinimizedDock() {
                const dock = document.getElementById('minimizedDock');
                if (!dock) return;
                const pills = [];

                this.minimizedComposes.forEach((cid, idx) => {
                    const sess = this.composeSessions.find(s => s.id === cid);
                    if (!sess) return;
                    if (this.accountScope && this.accountScope !== 'ALL' && sess.fromEmail && sess.fromEmail.toLowerCase() !== this.accountScope.toLowerCase()) return;
                    const sub = (sess.subject || '').trim() || `New Message${this.minimizedComposes.length > 1 ? ` (${idx + 1})` : ''}`;
                    const toHint = (sess.to || '').replace(/"/g, '').split(',')[0].trim();
                    pills.push(`
                        <div class="pointer-events-auto w-56 sm:w-60 rounded-t-xl bg-slate-900 dark:bg-neutral-900 text-white shadow-2xl border border-slate-700 dark:border-emerald-500/45 px-3 py-2 flex items-center justify-between gap-1.5 text-xs transition-transform hover:-translate-y-0.5">
                            <button type="button" onclick="app.restoreComposeSession('${esc(cid)}')" class="flex flex-col min-w-0 flex-1 text-left" title="Click to expand: ${esc(sub)}${toHint ? ` (To: ${toHint})` : ''}">
                                <span class="flex items-center gap-1.5 font-semibold truncate w-full">
                                    <i class="ph-bold ph-pencil-simple text-emerald-400 shrink-0"></i>
                                    <span class="truncate">${esc(sub)}</span>
                                </span>
                                ${toHint ? `<span class="text-[10px] text-slate-400 truncate pl-4">To: ${esc(toHint)}</span>` : ''}
                            </button>
                            <div class="flex items-center gap-0.5 shrink-0">
                                <button type="button" onclick="app.restoreComposeSession('${esc(cid)}')" class="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white" title="Expand compose"><i class="ph-bold ph-arrows-out-simple text-[11px]"></i></button>
                                <button type="button" onclick="app.closeMinimizedCompose('${esc(cid)}')" class="p-1 rounded hover:bg-rose-600 text-slate-300 hover:text-white" title="Close draft"><i class="ph-bold ph-x text-[11px]"></i></button>
                            </div>
                        </div>
                    `);
                });

                const isGenuineDockAtt = (att) => Boolean(att && !att.usedInline && !(/^noname(\..*)?$/i.test(String(att.name || '').trim()) && String(att.mimeType || '').toLowerCase().startsWith('image/')));
                this.minimizedThreads.forEach(ck => {
                    if (this.accountScope && this.accountScope !== 'ALL' && !ck.startsWith(`${this.accountScope}::`)) return;
                    const t = this.threadCache.get(ck)
                        || this.threads.find(x => x.compositeKey === ck)
                        || this.meta.snoozed?.[ck]
                        || (ck.includes('::sched_') ? (this.buildScheduledVirtualThreads?.('ALL') || []).find(x => x.compositeKey === ck) : null);
                    if (!t) return;
                    if (t.hasAttachment && !t.fullLoaded && !t._isScheduled && !t._dockHydrating) {
                        t._dockHydrating = true;
                        this.fetchThreadSummary(t.accountEmail, t.id, 'full').then(() => {
                            t._dockHydrating = false;
                            if (this.minimizedThreads.includes(ck)) this.renderMinimizedDock();
                        }).catch(() => { t._dockHydrating = false; });
                    }
                    const dockAtts = [];
                    (t.messages || []).forEach(m => {
                        (m.attachments || []).forEach((att, aIdx) => {
                            if (isGenuineDockAtt(att)) dockAtts.push({ att, msgId: m.id, aIdx });
                        });
                    });
                    const dockAttsHtml = dockAtts.length ? `
                        <div class="mt-1.5 pt-1.5 border-t border-slate-200/80 dark:border-slate-700/80 max-h-36 overflow-y-auto space-y-1 pr-0.5">
                            ${dockAtts.map(({ att, msgId, aIdx }) => {
                                const fIcon = this.getAttachmentIconMeta(att.name, att.mimeType);
                                const thumbOrIcon = att.previewUrl
                                    ? `<img src="${att.previewUrl}" alt="" class="w-4 h-4 rounded object-cover shrink-0 border border-black/10 dark:border-white/15">`
                                    : `<span class="w-4 h-4 rounded ${fIcon.bg} inline-flex items-center justify-center shrink-0"><i class="ph-bold ${fIcon.icon} ${fIcon.color} text-[10px]"></i></span>`;
                                return `
                                <div onclick="event.stopPropagation();app.viewAttachment('${esc(ck)}','${esc(msgId)}',${aIdx})" title="${esc(att.name)}${att.size ? ` (${esc(att.size)})` : ''} — Click to preview" class="pm-mini-att-chip flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 text-[10.5px] cursor-pointer">
                                    <div class="flex items-center gap-1.5 min-w-0">
                                        ${thumbOrIcon}
                                        <span class="font-semibold text-slate-700 dark:text-slate-100 truncate">${esc(att.name)}</span>
                                    </div>
                                    <div class="flex items-center gap-0.5 shrink-0" onclick="event.stopPropagation()">
                                        <button type="button" onclick="app.viewAttachment('${esc(ck)}','${esc(msgId)}',${aIdx})" class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[9.5px] inline-flex items-center gap-0.5" title="Show ${esc(att.name)}"><i class="ph-bold ph-eye text-[10px]"></i><span>Show</span></button>
                                        <button type="button" onclick="app.downloadAttachment('${esc(ck)}','${esc(msgId)}',${aIdx})" class="w-4 h-4 rounded hover:bg-brand-600 hover:text-white text-slate-500 dark:text-slate-300 inline-flex items-center justify-center" title="Download ${esc(att.name)}"><i class="ph-bold ph-download-simple text-[10px]"></i></button>
                                    </div>
                                </div>`;
                            }).join('')}
                        </div>
                    ` : '';
                    pills.push(`
                        <div class="pointer-events-auto ${dockAtts.length ? 'w-64 sm:w-72' : 'w-56 sm:w-60'} rounded-t-xl bg-white dark:bg-slate-900 text-slate-800 dark:text-white shadow-xl border border-slate-300 dark:border-slate-700 px-3 py-2 flex flex-col text-xs">
                            <div class="flex items-center justify-between gap-2">
                                <button type="button" onclick="app.restoreMinimizedThread('${esc(ck)}')" class="flex items-center gap-1.5 truncate flex-1 text-left font-semibold" title="${esc(t.subject)}">
                                    <i class="ph-bold ph-envelope-open text-brand-600 dark:text-brand-400 shrink-0"></i>
                                    <span class="truncate">${esc(t.subject)}</span>
                                    ${dockAtts.length ? `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-slate-100 dark:bg-slate-800 text-[9.5px] text-slate-500 dark:text-slate-300 shrink-0" title="${dockAtts.length} attached file(s)"><i class="ph-bold ph-paperclip text-[9px]"></i>${dockAtts.length}</span>` : ''}
                                </button>
                                <button type="button" onclick="app.removeMinimizedThread('${esc(ck)}')" class="p-0.5 rounded text-slate-400 hover:bg-rose-600 hover:text-white shrink-0" title="Close message"><i class="ph-bold ph-x"></i></button>
                            </div>
                            ${dockAttsHtml}
                        </div>
                    `);
                });

                dock.innerHTML = pills.join('');
                this.syncComposeModalLayout();
            },

            toggleCollapseMsgCard(ck, msgId) {
                const set = this.collapsedMsgIds[ck] || new Set();
                if (set.has(msgId)) {
                    set.delete(msgId);
                } else {
                    set.add(msgId);
                    if (this.inlineReplyState.open && this.inlineReplyState.scope === 'msg' && this.inlineReplyState.msgId === msgId) {
                        this.closeInlineReplyBox(false);
                    }
                }
                this.collapsedMsgIds[ck] = set;
                this.renderReader();
            },

            closeMsgCard(ck, msgId) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                const set = this.hiddenMsgIds[ck] || new Set();
                set.add(msgId);
                this.hiddenMsgIds[ck] = set;
                if (set.size >= t.messages.length) {
                    this.hiddenMsgIds[ck] = new Set();
                    this.closeActiveThread();
                    return;
                }
                this.renderReader();
            },

            restoreHiddenMsgCards(ck) {
                this.hiddenMsgIds[ck] = new Set();
                this.renderReader();
            },

            expandCollapseAllMsgs(ck, collapse) {
                const t = this.threads.find(x => x.compositeKey === ck) || this.threadCache.get(ck);
                if (!t) return;
                this.collapsedMsgIds[ck] = collapse ? new Set(t.messages.map(m => m.id)) : new Set();
                this.renderReader();
            },

            resolveContactDetails(email, fallbackName = '') {
                const em = String(email || '').trim().toLowerCase();
                const saved = (this.meta.contacts || []).find(c => c.email?.toLowerCase().trim() === em);
                const harv = this.harvestedContacts.get(em);
                const acc = this.accounts.find(a => a.email.toLowerCase() === em);
                const cleanFallback = (fallbackName || '').replace(/^["']|["']$/g, '').trim();
                const displayName = saved?.name || (cleanFallback && cleanFallback.toLowerCase() !== em ? cleanFallback : '') || harv?.name || acc?.displayName || em.split('@')[0] || 'Contact';
                return {
                    name: displayName,
                    email: em,
                    company: saved?.company || harv?.company || '',
                    phone: saved?.phone || harv?.phone || '',
                    groups: saved?.groups || [],
                    saved: Boolean(saved),
                    savedId: saved?.id || null,
                    photoURL: this.getPhotoForEmail(em)
                };
            },

            toggleMsgRecipExpand(btnEl) {
                const wrap = btnEl?.closest?.('.pm-recip-collapse-wrap');
                if (!wrap) return;
                const expanded = wrap.classList.toggle('pm-recip-expanded');
                const hiddenItems = wrap.querySelectorAll('.pm-recip-extra');
                hiddenItems.forEach(el => el.classList.toggle('hidden', !expanded));
                const moreCnt = btnEl.getAttribute('data-more-cnt') || '';
                btnEl.textContent = expanded ? 'Show less' : `+${moreCnt} more`;
            },

            toggleMsgAttsExpand(btnEl) {
                const wrap = btnEl?.closest?.('.pm-atts-strip-wrap');
                if (!wrap) return;
                const expanded = wrap.classList.toggle('pm-atts-expanded');
                wrap.querySelectorAll('.pm-att-extra').forEach(el => el.classList.toggle('hidden', !expanded));
                const moreCnt = btnEl.getAttribute('data-more-cnt') || '';
                btnEl.textContent = expanded ? 'Show less' : `+${moreCnt} more`;
            },

            renderRecipientRowHtml(label, rawHeader) {
                const raw = String(rawHeader || '').trim();
                if (!raw) return '';
                const parsed = extractEmailsFromHeader(raw);
                if (!parsed.length) {
                    return `<div class="flex items-baseline gap-1.5 text-[11px] leading-tight"><span class="w-7 font-semibold uppercase text-[9.5px] tracking-wider text-slate-400 dark:text-slate-500 shrink-0">${esc(label)}:</span><span class="text-slate-600 dark:text-slate-300 break-words">${esc(raw)}</span></div>`;
                }
                const chipsHtml = parsed.map((rec) => {
                    const info = this.resolveContactDetails(rec.email, rec.name);
                    const hasDistinctName = info.name && info.name.toLowerCase() !== info.email.toLowerCase();
                    const tickHtml = info.saved ? '<i class="ph-fill ph-check-circle text-emerald-500 text-[10px] shrink-0"></i>' : '';
                    const displayLabel = hasDistinctName ? info.name : info.email;
                    const subEmail = (hasDistinctName && parsed.length <= 2)
                        ? `<span class="text-slate-400 dark:text-slate-400 text-[10.5px] break-all">&lt;${esc(info.email)}&gt;</span>`
                        : '';
                    return `<span data-contact-email="${esc(info.email)}" data-contact-name="${esc(info.name)}" onclick="event.stopPropagation()" class="pm-reader-recip-pill inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded bg-slate-100/90 hover:bg-brand-50 dark:bg-slate-800/85 dark:hover:bg-brand-500/20 border border-slate-200/75 dark:border-slate-700/75 text-[11px] leading-snug text-slate-700 dark:text-slate-200 hover:text-brand-700 dark:hover:text-brand-300 transition-colors cursor-pointer max-w-full"><span class="font-medium break-words">${esc(displayLabel)}</span>${tickHtml}${subEmail}</span>`;
                }).join('');
                return `<div class="flex items-start gap-1.5 text-[11px] leading-tight"><span class="w-7 pt-0.5 font-semibold uppercase text-[9.5px] tracking-wider text-slate-400 dark:text-slate-500 shrink-0">${esc(label)}:</span><div class="flex-1 min-w-0 flex flex-wrap items-center gap-1">${chipsHtml}</div></div>`;
            },

            showContactHoverCard(anchorEl, email, fallbackName = '') {
                const em = String(email || '').trim().toLowerCase();
                if (!em || !em.includes('@') || !anchorEl) return;
                const card = document.getElementById('contactHoverCard');
                if (!card) return;

                if (this._chHideTimer) { clearTimeout(this._chHideTimer); this._chHideTimer = null; }
                const info = this.resolveContactDetails(em, fallbackName);
                const grpBadges = (info.groups || []).map(gid => {
                    const g = (this.meta.contactGroups || []).find(x => x.id === gid);
                    return g ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold">${esc(g.name)}</span>` : '';
                }).join('');

                card.innerHTML = `
                    <div class="flex items-start gap-2.5">
                        ${renderAvatar(info.photoURL, info.name, info.email, PALETTE[info.email.charCodeAt(0) % PALETTE.length], 'w-8 h-8', 'rounded-full')}
                        <div class="min-w-0 flex-1 space-y-1">
                            <div class="flex flex-wrap items-center gap-1">
                                <span class="font-bold text-sm text-slate-900 dark:text-white break-words">${esc(info.name)}</span>
                                ${info.saved ? '<i class="ph-fill ph-check-circle text-emerald-500 text-xs shrink-0"></i>' : ''}
                            </div>
                            <div class="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-lg px-2.5 py-1">
                                <span class="font-sans text-xs font-medium text-brand-600 dark:text-brand-400 break-all select-all flex-1">${esc(info.email)}</span>
                                <button type="button" onclick="app.copyContactEmail('${esc(info.email)}')" class="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 hover:text-brand-600 shrink-0" title="Copy full email address">
                                    <i class="ph-bold ph-copy text-xs"></i>
                                </button>
                            </div>
                            ${(info.company || info.phone) ? `<div class="text-[11px] text-slate-500 dark:text-slate-400 break-words">${esc([info.company, info.phone].filter(Boolean).join(' • '))}</div>` : ''}
                            ${grpBadges ? `<div class="flex flex-wrap gap-1 pt-0.5">${grpBadges}</div>` : ''}
                        </div>
                    </div>
                    <div class="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1.5">
                        <button type="button" onclick="app.hideContactHoverCardNow();app.useContactInComposer('${esc(info.email)}','${esc(info.name)}')" class="flex-1 py-1.5 px-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold flex items-center justify-center gap-1.5">
                            <i class="ph-bold ph-paper-plane-tilt"></i><span>Send mail</span>
                        </button>
                        <button type="button" onclick="app.quickSaveSenderContact('${esc(info.name)}','${esc(info.email)}');app.showContactHoverCard(app._chAnchorEl,'${esc(info.email)}','${esc(info.name)}')" class="py-1.5 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold">
                            ${info.saved ? 'Edit Contact' : '+ Contact'}
                        </button>
                        <button type="button" onclick="app.searchContactMail('${esc(info.email)}')" class="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300" title="Search emails with ${esc(info.email)}">
                            <i class="ph-bold ph-magnifying-glass text-sm"></i>
                        </button>
                    </div>
                `;

                this._chAnchorEl = anchorEl;
                card.classList.remove('hidden');
                const rect = anchorEl.getBoundingClientRect();
                const cardW = card.offsetWidth || 320;
                const cardH = card.offsetHeight || 150;
                let left = Math.max(12, Math.min(rect.left, window.innerWidth - cardW - 12));
                let top = rect.bottom + 6;
                if (top + cardH > window.innerHeight - 12 && rect.top > cardH + 16) {
                    top = rect.top - cardH - 6;
                }
                card.style.left = `${left}px`;
                card.style.top = `${Math.max(12, top)}px`;
            },

            scheduleHideContactHoverCard(delay = 200) {
                if (this._chShowTimer) { clearTimeout(this._chShowTimer); this._chShowTimer = null; }
                if (this._chHideTimer) clearTimeout(this._chHideTimer);
                this._chHideTimer = setTimeout(() => {
                    document.getElementById('contactHoverCard')?.classList.add('hidden');
                }, delay);
            },

            hideContactHoverCardNow() {
                if (this._chShowTimer) { clearTimeout(this._chShowTimer); this._chShowTimer = null; }
                if (this._chHideTimer) { clearTimeout(this._chHideTimer); this._chHideTimer = null; }
                document.getElementById('contactHoverCard')?.classList.add('hidden');
            },

            copyContactEmail(email) {
                navigator.clipboard?.writeText(email);
                this.toast(`Copied ${email}`);
            },

            searchContactMail(email) {
                this.hideContactHoverCardNow();
                const q = `from:${email} OR to:${email}`;
                document.getElementById('searchInput').value = q;
                this.searchQuery = q;
                this.activeSearchAccounts = this.getDefaultActiveSearchAccounts();
                this.activeKey = null;
                document.getElementById('clearSearchBtn')?.classList.remove('hidden');
                this.resetListScroll();
                this.resetReaderScroll();
                this.loadCurrentMailbox(true);
            },

            bindContactHoverAndImageRecovery() {
                if (this._contactHoverBound) return;
                this._contactHoverBound = true;
                const card = document.getElementById('contactHoverCard');
                if (card) {
                    card.addEventListener('mouseenter', () => {
                        if (this._chHideTimer) { clearTimeout(this._chHideTimer); this._chHideTimer = null; }
                    });
                    card.addEventListener('mouseleave', () => this.scheduleHideContactHoverCard(180));
                }

                // Automatic external image recovery for mixed-content (http->https) or hotlink/referrer-protected images
                document.addEventListener('error', (e) => {
                    const img = e.target;
                    if (!img || img.tagName !== 'IMG' || !img.closest('.gmail-html-body')) return;
                    const orig = img.getAttribute('data-pm-orig-src') || img.getAttribute('src') || '';
                    if (!/^https?:\/\//i.test(orig)) return;
                    const step = Number(img.dataset.pmRetryStep || '0');
                    if (step === 0) {
                        img.dataset.pmRetryStep = '1';
                        img.setAttribute('referrerpolicy', 'origin');
                        img.src = img.src;
                    } else if (step === 1) {
                        img.dataset.pmRetryStep = '2';
                        img.setAttribute('referrerpolicy', 'no-referrer');
                        img.src = `https://wsrv.nl/?url=${encodeURIComponent(orig)}`;
                    }
                }, true);

                document.addEventListener('mouseover', (e) => {
                    const trigger = e.target.closest('[data-contact-email], .gmail-html-body a[href^="mailto:"]');
                    if (!trigger) return;
                    // Suppress native OS / browser tooltip so it never overlaps PureMail's Contact Hover Card
                    let curNode = e.target;
                    while (curNode && curNode !== document.body) {
                        if (curNode.nodeType === 1 && curNode.hasAttribute?.('title')) {
                            curNode.removeAttribute('title');
                        }
                        if (curNode === trigger) break;
                        curNode = curNode.parentElement;
                    }
                    if (trigger.hasAttribute?.('title')) trigger.removeAttribute('title');
                    trigger.querySelectorAll?.('[title]').forEach(el => el.removeAttribute('title'));
                    let email = trigger.dataset.contactEmail || '';
                    let name = trigger.dataset.contactName || '';
                    if (!email && trigger.tagName === 'A') {
                        email = (trigger.getAttribute('href') || '').replace(/^mailto:/i, '').split('?')[0].trim();
                        name = trigger.textContent?.trim() || '';
                    }
                    if (!email || !email.includes('@')) return;
                    if (this._chHideTimer) { clearTimeout(this._chHideTimer); this._chHideTimer = null; }
                    if (this._chShowTimer) clearTimeout(this._chShowTimer);
                    const inList = Boolean(trigger.closest('#threadListEl'));
                    this._chShowTimer = setTimeout(() => {
                        this.showContactHoverCard(trigger, email, name);
                    }, inList ? 260 : 140);
                });

                document.addEventListener('mouseout', (e) => {
                    const trigger = e.target.closest('[data-contact-email], .gmail-html-body a[href^="mailto:"]');
                    if (!trigger) return;
                    const related = e.relatedTarget;
                    if (related && (trigger.contains(related) || related.closest?.('#contactHoverCard'))) return;
                    this.scheduleHideContactHoverCard(200);
                });

                ['readerScroll', 'threadListEl', 'contactsDirectoryListEl', 'sidebarExpandedNav', 'composeScrollArea'].forEach(id => {
                    document.getElementById(id)?.addEventListener('scroll', () => {
                        this.hideContactHoverCardNow();
                        this.hideMediaBubble?.();
                        this.hidePasteModePill?.();
                        if (Date.now() - (this._floatingMenuOpenedAt || 0) < 280) return;
                        document.getElementById('inlineSigPickerMenu')?.classList.add('hidden');
                        document.getElementById('compSigPickerMenu')?.classList.add('hidden');
                        document.getElementById('bulkMoveMenu')?.classList.add('hidden');
                        document.getElementById('rowFolderMenu')?.classList.add('hidden');
                        document.getElementById('customFolderOptionsMenu')?.classList.add('hidden');
                        document.getElementById('editorColorPopover')?.classList.add('hidden');
                        document.getElementById('editorSizePopover')?.classList.add('hidden');
                        document.getElementById('editorFontPopover')?.classList.add('hidden');
                        document.getElementById('savedSnippetsPopover')?.classList.add('hidden');
                        document.getElementById('editorTablePopover')?.classList.add('hidden');
                    }, { passive: true });
                });

                document.addEventListener('selectionchange', () => {
                    const sel = window.getSelection();
                    if (!sel || sel.rangeCount === 0) return;
                    const r = sel.getRangeAt(0);
                    for (const eid of ['composeEditor', 'inlineReplyEditor', 'sigEditor', 'snippetEditor']) {
                        const ed = document.getElementById(eid);
                        if (ed && !ed.closest('.hidden') && ed.contains(r.commonAncestorContainer)) {
                            this.activeEditorId = eid;
                            this.savedRanges[eid] = r.cloneRange();
                            this.refreshEditorToolbarReadout(eid);
                            this.syncEditorFontReadout?.(eid);
                            break;
                        }
                    }
                });
            },

            renderReader() {
                if (!this.activeKey) return;
                const cachedT = this.threadCache.get(this.activeKey);
                const listT = this.threads.find(x => x.compositeKey === this.activeKey);
                const t = (cachedT?.fullLoaded && (!listT?.fullLoaded || (cachedT.messages?.length || 0) >= (listT.messages?.length || 0)))
                    ? cachedT
                    : (listT || cachedT);
                if (!t) return;
                this.parkInlineReplyBox();

                const isScheduledView = Boolean(t._isScheduled || this.currentFolder === 'scheduled');
                const inTrashOrSpam = !isScheduledView && (this.currentFolder === 'trash' || this.currentFolder === 'spam' || t.inTrash || t.inSpam || (t.labelIds || []).includes('TRASH') || (t.labelIds || []).includes('SPAM'));
                const isSnoozed = !isScheduledView && (this.currentFolder === 'snoozed' || Boolean(t.snoozedUntil));
                const hasAnyDraftMsg = !isScheduledView && Boolean(t.messages?.some(m => m.isDraft));
                const isDraftView = !isScheduledView && (this.currentFolder === 'drafts' || Boolean(t.isDraft) || (t.labelIds || []).includes('DRAFT') || hasAnyDraftMsg);
                const canMoveToInbox = !isScheduledView && !isDraftView && !isSnoozed && Boolean(inTrashOrSpam || this.currentFolder === 'archived' || this.canMoveThreadToInbox?.(t));
                const allMsgsAreDrafts = isScheduledView || (this.currentFolder === 'drafts' && (t.messages?.length || 0) <= 1) || Boolean(t.messages?.length && t.messages.every(m => m.isDraft));

                const restoreBtn = document.getElementById('readerRestoreBtn');
                restoreBtn.classList.toggle('hidden', !canMoveToInbox);
                restoreBtn.classList.toggle('inline-flex', canMoveToInbox);

                const unsnoozeBtn = document.getElementById('readerUnsnoozeBtn');
                unsnoozeBtn.classList.toggle('hidden', !isSnoozed);
                unsnoozeBtn.classList.toggle('inline-flex', isSnoozed);

                const undoSchedBtn = document.getElementById('readerUndoSchedBtn');
                if (undoSchedBtn) {
                    undoSchedBtn.classList.toggle('hidden', !isScheduledView);
                    undoSchedBtn.classList.toggle('inline-flex', isScheduledView);
                }
                const delSchedBtn = document.getElementById('readerDeleteSchedBtn');
                if (delSchedBtn) {
                    delSchedBtn.classList.toggle('hidden', !isScheduledView);
                    delSchedBtn.classList.toggle('inline-flex', isScheduledView);
                }

                const resumeDraftBtn = document.getElementById('readerResumeDraftBtn');
                resumeDraftBtn.classList.toggle('hidden', !isDraftView);
                resumeDraftBtn.classList.toggle('inline-flex', isDraftView);

                const discardDraftBtn = document.getElementById('readerDiscardDraftBtn');
                if (discardDraftBtn) {
                    discardDraftBtn.classList.toggle('hidden', !isDraftView);
                    discardDraftBtn.classList.toggle('inline-flex', isDraftView);
                }

                document.getElementById('readerArchiveBtn').classList.toggle('hidden', canMoveToInbox || inTrashOrSpam || isScheduledView || isDraftView);
                document.getElementById('readerSnoozeBtn')?.classList.toggle('hidden', isScheduledView);
                document.getElementById('readerDeleteBtn').title = isScheduledView
                    ? 'Delete Scheduled Message'
                    : ((this.currentFolder === 'trash' || t.inTrash) ? 'Delete Forever' : 'Move to Trash');
                document.getElementById('readerImportantBtn').innerHTML = `<i class="${t.important ? 'ph-fill text-amber-500' : 'ph'} ph-bookmark-simple text-lg"></i>`;

                const convLevelPinnedTask = (this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === t.compositeKey && !tk.msgId);
                const anyPinnedTaskForThread = convLevelPinnedTask || (this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === t.compositeKey);
                const readerPinBtn = document.getElementById('readerPinBtn');
                if (readerPinBtn) {
                    if (anyPinnedTaskForThread) {
                        readerPinBtn.className = 'p-1.5 rounded-lg bg-amber-100 hover:bg-amber-200/80 dark:bg-amber-500/25 dark:hover:bg-amber-500/35 text-amber-800 dark:text-amber-300 ring-1 ring-amber-400/60 flex items-center justify-center transition-colors';
                        readerPinBtn.title = `Pinned: ${anyPinnedTaskForThread.title} — click to pin another task`;
                        readerPinBtn.innerHTML = `<i class="ph-fill ph-push-pin text-sm"></i>`;
                    } else {
                        readerPinBtn.className = 'p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center transition-colors';
                        readerPinBtn.title = 'Pin Conversation to Tasks (Select Date & Time)';
                        readerPinBtn.innerHTML = `<i class="ph-bold ph-push-pin text-sm"></i>`;
                    }
                }

                const folderIds = this.getThreadCustomFolderIds(t);
                document.getElementById('readerFolderMenu').innerHTML = this.buildThreadFolderMenuHtml(t, true);

                const assignedChips = folderIds.map(fid => {
                    const fObj = this.meta.customFolders.find(x => x.id === fid);
                    if (!fObj) return '';
                    const col = FOLDER_COLORS.find(c => c.id === fObj.color) || FOLDER_COLORS[0];
                    return `
                        <span class="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-lg border ${col.chip}">
                            ${esc(fObj.name)}
                            <button onclick="app.removeThreadFromCustomFolder('${esc(t.compositeKey)}','${esc(fid)}')"><i class="ph-bold ph-x text-[10px]"></i></button>
                        </span>
                    `;
                }).join('');

                // Initialize default collapse state for multi-message threads (expand newest, search-matched, AND any task-focused reply!)
                const matchedMsgSet = new Set(this.searchQuery ? (t._searchMatchedMsgIds || []) : []);
                if (this._pendingFocusLock && this._pendingFocusLock.ck === t.compositeKey && this._pendingFocusLock.msgId) {
                    matchedMsgSet.add(this._pendingFocusLock.msgId);
                }
                if (!this._collapsedInitCount) this._collapsedInitCount = {};
                const prevInitCount = this._collapsedInitCount[t.compositeKey] || 0;
                // Ensure chronological step-by-step order: initiating message FIRST (index 0), then replies step-by-step
                if (Array.isArray(t.messages) && t.messages.length > 1) {
                    t.messages.sort((a, b) => Number(a.internalDate || 0) - Number(b.internalDate || 0));
                }
                const isGenuineReaderAtt = (att) => Boolean(att && !att.usedInline && !(/^noname(\..*)?$/i.test(String(att.name || '').trim()) && String(att.mimeType || '').toLowerCase().startsWith('image/')));

                if (!this.collapsedMsgIds[t.compositeKey] || (t.fullLoaded && prevInitCount < t.messages.length)) {
                    const defCollapsed = new Set();
                    const activeReplyMsgId = (this.inlineReplyState?.open && this.inlineReplyState.threadKey === t.compositeKey)
                        ? this.inlineReplyState.msgId
                        : null;
                    const keepAllOpen = this.currentFolder === 'sent' || Boolean(this.searchQuery);
                    if (!keepAllOpen) {
                        t.messages.slice(0, -1).forEach((m, idx) => {
                            const hasMsgAtt = (m.attachments || []).some(isGenuineReaderAtt);
                            // Keep initiating message (idx === 0) and any message with attachments expanded so sent attachments in replied threads are always visible!
                            if (idx > 0 && !hasMsgAtt && !matchedMsgSet.has(m.id) && !m.isDraft && m.id !== activeReplyMsgId) {
                                defCollapsed.add(m.id);
                            }
                        });
                    }
                    this.collapsedMsgIds[t.compositeKey] = defCollapsed;
                    this._collapsedInitCount[t.compositeKey] = t.messages.length;
                } else {
                    if (matchedMsgSet.size > 0 || this.searchQuery) {
                        t.messages.forEach(m => this.collapsedMsgIds[t.compositeKey].delete(m.id));
                    }
                    t.messages.forEach((m, idx) => {
                        if (idx === 0 || (m.attachments || []).some(isGenuineReaderAtt)) {
                            this.collapsedMsgIds[t.compositeKey].delete(m.id);
                        }
                    });
                }
                const collapsedSet = this.collapsedMsgIds[t.compositeKey];
                const hiddenSet = this.hiddenMsgIds[t.compositeKey] || new Set();
                const readerHlTerms = this.getActiveSearchHighlightTerms ? this.getActiveSearchHighlightTerms() : (this.searchQuery ? parseSearchQueryAST(this.searchQuery).positiveTerms : []);
                const readerExactHl = Boolean(this.searchExactMatch && !this.searchFallbackUsed);
                const readerSubjectHtml = readerHlTerms.length
                    ? highlightTextWithTerms(t.subject || '(No Subject)', readerHlTerms, readerExactHl)
                    : esc(t.subject || '(No Subject)');

                const convAllAtts = [];
                if ((t.messages?.length || 0) > 1) {
                    const seenConvAtt = new Set();
                    (t.messages || []).forEach((cm, cmIdx) => {
                        (cm.attachments || []).forEach((att, aIdx) => {
                            if (!isGenuineReaderAtt(att)) return;
                            const dedupK = `${att.attachmentId || ''}::${(att.name || '').toLowerCase()}::${att.size || ''}`;
                            if (seenConvAtt.has(dedupK)) return;
                            seenConvAtt.add(dedupK);
                            convAllAtts.push({ att, msgId: cm.id, aIdx, stepNum: cmIdx + 1 });
                        });
                    });
                }
                const convHeaderAttsHtml = convAllAtts.length ? `
                    <div class="pt-2 mt-1 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5">
                        <span class="text-[10.5px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-400 inline-flex items-center gap-1 mr-1"><i class="ph-bold ph-paperclip text-brand-600 dark:text-emerald-400"></i><span>Attachments (${convAllAtts.length}):</span></span>
                        ${convAllAtts.map(({ att, msgId, aIdx, stepNum }) => {
                            const fIcon = this.getAttachmentIconMeta(att.name, att.mimeType);
                            const attNameHtml = readerHlTerms.length ? highlightTextWithTerms(att.name, readerHlTerms, false) : esc(att.name);
                            const isAttMatch = Boolean(readerHlTerms.length && (readerHlTerms.some(tm => (att.name || '').toLowerCase().includes(tm.toLowerCase())) || t._searchInsideAttOnly));
                            return `
                                <div onclick="app.viewAttachment('${esc(t.compositeKey)}','${esc(msgId)}',${aIdx})" class="${isAttMatch ? 'pm-att-search-match ' : ''}pm-mini-att-chip inline-flex items-center gap-1.5 pl-1.5 pr-1 py-0.5 rounded-lg bg-slate-50 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 text-[10.5px] cursor-pointer max-w-full" title="From message #${stepNum}: ${esc(att.name)}">
                                    <span class="pm-msg-step-circle" style="width:16px;height:16px;min-width:16px;font-size:9.5px;">${stepNum}</span>
                                    <span class="w-4 h-4 rounded ${fIcon.bg} inline-flex items-center justify-center shrink-0"><i class="ph-bold ${fIcon.icon} ${fIcon.color} text-[10px]"></i></span>
                                    <span class="font-semibold text-slate-700 dark:text-slate-100 truncate max-w-[150px]">${attNameHtml}</span>
                                    <button type="button" onclick="event.stopPropagation();app.viewAttachment('${esc(t.compositeKey)}','${esc(msgId)}',${aIdx})" class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[9.5px]">Show</button>
                                    <button type="button" onclick="event.stopPropagation();app.downloadAttachment('${esc(t.compositeKey)}','${esc(msgId)}',${aIdx})" class="w-4 h-4 rounded hover:bg-brand-600 hover:text-white text-slate-500 dark:text-slate-300 inline-flex items-center justify-center" title="Download ${esc(att.name)}"><i class="ph-bold ph-download-simple text-[10px]"></i></button>
                                </div>
                            `;
                        }).join('')}
                    </div>
                ` : '';

                this.setHtmlIfChanged(document.getElementById('threadHeadEl'), `
                    <div class="pm-subject-head-card relative mt-1.5 pt-4 px-3.5 pb-3.5 sm:pt-4 sm:px-4 sm:pb-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-2">
                        <span class="pm-subject-float-tag">Subject</span>
                        <div class="flex items-start justify-between gap-3">
                            <div class="min-w-0 flex-1">
                                <h1 class="text-base sm:text-xl font-bold text-slate-950 dark:text-white leading-snug break-words">${readerSubjectHtml}</h1>
                            </div>
                            <button onclick="app.toggleStarThread('${esc(t.compositeKey)}')" class="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0" title="Star conversation">
                                <i class="${t.starred ? 'ph-fill ph-star text-amber-400' : 'ph ph-star text-slate-400'} text-xl"></i>
                            </button>
                        </div>
                        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div class="flex flex-wrap items-center gap-1.5">
                                <span data-contact-email="${esc(t.accountEmail)}" data-contact-name="${esc(this.accounts.find(a => a.email === t.accountEmail)?.displayName || '')}" class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-brand-50 dark:hover:bg-brand-500/20 cursor-pointer transition-colors">${esc(t.accountEmail)}</span>
                                ${t.category && t.category !== 'ALL' ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300">${esc(t.category)}</span>` : ''}
                                ${convLevelPinnedTask ? (() => {
                                    const dueShort = this.formatTaskDueShort(convLevelPinnedTask.due, convLevelPinnedTask.dueTime);
                                    return `<span onclick="app.focusTaskInDrawer('${esc(convLevelPinnedTask.id)}','${esc(t.compositeKey)}')" class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/25 text-amber-800 dark:text-amber-300 ring-1 ring-amber-400/50 cursor-pointer hover:underline" title="Pinned Task: ${esc(convLevelPinnedTask.title)} — click to highlight in Tasks">${convLevelPinnedTask.starred ? '<i class="ph-fill ph-star text-amber-400 text-[11px]"></i>' : '<i class="ph-fill ph-push-pin text-[11px]"></i>'}${dueShort ? `<span>${esc(dueShort)}</span>` : ''}</span>`;
                                })() : ''}
                                ${assignedChips}
                            </div>
                            <div class="flex items-center gap-1.5 text-[11px]">
                                ${hiddenSet.size > 0 ? `<button onclick="app.restoreHiddenMsgCards('${esc(t.compositeKey)}')" class="px-2 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">Restore ${hiddenSet.size} hidden</button>` : ''}
                                ${t.messages.length > 1 ? `
                                    <button onclick="app.expandCollapseAllMsgs('${esc(t.compositeKey)}', false)" class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 font-medium">Expand All</button>
                                    <button onclick="app.expandCollapseAllMsgs('${esc(t.compositeKey)}', true)" class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 font-medium">Minimize All</button>
                                ` : ''}
                            </div>
                        </div>
                        ${convHeaderAttsHtml}
                    </div>
                `);

                const visibleMsgs = t.messages.filter(m => !hiddenSet.has(m.id));
                const msgsHtml = visibleMsgs.map((m, mVisIdx) => {
                    const isCollapsed = collapsedSet.has(m.id);
                    const isDraftMsg = Boolean(m.isDraft || (isDraftView && !hasAnyDraftMsg && mVisIdx === visibleMsgs.length - 1));
                    const senderAcc = this.accounts.find(a => a.email.toLowerCase() === (m.senderEmail || '').toLowerCase());
                    const savedContact = this.isContactSaved(m.senderEmail);
                    const toRowHtml = this.renderRecipientRowHtml('to', m.to || t.accountEmail);
                    const ccRowHtml = m.cc ? this.renderRecipientRowHtml('cc', m.cc) : '';
                    const bccRowHtml = m.bcc ? this.renderRecipientRowHtml('bcc', m.bcc) : '';

                    const isGenuineUserAtt = (att) => Boolean(att && !att.usedInline && !(/^noname(\..*)?$/i.test(String(att.name || '').trim()) && String(att.mimeType || '').toLowerCase().startsWith('image/')));
                    const genuineMsgAtts = (m.attachments || []).map((att, aIdx) => ({ att, aIdx })).filter(({ att }) => isGenuineUserAtt(att));
                    const collapsedSideAttsHtml = (isCollapsed && genuineMsgAtts.length) ? `
                        <div class="pm-mini-att-rail mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5 w-full" onclick="event.stopPropagation()">
                            ${genuineMsgAtts.map(({ att, aIdx }) => {
                                const fIcon = this.getAttachmentIconMeta(att.name, att.mimeType);
                                const thumbOrIcon = att.previewUrl
                                    ? `<img src="${att.previewUrl}" alt="" class="w-4 h-4 rounded object-cover shrink-0 border border-black/10 dark:border-white/15">`
                                    : `<span class="w-4 h-4 rounded ${fIcon.bg} inline-flex items-center justify-center shrink-0"><i class="ph-bold ${fIcon.icon} ${fIcon.color} text-[10px]"></i></span>`;
                                return `
                                <div onclick="event.stopPropagation();app.viewAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" title="Preview ${esc(att.name)} (${esc([att.size, fIcon.label].filter(Boolean).join(' • '))})" class="pm-mini-att-chip group/miniatt inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded-lg bg-slate-50 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700 text-[10.5px] cursor-pointer max-w-full">
                                    ${thumbOrIcon}
                                    <span class="font-semibold text-slate-700 dark:text-slate-100 truncate max-w-[150px] sm:max-w-[190px]">${esc(att.name)}</span>
                                    ${att.size ? `<span class="text-[9.5px] text-slate-400 whitespace-nowrap shrink-0">${esc(att.size)}</span>` : ''}
                                    <button type="button" onclick="event.stopPropagation();app.viewAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[9.5px] inline-flex items-center gap-0.5 shrink-0 transition-colors" title="Show ${esc(att.name)}">
                                        <i class="ph-bold ph-eye text-[10px]"></i><span>Show</span>
                                    </button>
                                    <button type="button" onclick="event.stopPropagation();app.downloadAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" class="w-4 h-4 rounded hover:bg-brand-600 hover:text-white text-slate-500 dark:text-slate-300 inline-flex items-center justify-center shrink-0 transition-colors" title="Download ${esc(att.name)}">
                                        <i class="ph-bold ph-download-simple text-[10px]"></i>
                                    </button>
                                </div>`;
                            }).join('')}
                        </div>
                    ` : '';
                    const attsHtml = genuineMsgAtts.length ? `
                        <div class="pm-atts-strip-wrap mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5">
                            ${genuineMsgAtts.map(({ att, aIdx }) => {
                                const fIcon = this.getAttachmentIconMeta(att.name, att.mimeType);
                                const thumbOrIcon = att.previewUrl
                                    ? `<img src="${att.previewUrl}" alt="" class="w-4 h-4 rounded object-cover shrink-0 border border-black/10 dark:border-white/15">`
                                    : `<span class="w-4 h-4 rounded ${fIcon.bg} inline-flex items-center justify-center shrink-0"><i class="ph-bold ${fIcon.icon} ${fIcon.color} text-[11px]"></i></span>`;
                                return `
                                <div onclick="app.viewAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" title="${esc(att.name)} (${esc([att.size, fIcon.label].filter(Boolean).join(' • '))}) — Click to view" class="pm-att-card group inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/90 hover:bg-brand-50/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] cursor-pointer transition-colors max-w-full">
                                    ${thumbOrIcon}
                                    <span class="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[145px] sm:max-w-[185px]">${readerHlTerms.length ? highlightTextWithTerms(att.name, readerHlTerms, false) : esc(att.name)}</span>
                                    ${att.size ? `<span class="text-[9.5px] text-slate-400 whitespace-nowrap shrink-0">${esc(att.size)}</span>` : ''}
                                    <div class="inline-flex items-center gap-0.5 ml-0.5 shrink-0" onclick="event.stopPropagation()">
                                        <button type="button" onclick="app.viewAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[10px] leading-tight inline-flex items-center gap-0.5" title="Show ${esc(att.name)}">
                                            <i class="ph-bold ph-eye text-[10px]"></i><span>Show</span>
                                        </button>
                                        <button type="button" onclick="app.downloadAttachment('${esc(t.compositeKey)}','${esc(m.id)}',${aIdx})" class="w-5 h-5 rounded hover:bg-brand-600 hover:text-white text-slate-500 dark:text-slate-300 inline-flex items-center justify-center transition-colors" title="Download ${esc(att.name)}">
                                            <i class="ph-bold ph-download-simple text-[11px]"></i>
                                        </button>
                                    </div>
                                </div>`;
                            }).join('')}
                        </div>
                    ` : '';

                    const scheduledBannerHtml = (isScheduledView && t._scheduledId) ? `
                        <div class="mb-3 p-3 rounded-xl bg-emerald-50/90 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div class="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                                <span class="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1"><i class="ph-bold ph-clock"></i>Scheduled</span>
                                ${t._cloudQueued ? `<span class="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold inline-flex items-center gap-1" title="Will send automatically from Cloudflare even if PureMail is closed or PC is off"><i class="ph-fill ph-cloud-check"></i>24/7 Cloud Offline</span>` : ''}
                                <span>Queued to send on <strong>${esc(formatInboxDateTime(t._scheduledSendAt || t.lastDate))}</strong></span>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                <button type="button" onclick="app.undoScheduledSend('${esc(t._scheduledId)}')" class="px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center gap-1.5 shadow-sm" title="Cancel scheduled send &amp; restore to Compose">
                                    <i class="ph-bold ph-arrow-u-up-left"></i><span>Undo Send</span>
                                </button>
                                <button type="button" onclick="app.openRescheduleModal('${esc(t._scheduledId)}')" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold inline-flex items-center gap-1 transition-colors" title="Change scheduled date &amp; time">
                                    <i class="ph-bold ph-clock"></i><span>Change Time</span>
                                </button>
                                <button type="button" onclick="app.deleteScheduledSend('${esc(t._scheduledId)}')" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-slate-800 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 font-semibold inline-flex items-center gap-1 transition-colors" title="Delete permanently from Scheduled list">
                                    <i class="ph-bold ph-trash"></i><span>Delete</span>
                                </button>
                            </div>
                        </div>
                    ` : '';

                    const draftBannerHtml = isDraftMsg ? `
                        <div class="mb-3 p-3 rounded-xl bg-amber-50/90 dark:bg-emerald-500/15 border border-amber-200 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div class="flex items-center gap-2 font-semibold text-amber-800 dark:text-emerald-300">
                                <span class="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold uppercase tracking-wider">Draft</span>
                                <span>Unsent draft message — click Edit Draft to continue writing or send.</span>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                <button type="button" onclick="app.editDraftThread('${esc(t.compositeKey)}','${esc(m.id)}')" class="px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center gap-1.5 shadow-sm">
                                    <i class="ph-bold ph-pencil-simple"></i><span>Edit Draft</span>
                                </button>
                                <button type="button" onclick="app.discardDraftThread('${esc(t.compositeKey)}','${esc(m.id)}')" class="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-slate-800 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 font-semibold inline-flex items-center gap-1 transition-colors">
                                    <i class="ph-bold ph-trash"></i><span>Discard</span>
                                </button>
                            </div>
                        </div>
                    ` : '';

                    const msgPinnedTask = !isDraftMsg
                        ? ((this.meta.tasks || []).find(tk => !tk.done && tk.threadKey === t.compositeKey && tk.msgId === m.id)
                            || (visibleMsgs.length === 1 ? convLevelPinnedTask : null))
                        : null;
                    return `
                        <article id="msgCard_${esc(m.id)}" class="${(this._activeJumpHighlight && this._activeJumpHighlight.ck === t.compositeKey && this._activeJumpHighlight.msgId === m.id && Date.now() < this._activeJumpHighlight.until) ? 'pm-reply-jump-highlight ' : ''}pm-msg-card bg-white dark:bg-slate-900 rounded-2xl border ${isDraftMsg ? 'border-brand-500 ring-1 ring-brand-500/30' : 'border-slate-200 dark:border-slate-800'} ${isCollapsed ? 'px-3.5 py-2.5 sm:px-4 sm:py-3' : 'p-3.5 sm:p-4'} shadow-2xs w-full max-w-full min-w-0 overflow-hidden transition-all">
                            ${scheduledBannerHtml}
                            ${draftBannerHtml}
                            <div class="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2.5">
                                <div onclick="app.toggleCollapseMsgCard('${esc(t.compositeKey)}','${esc(m.id)}')" class="flex items-start gap-3 min-w-[170px] flex-1 cursor-pointer">
                                    <span data-contact-email="${esc(m.senderEmail)}" data-contact-name="${esc(m.senderName)}" onclick="event.stopPropagation()" class="shrink-0 mt-0.5">
                                        ${renderAvatar(senderAcc?.photoURL || '', m.senderName, m.senderEmail, PALETTE[(m.senderName || 'U').charCodeAt(0) % PALETTE.length], 'w-7 h-7 text-[11px]', 'rounded-full')}
                                    </span>
                                    <div class="min-w-0 flex-1 space-y-1">
                                        <div class="flex flex-wrap items-center gap-1.5">
                                            ${visibleMsgs.length > 1 ? `<span class="pm-msg-step-circle" title="${mVisIdx === 0 ? 'Initiating message' : `Message ${mVisIdx + 1}`}">${mVisIdx + 1}</span>` : ''}
                                            ${isDraftMsg ? '<span class="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300">Draft</span>' : ''}
                                            <span data-contact-email="${esc(m.senderEmail)}" data-contact-name="${esc(m.senderName)}" onclick="event.stopPropagation()" class="inline-flex flex-wrap items-baseline gap-1.5 hover:underline">
                                                <span class="inline-flex items-center gap-1 text-sm font-bold text-slate-900 dark:text-white break-words">
                                                    <span class="break-words">${readerHlTerms.length ? highlightTextWithTerms(m.senderName || '', readerHlTerms, readerExactHl) : esc(m.senderName)}</span>
                                                    ${savedContact ? '<i class="ph-fill ph-check-circle text-emerald-500 text-xs shrink-0"></i>' : ''}
                                                </span>
                                                <span class="text-xs text-slate-400 dark:text-slate-400 break-all">&lt;${esc(m.senderEmail)}&gt;</span>
                                            </span>
                                            ${!savedContact ? `
                                                <button type="button" onclick="event.stopPropagation();app.quickSaveSenderContact('${esc(m.senderName)}','${esc(m.senderEmail)}')" class="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-slate-100 hover:bg-brand-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-brand-600 dark:text-emerald-400 transition-colors">
                                                    + Contact
                                                </button>
                                            ` : ''}
                                        </div>
                                        ${isCollapsed ? (() => {
                                            const rawPreview = (m.snippet || m.plainBodyText || extractPlainVisibleTextFromHtml(m.bodyHtml) || '').replace(/\s+/g, ' ').trim();
                                            const cleanPreview = rawPreview ? rawPreview.replace(/\.{2,}$|…$/g, '').trim() : 'Click to view message content';
                                            return `<div class="flex items-center gap-1.5 pt-0.5 min-w-0 max-w-full overflow-hidden text-xs text-slate-500 dark:text-slate-400 group/see">
                                                <span class="min-w-0 truncate">${esc(cleanPreview)}</span>
                                                <span class="inline-flex items-center px-1.5 py-0.2 rounded-md bg-brand-50/90 dark:bg-emerald-500/15 text-brand-600 dark:text-emerald-400 font-semibold text-[11px] whitespace-nowrap shrink-0 group-hover/see:underline">&hellip;see more</span>
                                            </div>`;
                                        })() : `
                                            ${(m.subject && t.subject && m.subject.trim() !== t.subject.trim()) ? `<div class="text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 break-words whitespace-normal leading-tight"><span class="text-slate-400 dark:text-slate-500 font-medium">Subject:</span> ${esc(m.subject)}</div>` : ''}
                                            <div class="space-y-0.5 pt-0.5">
                                                ${m.to ? toRowHtml : (isDraftMsg ? '<div class="text-[11px] italic text-slate-400">To: (No recipient added yet)</div>' : toRowHtml)}
                                                ${ccRowHtml}
                                                ${bccRowHtml}
                                            </div>
                                        `}
                                    </div>
                                </div>
                                <div class="flex flex-col items-end justify-center gap-1.5 shrink-0 max-w-full sm:max-w-[56%] ml-auto">
                                    <div class="flex items-center gap-1 shrink-0">
                                        ${isDraftMsg ? `
                                            <button type="button" onclick="app.editDraftThread('${esc(t.compositeKey)}','${esc(m.id)}')" class="px-2.5 py-1 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 mr-1" title="Edit Draft">
                                                <i class="ph-bold ph-pencil-simple text-xs"></i><span class="hidden sm:inline">Edit</span>
                                            </button>
                                        ` : ''}
                                        <span class="text-[11px] text-slate-400 whitespace-nowrap mr-1 hidden sm:inline">${esc(m.timestamp)}</span>
                                        ${(!isDraftMsg && !isScheduledView) ? `
                                            <button type="button" onclick="event.stopPropagation();app.openPinTaskModal('${esc(t.compositeKey)}','${esc(m.id)}')" class="p-1.5 rounded-lg ${msgPinnedTask ? 'bg-amber-100 dark:bg-amber-500/25 text-amber-700 dark:text-amber-300 ring-1 ring-amber-400/50' : 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-700 dark:text-amber-300'} inline-flex items-center justify-center transition-colors" title="${msgPinnedTask ? `Pinned: ${esc(msgPinnedTask.title)} — click to add another task` : 'Pin this reply/message to Work Tasks'}">
                                                <i class="${msgPinnedTask ? 'ph-fill' : 'ph-bold'} ph-push-pin text-xs"></i>
                                            </button>
                                        ` : ''}
                                        <button type="button" onclick="app.toggleCollapseMsgCard('${esc(t.compositeKey)}','${esc(m.id)}')" class="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300" title="${isCollapsed ? 'Expand message' : 'Minimize message'}">
                                            <i class="ph-bold ${isCollapsed ? 'ph-plus' : 'ph-minus'} text-xs"></i>
                                        </button>
                                        <button type="button" onclick="app.closeMsgCard('${esc(t.compositeKey)}','${esc(m.id)}')" class="p-1 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-600" title="Close message card">
                                            <i class="ph-bold ph-x text-xs"></i>
                                        </button>
                                    </div>
                                </div>
                            </div>
                            ${collapsedSideAttsHtml}
                            ${(() => {
                                const foldQuote = !isDraftMsg && !isScheduledView && this.messageHasCollapsibleGmailQuote(m.bodyHtml);
                                const loadingSkeleton = (!t.fullLoaded && this.currentFolder !== 'snoozed' && !isScheduledView && mVisIdx === visibleMsgs.length - 1)
                                    ? `<div class="mt-3 space-y-2 animate-pulse"><div class="h-2.5 w-3/4 rounded bg-slate-200/80 dark:bg-slate-800"></div><div class="h-2.5 w-1/2 rounded bg-slate-200/70 dark:bg-slate-800"></div></div>`
                                    : '';
                                return `<div class="${isCollapsed ? 'hidden' : ''} ${foldQuote ? 'pm-fold-gmail-quote' : ''} mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-sm text-slate-700 dark:text-slate-200 leading-relaxed min-w-0 max-w-full overflow-x-hidden break-words">
                                    ${m.bodyHtml}
                                    ${loadingSkeleton}
                                    ${foldQuote ? `<button type="button" onclick="app.toggleMsgQuotedHistory(this)" class="mt-2 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 font-semibold text-[11px] leading-none inline-flex items-center gap-1.5 transition-colors" title="Show or hide attached quoted mail history"><i class="ph-bold ph-dots-three"></i><span>Attached mail history</span></button>` : ''}
                                    ${attsHtml}
                                    ${(!isDraftMsg && visibleMsgs.length > 1) ? `
                                        <div class="${(this.inlineReplyState.open && this.inlineReplyState.threadKey === t.compositeKey && this.inlineReplyState.scope === 'msg' && this.inlineReplyState.msgId === m.id) ? 'hidden' : 'flex'} mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex-wrap items-center gap-2">
                                            <button type="button" onclick="app.startThreadReply('reply', '${esc(m.id)}')" class="px-3.5 py-1.5 rounded-full bg-slate-50 hover:bg-brand-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-brand-700 border border-slate-200 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-all active:scale-[0.98]">
                                                <i class="ph-bold ph-arrow-bend-up-left text-brand-600 dark:text-brand-400"></i><span>Reply</span>
                                            </button>
                                            ${this.canReplyAllToMessage(m) ? `
                                            <button type="button" onclick="app.startThreadReply('replyAll', '${esc(m.id)}')" class="px-3.5 py-1.5 rounded-full bg-slate-50 hover:bg-brand-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-brand-700 border border-slate-200 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-all active:scale-[0.98]">
                                                <i class="ph-bold ph-arrow-bend-double-up-left text-indigo-600 dark:text-brand-400"></i><span>Reply all</span>
                                            </button>
                                            ` : ''}
                                            <button type="button" onclick="app.startThreadReply('forward', '${esc(m.id)}')" class="px-3.5 py-1.5 rounded-full bg-slate-50 hover:bg-brand-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-brand-700 border border-slate-200 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-all active:scale-[0.98]">
                                                <i class="ph-bold ph-arrow-bend-up-right text-emerald-600 dark:text-emerald-400"></i><span>Forward</span>
                                            </button>
                                        </div>
                                        <div id="msgReplySlot_${esc(m.id)}" class="mt-3 empty:hidden"></div>
                                    ` : ''}
                                </div>`;
                            })()}
                        </article>
                    `;
                }).join('');
                const msgsEl = document.getElementById('threadMsgsEl');
                this.setHtmlIfChanged(msgsEl, msgsHtml);
                this.ensureQuotedHistorySubjects(msgsEl, t);
                this.organizeMessageHistoryStepByStep(msgsEl, t);
                this.hydrateForwardedHistoryAttachments(msgsEl, t);
                if (this.searchQuery) {
                    this.highlightSearchTermsInReaderDOM(msgsEl, t);
                }
                this.fitReaderContentToPane();

                const smartRepliesEl = document.getElementById('smartRepliesEl');
                const convBar = document.getElementById('convActionButtonsBar');
                const inlineReplyBox = document.getElementById('inlineReplyBox');
                const convComposerOpen = Boolean(this.inlineReplyState.open && this.inlineReplyState.threadKey === t.compositeKey && this.inlineReplyState.scope === 'conv');

                if (allMsgsAreDrafts || convComposerOpen) {
                    smartRepliesEl.innerHTML = '';
                    if (convBar) convBar.innerHTML = '';
                } else {
                    const smartChips = [
                        'Received, thank you! Will review shortly.',
                        'Approved from my side — please proceed.',
                        'Let us schedule a quick sync tomorrow to align.'
                    ];
                    smartRepliesEl.innerHTML = smartChips.map(txt => `
                        <button type="button" onclick="app.useSmartReply('${esc(txt)}')" class="px-3 py-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-brand-500 text-xs text-brand-600 dark:text-brand-400 font-medium shadow-2xs transition-colors">${esc(txt)}</button>
                    `).join('');
                    if (convBar) {
                        const convTargetMsg = [...visibleMsgs].reverse().find(m => !m.isDraft) || visibleMsgs[visibleMsgs.length - 1] || t.messages[t.messages.length - 1];
                        const showConvReplyAll = this.canReplyAllToMessage(convTargetMsg);
                        convBar.innerHTML = `
                            <button type="button" onclick="app.startThreadReply('reply', null)" class="px-4 py-2 rounded-full bg-white dark:bg-slate-900 hover:bg-brand-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 hover:text-brand-700 border border-slate-300 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-all active:scale-[0.98]">
                                <i class="ph-bold ph-arrow-bend-up-left text-sm text-brand-600 dark:text-brand-400"></i><span>Reply</span>
                            </button>
                            ${showConvReplyAll ? `
                            <button type="button" onclick="app.startThreadReply('replyAll', null)" class="px-4 py-2 rounded-full bg-white dark:bg-slate-900 hover:bg-brand-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 hover:text-brand-700 border border-slate-300 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-all active:scale-[0.98]">
                                <i class="ph-bold ph-arrow-bend-double-up-left text-sm text-indigo-600 dark:text-brand-400"></i><span>Reply all</span>
                            </button>
                            ` : ''}
                            <button type="button" onclick="app.startThreadReply('forward', null)" class="px-4 py-2 rounded-full bg-white dark:bg-slate-900 hover:bg-brand-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 hover:text-brand-700 border border-slate-300 dark:border-slate-700 hover:border-brand-400 text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-all active:scale-[0.98]">
                                <i class="ph-bold ph-arrow-bend-up-right text-sm text-emerald-600 dark:text-emerald-400"></i><span>Forward</span>
                            </button>
                        `;
                    }
                }

                if (this.inlineReplyState.open && this.inlineReplyState.threadKey === t.compositeKey && inlineReplyBox) {
                    const activeInlineTarget = this.getInlineTargetMessage(t);
                    const rmReplyAllBtn = document.getElementById('inlineRmReplyAllBtn');
                    if (rmReplyAllBtn) {
                        rmReplyAllBtn.classList.toggle('hidden', !this.canReplyAllToMessage(activeInlineTarget));
                    }
                    const targetSlot = (this.inlineReplyState.scope === 'msg' && this.inlineReplyState.msgId)
                        ? (document.getElementById(`msgReplySlot_${this.inlineReplyState.msgId}`) || document.getElementById('convReplySlot'))
                        : document.getElementById('convReplySlot');
                    if (targetSlot) {
                        targetSlot.appendChild(inlineReplyBox);
                        inlineReplyBox.classList.remove('hidden');
                    }
                }
            },

            messageHasCollapsibleGmailQuote(bodyHtml) {
                if (!bodyHtml || !/(gmail_quote|pm-fwd-history|pm-step-history|divRplyFwdMsg|appendonsend|yahoo_quoted|protonmail_quote|zoho_quote|type=["']cite["'])/i.test(bodyHtml)) return false;
                const qIdx = bodyHtml.search(/<(?:div|blockquote)[^>]*(?:class=["'][^"']*\b(?:gmail_quote|pm-fwd-history|pm-step-history|yahoo_quoted|protonmail_quote|zoho_quote)\b|id=["'](?:divRplyFwdMsg|appendonsend)["']|type=["']cite["'])/i);
                if (qIdx <= 0) return false;
                const aboveHtml = bodyHtml.slice(0, qIdx);
                if (/<img\b/i.test(aboveHtml)) return true;
                const aboveText = aboveHtml.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
                return aboveText.length > 0;
            },

            toggleMsgQuotedHistory(btnEl) {
                const bodyWrap = btnEl?.parentElement?.querySelector?.('.gmail-html-body');
                if (bodyWrap) {
                    const shown = bodyWrap.classList.toggle('pm-show-quotes');
                    const spanEl = btnEl.querySelector('span');
                    if (spanEl) spanEl.textContent = shown ? 'Hide attached mail history' : 'Attached mail history';
                    const t = this.threadCache.get(this.activeKey) || this.threads.find(x => x.compositeKey === this.activeKey);
                    const msgsEl = document.getElementById('threadMsgsEl');
                    this.ensureQuotedHistorySubjects(msgsEl, t);
                    this.organizeMessageHistoryStepByStep(msgsEl, t);
                    this.hydrateForwardedHistoryAttachments(msgsEl, t);
                    if (this.searchQuery) {
                        this.highlightSearchTermsInReaderDOM(msgsEl, t);
                    }
                    this.fitReaderContentToPane();
                }
            },

            organizeMessageHistoryStepByStep(msgsRoot, threadObj) {
                if (!msgsRoot || !threadObj) return;
                msgsRoot.querySelectorAll('article[id^="msgCard_"] .gmail-html-body').forEach(bodyEl => {
                    if (bodyEl.dataset.pmStepOrganized === '1') return;

                    // 1. Ensure forward & step history cards use circled 1, 2 numbers (no "Step 1, Step 2" words!)
                    bodyEl.querySelectorAll('.pm-step-badge, [data-pm-step-circle]').forEach((bEl, bIdx) => {
                        const cleaned = (bEl.textContent || '').replace(/^Step\s*/i, '').trim();
                        bEl.textContent = cleaned || String(bIdx + 1);
                        bEl.classList.add('pm-step-badge');
                    });

                    bodyEl.querySelectorAll('.pm-fwd-history').forEach(fwdRoot => {
                        const items = [...fwdRoot.querySelectorAll(':scope > .pm-fwd-item')];
                        items.forEach((itemEl, idx) => {
                            itemEl.querySelectorAll('.pm-fwd-item-body blockquote.gmail_quote, .pm-fwd-item-body .gmail_quote_container').forEach(nested => nested.remove());
                            const hEl = itemEl.querySelector('[data-pm-fwd-heading]');
                            if (hEl) {
                                const sender = itemEl.getAttribute('data-pm-fwd-sender') || 'Sender';
                                hEl.textContent = (hEl.textContent || '').replace(/^Step\s+\d+\s*[·:-]?\s*/i, '').trim() || (idx === 0 ? 'Original Message' : `Reply from ${sender}`);
                                let circleEl = hEl.parentElement?.querySelector('[data-pm-step-circle], .pm-step-badge');
                                if (!circleEl && hEl.parentElement) {
                                    circleEl = document.createElement('span');
                                    circleEl.className = 'pm-step-badge';
                                    circleEl.setAttribute('data-pm-step-circle', '1');
                                    circleEl.style.marginRight = '6px';
                                    hEl.parentElement.insertBefore(circleEl, hEl);
                                }
                                if (circleEl) circleEl.textContent = String(idx + 1);
                            }
                        });
                    });

                    // 2. Flatten nested gmail_quote / blockquote pyramids into a clean, non-repeating step-by-step timeline!
                    const topQuotes = [...bodyEl.querySelectorAll('.gmail_quote_container, div.gmail_quote, blockquote[type="cite"]')]
                        .filter(el => !el.parentElement?.closest('.gmail_quote_container, div.gmail_quote, blockquote[type="cite"], .pm-fwd-history, .pm-step-history'));

                    topQuotes.forEach(topQ => {
                        if (topQ.classList.contains('pm-step-history') || topQ.getAttribute('data-pm-step-organized') === '1') return;
                        const allBqs = [...topQ.querySelectorAll('blockquote')];
                        if (!allBqs.length && topQ.tagName === 'BLOCKQUOTE') allBqs.push(topQ);
                        if (!allBqs.length) return;

                        const steps = [];
                        const seenSigs = new Set();
                        // Process oldest (deepest blockquote) -> newest (outermost blockquote) so chain reads step-by-step!
                        [...allBqs].reverse().forEach(bq => {
                            const clone = bq.cloneNode(true);
                            clone.querySelectorAll('blockquote, .gmail_quote_container, div.gmail_quote').forEach(sub => sub.remove());
                            // Also trim trailing "On ... wrote:" lines left inside a parent blockquote just above the removed child blockquote
                            while (clone.lastElementChild) {
                                const lt = (clone.lastElementChild.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                                if (!lt && !clone.lastElementChild.querySelector('img, table')) {
                                    clone.lastElementChild.remove();
                                } else if (clone.lastElementChild.classList?.contains('gmail_attr') || clone.lastElementChild.classList?.contains('pm-quote-subj') || (/^On\s+.+wrote:\s*$/i.test(lt) && lt.length < 320)) {
                                    clone.lastElementChild.remove();
                                } else {
                                    break;
                                }
                            }

                            const plain = (clone.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                            if (!plain && !clone.querySelector('img, table')) return;
                            const sig = plain.slice(0, 160).toLowerCase();
                            if (sig && seenSigs.has(sig)) return;
                            if (sig) seenSigs.add(sig);

                            let attrText = '';
                            let subjText = '';
                            const prev = bq.previousElementSibling;
                            if (prev?.classList?.contains('pm-quote-subj')) {
                                subjText = (prev.querySelector('.pm-quote-subj-val')?.textContent || prev.textContent || '').replace(/^Subject:\s*/i, '').trim();
                                const beforePrev = prev.previousElementSibling;
                                if (beforePrev) attrText = (beforePrev.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                            } else if (prev && (prev.classList?.contains('gmail_attr') || /wrote:\s*$/i.test((prev.textContent || '').trim()))) {
                                attrText = (prev.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                            }

                            steps.push({
                                attrText: attrText || 'Previous message in conversation:',
                                subject: subjText || threadObj.subject || '(No Subject)',
                                html: clone.innerHTML.trim()
                            });
                        });

                        if (!steps.length) return;
                        const stepWrap = document.createElement('div');
                        stepWrap.className = 'gmail_quote gmail_quote_container pm-step-history';
                        stepWrap.setAttribute('data-pm-step-organized', '1');
                        stepWrap.innerHTML = steps.map((st, idx) => `
                            <div class="pm-step-history-card" data-pm-step="${idx + 1}">
                                <div class="pm-step-history-hdr">
                                    <span class="pm-step-badge" data-pm-step-circle="1">${idx + 1}</span>
                                    <span class="pm-step-attr">${esc(st.attrText)}</span>
                                </div>
                                <div class="pm-quote-subj"><span class="pm-quote-subj-lbl">Subject: </span><span class="pm-quote-subj-val">${esc(st.subject)}</span></div>
                                <div class="pm-step-history-body">${st.html}</div>
                            </div>
                        `).join('');

                        if (topQ.tagName === 'BLOCKQUOTE') {
                            const prev = topQ.previousElementSibling;
                            if (prev?.classList?.contains('pm-quote-subj')) {
                                const beforePrev = prev.previousElementSibling;
                                if (beforePrev && /wrote:\s*$/i.test((beforePrev.textContent || '').trim())) beforePrev.remove();
                                prev.remove();
                            } else if (prev && /wrote:\s*$/i.test((prev.textContent || '').trim()) && (prev.textContent || '').length < 320) {
                                prev.remove();
                            }
                        }
                        topQ.replaceWith(stepWrap);
                    });

                    bodyEl.dataset.pmStepOrganized = '1';
                });
            },

            getActiveSearchHighlightTerms() {
                if (!this.searchQuery) return [];
                const ast = parseSearchQueryAST(this.searchQuery);
                const multiWordSentence = ast.plainWords.length > 1 ? ast.plainWords.join(' ').trim() : '';
                const rawTerms = [
                    ...ast.quotedPhrases,
                    ...(multiWordSentence ? [multiWordSentence] : []),
                    ...ast.positiveTerms,
                    ...ast.fromTerms.flatMap(x => x.split(/\s+OR\s+/i)),
                    ...ast.toTerms.flatMap(x => x.split(/\s+OR\s+/i))
                ].map(s => String(s || '').replace(/^"+|"+$/g, '').trim()).filter(s => s.length >= 1);
                return [...new Set(rawTerms)].sort((a, b) => b.length - a.length);
            },

            highlightSearchTermsInReaderDOM(msgsRoot, threadObj = null) {
                if (!msgsRoot || !this.searchQuery) return;
                const terms = this.getActiveSearchHighlightTerms();
                if (!terms.length) return;

                const effExact = Boolean(this.searchExactMatch && !this.searchFallbackUsed);
                const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
                const pattern = effExact
                    ? `(?<![A-Za-z0-9_])(${escaped.join('|')})(?![A-Za-z0-9_])`
                    : `(${escaped.join('|')})`;
                let rx;
                try { rx = new RegExp(pattern, 'gi'); } catch (_) { return; }

                const walker = document.createTreeWalker(msgsRoot, NodeFilter.SHOW_TEXT, {
                    acceptNode(node) {
                        const p = node.parentElement;
                        if (!p || !node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                        if (p.closest('script, style, mark, button, textarea, input')) return NodeFilter.FILTER_REJECT;
                        rx.lastIndex = 0;
                        return rx.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
                    }
                });

                const textNodes = [];
                while (walker.nextNode()) textNodes.push(walker.currentNode);

                textNodes.forEach(textNode => {
                    const text = textNode.nodeValue;
                    rx.lastIndex = 0;
                    const frag = document.createDocumentFragment();
                    let lastIdx = 0;
                    let match;
                    while ((match = rx.exec(text)) !== null) {
                        if (match.index > lastIdx) {
                            frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
                        }
                        const mk = document.createElement('mark');
                        mk.className = 'pm-hl pm-reader-search-hl';
                        mk.textContent = match[0];
                        frag.appendChild(mk);
                        lastIdx = match.index + match[0].length;
                        if (!match[0].length) rx.lastIndex++;
                    }
                    if (lastIdx < text.length) {
                        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
                    }
                    const hostBody = textNode.parentElement?.closest('.gmail-html-body');
                    const insideFoldedQuote = textNode.parentElement?.closest('.gmail_quote_container, div.gmail_quote, .pm-step-history, .pm-fwd-history');
                    if (hostBody && insideFoldedQuote) {
                        hostBody.classList.add('pm-show-quotes');
                    }
                    textNode.parentNode?.replaceChild(frag, textNode);
                });

                msgsRoot.querySelectorAll('.pm-att-card, .pm-mini-att-chip, .pm-fwd-hist-att-chip').forEach(chip => {
                    const chipTxt = (chip.textContent || '').toLowerCase();
                    if (terms.some(tm => chipTxt.includes(tm.toLowerCase())) || threadObj?._searchInsideAttOnly) {
                        chip.classList.add('pm-att-search-match');
                    }
                });
            },

            hydrateForwardedHistoryAttachments(msgsRoot, threadObj) {
                if (!msgsRoot || !threadObj) return;
                const fwdItems = msgsRoot.querySelectorAll('.pm-fwd-item, .pm-step-history-card');
                if (!fwdItems.length) return;

                const isGenuineHistAtt = (att) => Boolean(att && !att.usedInline && !(/^noname(\..*)?$/i.test(String(att.name || '').trim()) && String(att.mimeType || '').toLowerCase().startsWith('image/')));
                const sourcePools = [threadObj];

                const originCk = this.meta?.forwardedOrigins?.[threadObj.compositeKey];
                if (originCk && originCk !== threadObj.compositeKey) {
                    const originT = this.threadCache.get(originCk);
                    if (originT && originT.fullLoaded) {
                        sourcePools.push(originT);
                    } else if (originCk.includes('::') && !this._hydratingOriginSet?.has(originCk)) {
                        if (!this._hydratingOriginSet) this._hydratingOriginSet = new Set();
                        this._hydratingOriginSet.add(originCk);
                        const sep = originCk.indexOf('::');
                        const srcAcc = originCk.slice(0, sep);
                        const srcTid = originCk.slice(sep + 2);
                        if (this.accounts.some(a => a.email === srcAcc) && srcTid) {
                            this.fetchThreadSummary(srcAcc, srcTid, 'full').then(loadedOrigin => {
                                this._hydratingOriginSet.delete(originCk);
                                if (loadedOrigin && this.activeKey === threadObj.compositeKey) {
                                    this.hydrateForwardedHistoryAttachments(document.getElementById('threadMsgsEl'), threadObj);
                                }
                            }).catch(() => { this._hydratingOriginSet.delete(originCk); });
                        }
                    }
                }

                // Build lookup of available attachments across current thread, origin thread, and same-subject cached threads
                const normBaseSubj = String(threadObj.subject || '').replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim().toLowerCase();
                if (normBaseSubj) {
                    this.threadCache.forEach(candT => {
                        if (!candT?.fullLoaded || sourcePools.includes(candT)) return;
                        const candBase = String(candT.subject || '').replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, '').trim().toLowerCase();
                        if (candBase === normBaseSubj) sourcePools.push(candT);
                    });
                }

                const candidateMsgs = [];
                sourcePools.forEach(poolT => {
                    (poolT.messages || []).forEach(pm => {
                        const atts = (pm.attachments || []).map((att, aIdx) => ({ att, aIdx, ck: poolT.compositeKey, msgId: pm.id }))
                            .filter(x => isGenuineHistAtt(x.att));
                        if (atts.length) {
                            candidateMsgs.push({
                                ck: poolT.compositeKey,
                                id: pm.id,
                                senderEmail: (pm.senderEmail || '').toLowerCase(),
                                senderName: (pm.senderName || '').toLowerCase(),
                                timestamp: (pm.timestamp || '').toLowerCase(),
                                atts
                            });
                        }
                    });
                });

                fwdItems.forEach(itemEl => {
                    if (itemEl.dataset.pmFwdAttHydrated === '1') return;
                    const isReplyStepCard = itemEl.classList.contains('pm-step-history-card');
                    const hdrDiv = isReplyStepCard
                        ? (itemEl.querySelector('.pm-quote-subj') || itemEl.querySelector('.gmail_attr') || itemEl.firstElementChild)
                        : itemEl.firstElementChild;
                    if (!hdrDiv) return;
                    const itemMsgId = (itemEl.getAttribute('data-pm-fwd-id') || '').trim();
                    const hdrTxtLow = ((isReplyStepCard ? (itemEl.querySelector('.pm-step-history-hdr, .gmail_attr')?.textContent || '') : (hdrDiv.textContent || ''))).toLowerCase();

                    let matchedSourceMsg = itemMsgId
                        ? candidateMsgs.find(cm => cm.id === itemMsgId)
                        : null;
                    if (!matchedSourceMsg) {
                        matchedSourceMsg = candidateMsgs.find(cm =>
                            (cm.senderEmail && hdrTxtLow.includes(cm.senderEmail)) &&
                            (!cm.timestamp || hdrTxtLow.includes(cm.timestamp))
                        ) || candidateMsgs.find(cm => cm.senderEmail && hdrTxtLow.includes(cm.senderEmail)) || null;
                    }

                    let attsRow = itemEl.querySelector(':scope > .pm-fwd-orig-atts') || hdrDiv.querySelector('.pm-fwd-orig-atts');
                    // Backfill missing Attachments row on forwarded OR replied history steps when source message had attachments!
                    if (!attsRow && matchedSourceMsg && matchedSourceMsg.atts.length > 0) {
                        attsRow = document.createElement('div');
                        attsRow.className = 'pm-fwd-orig-atts';
                        attsRow.innerHTML = `<strong style="font-weight:600;color:#64748b;">Attachments:</strong> ` +
                            matchedSourceMsg.atts.map(({ att }) =>
                                `<span class="pm-fwd-hist-att-chip" data-pm-hist-att="${esc(att.name)}" style="display:inline-block;margin:1px 4px 1px 0;padding:1px 7px;border-radius:6px;border:1px solid #cbd5e1;background-color:#f8fafc;color:#334155;font-size:11px;font-weight:600;">&#128206; ${esc(att.name)}${att.size ? ` <span style="font-weight:400;color:#64748b;">(${esc(att.size)})</span>` : ''}</span>`
                            ).join('');
                        if (isReplyStepCard) hdrDiv.insertAdjacentElement('afterend', attsRow);
                        else hdrDiv.appendChild(attsRow);
                    }

                    if (!attsRow) return;
                    let upgradedAny = false;
                    attsRow.querySelectorAll('.pm-fwd-hist-att-chip').forEach(chip => {
                        if (chip.dataset.pmAttLinked === '1') return;
                        const rawAttrName = (chip.getAttribute('data-pm-hist-att') || '').trim();
                        const parsedName = rawAttrName || (chip.textContent || '').replace(/^[\u{1F4CE}\s]+/u, '').replace(/\s*\([^()]*\)\s*$/, '').trim();
                        if (!parsedName) return;
                        const nameLow = parsedName.toLowerCase();

                        let hit = matchedSourceMsg?.atts?.find(x => (x.att.name || '').toLowerCase() === nameLow) || null;
                        if (!hit) {
                            for (const cm of candidateMsgs) {
                                const found = cm.atts.find(x => (x.att.name || '').toLowerCase() === nameLow);
                                if (found) { hit = found; break; }
                            }
                        }
                        if (!hit) return;

                        chip.dataset.pmAttLinked = '1';
                        upgradedAny = true;
                        chip.style.cursor = 'pointer';
                        chip.style.display = 'inline-flex';
                        chip.style.alignItems = 'center';
                        chip.style.gap = '5px';
                        chip.title = `${hit.att.name}${hit.att.size ? ` (${hit.att.size})` : ''} — Click to view previous attachment`;
                        chip.onclick = (ev) => {
                            ev.stopPropagation();
                            this.viewAttachment(hit.ck, hit.msgId, hit.aIdx);
                        };

                        const actionsWrap = document.createElement('span');
                        actionsWrap.style.cssText = 'display:inline-flex;align-items:center;gap:3px;margin-left:2px;';
                        actionsWrap.innerHTML = `
                            <button type="button" class="px-1.5 py-0.2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[9.5px] leading-tight">Show</button>
                            <button type="button" class="px-1 py-0.2 rounded bg-slate-200 hover:bg-brand-600 hover:text-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[9.5px] leading-tight" title="Download ${esc(hit.att.name)}"><i class="ph-bold ph-download-simple"></i></button>
                        `;
                        const [showBtn, dlBtn] = actionsWrap.querySelectorAll('button');
                        if (showBtn) {
                            showBtn.onclick = (ev) => {
                                ev.stopPropagation();
                                this.viewAttachment(hit.ck, hit.msgId, hit.aIdx);
                            };
                        }
                        if (dlBtn) {
                            dlBtn.onclick = (ev) => {
                                ev.stopPropagation();
                                this.downloadAttachment(hit.ck, hit.msgId, hit.aIdx);
                            };
                        }
                        chip.appendChild(actionsWrap);
                    });

                    if (upgradedAny) {
                        itemEl.dataset.pmFwdAttHydrated = '1';
                    }
                });
            },

            ensureQuotedHistorySubjects(msgsRoot, threadObj) {
                if (!msgsRoot || !threadObj) return;
                const allMsgs = Array.isArray(threadObj.messages) ? threadObj.messages : [];
                msgsRoot.querySelectorAll('article[id^="msgCard_"]').forEach(article => {
                    const bodyEl = article.querySelector('.gmail-html-body');
                    if (!bodyEl || bodyEl.dataset.pmQuoteSubjDone === '1') return;

                    const msgId = article.id.replace(/^msgCard_/, '');
                    const mIdx = allMsgs.findIndex(x => x.id === msgId);
                    const curMsg = mIdx >= 0 ? allMsgs[mIdx] : null;
                    const earlierMsgs = mIdx > 0 ? allMsgs.slice(0, mIdx).reverse() : [];

                    const sites = [];
                    const seenAttrEls = new Set();

                    bodyEl.querySelectorAll('.gmail_attr').forEach(attrEl => {
                        const normTxt = (attrEl.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                        if (!normTxt || !/wrote\s*:\s*$/i.test(normTxt)) return;
                        seenAttrEls.add(attrEl);
                        sites.push({ attrEl, bqEl: attrEl.nextElementSibling, attrText: normTxt });
                    });

                    bodyEl.querySelectorAll('blockquote').forEach(bq => {
                        const prev = bq.previousElementSibling;
                        if (prev && (seenAttrEls.has(prev) || prev.classList.contains('gmail_attr') || prev.classList.contains('pm-quote-subj'))) return;
                        if (prev) {
                            const prevTxt = (prev.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
                            if (prevTxt.length > 0 && prevTxt.length < 340 && /wrote\s*:\s*$/i.test(prevTxt)) {
                                seenAttrEls.add(prev);
                                sites.push({ attrEl: prev, bqEl: bq, attrText: prevTxt });
                                return;
                            }
                        }
                        if (bq.parentElement) {
                            let leadTxt = '';
                            for (const nd of bq.parentElement.childNodes) {
                                if (nd === bq) break;
                                if (nd.nodeType === 3 || nd.nodeName === 'SPAN' || nd.nodeName === 'B' || nd.nodeName === 'A') {
                                    leadTxt += ' ' + (nd.textContent || '');
                                } else if (nd.nodeName !== 'BR') {
                                    leadTxt = '';
                                }
                            }
                            const cleanLead = leadTxt.replace(/[\s\u00a0]+/g, ' ').trim();
                            if (cleanLead.length > 0 && cleanLead.length < 340 && /wrote\s*:\s*$/i.test(cleanLead)) {
                                sites.push({ attrEl: null, bqEl: bq, attrText: cleanLead });
                            }
                        }
                    });

                    const usedMsgIds = new Set();
                    sites.forEach((site, qIdx) => {
                        const afterAttr = site.attrEl ? site.attrEl.nextElementSibling : site.bqEl?.previousElementSibling;
                        if (afterAttr?.classList?.contains('pm-quote-subj') || /^Subject\s*:/i.test((afterAttr?.textContent || '').trim())) return;
                        if (/\bSubject\s*:/i.test(site.attrText)) return;
                        const bodySample = ((site.bqEl || afterAttr)?.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim().slice(0, 180);
                        if (/^(Subject\s*:|From\s*:.+\bSubject\s*:|-{3,}\s*Forwarded message)/i.test(bodySample)) return;

                        const attrLow = site.attrText.toLowerCase();
                        let matchedPrev = earlierMsgs.find(pm =>
                            !usedMsgIds.has(pm.id) && pm.senderEmail && attrLow.includes(pm.senderEmail.toLowerCase())
                        );
                        if (!matchedPrev) {
                            matchedPrev = earlierMsgs.find(pm => {
                                const nm = (pm.senderName || '').trim().toLowerCase();
                                return !usedMsgIds.has(pm.id) && nm.length >= 2 && attrLow.includes(nm);
                            });
                        }
                        if (!matchedPrev && earlierMsgs[qIdx] && !usedMsgIds.has(earlierMsgs[qIdx].id)) {
                            matchedPrev = earlierMsgs[qIdx];
                        }

                        let resolvedSubject = '';
                        if (matchedPrev) {
                            usedMsgIds.add(matchedPrev.id);
                            resolvedSubject = (matchedPrev.subject || threadObj.subject || curMsg?.subject || '(No Subject)').trim();
                        } else {
                            const baseSubj = (curMsg?.subject || threadObj.subject || '(No Subject)').trim();
                            resolvedSubject = (earlierMsgs.length === 0 && qIdx === sites.length - 1 && /^re:\s+/i.test(baseSubj))
                                ? baseSubj.replace(/^re:\s+/i, '').trim()
                                : baseSubj;
                        }

                        const subjDiv = document.createElement('div');
                        subjDiv.className = 'pm-quote-subj';
                        const lblSpan = document.createElement('span');
                        lblSpan.className = 'pm-quote-subj-lbl';
                        lblSpan.textContent = 'Subject: ';
                        const valSpan = document.createElement('span');
                        valSpan.className = 'pm-quote-subj-val';
                        valSpan.textContent = resolvedSubject;
                        subjDiv.appendChild(lblSpan);
                        subjDiv.appendChild(valSpan);

                        if (site.attrEl) {
                            while (site.attrEl.lastElementChild?.tagName === 'BR') {
                                site.attrEl.lastElementChild.remove();
                            }
                            site.attrEl.insertAdjacentElement('afterend', subjDiv);
                        } else if (site.bqEl?.parentElement) {
                            site.bqEl.parentElement.insertBefore(subjDiv, site.bqEl);
                        }
                    });

                    bodyEl.dataset.pmQuoteSubjDone = '1';
                });
            },

            fitReaderContentToPane() {
                const msgsRoot = document.getElementById('threadMsgsEl');
                if (!msgsRoot) return;

                const readerScroll = document.getElementById('readerScroll');
                if (readerScroll && !this._readerResizeObs && typeof ResizeObserver !== 'undefined') {
                    this._readerResizeObs = new ResizeObserver(() => {
                        if (this._readerFitRaf) cancelAnimationFrame(this._readerFitRaf);
                        this._readerFitRaf = requestAnimationFrame(() => this.fitReaderContentToPane());
                    });
                    this._readerResizeObs.observe(readerScroll);
                }

                msgsRoot.querySelectorAll('.gmail-html-body').forEach(bodyEl => {
                    const availW = bodyEl.clientWidth;
                    if (availW <= 0) return;

                    // Ensure cached messages from earlier versions also have inline body attachment chips & rigid widths/nowrap normalized
                    if (bodyEl.dataset.pmWrapCleaned !== '1') {
                        normalizeInlineBodyAttachmentChips(bodyEl, { applyLightPaperInline: false });
                        bodyEl.querySelectorAll('style').forEach(st => {
                            if (st.textContent) {
                                st.textContent = st.textContent
                                    .replace(/white-space\s*:\s*nowrap(\s*!important)?/gi, 'white-space: normal')
                                    .replace(/min-width\s*:\s*[^;}]+/gi, 'min-width: 0');
                            }
                        });
                        bodyEl.querySelectorAll('[nowrap]').forEach(el => el.removeAttribute('nowrap'));
                        bodyEl.querySelectorAll('[width], [style*="width"]').forEach(el => {
                            if (el.tagName === 'IMG' || el.hasAttribute('data-pm-divider')) return;
                            const wAttrRaw = (el.getAttribute('width') || '').trim();
                            const wStyleRaw = (el.style?.width || '').trim();
                            const parsePx = (v) => {
                                if (!v || v.endsWith('%')) return 0;
                                const n = parseFloat(v);
                                if (isNaN(n)) return 0;
                                return v.toLowerCase().endsWith('pt') ? n * (4 / 3) : n;
                            };
                            const fixedPx = Math.max(parsePx(wAttrRaw), parsePx(wStyleRaw));
                            if (fixedPx > 260) {
                                el.removeAttribute('width');
                                if (el.style) {
                                    el.style.width = (el.tagName === 'TD' || el.tagName === 'TH' || el.tagName === 'COL') ? 'auto' : '100%';
                                    el.style.maxWidth = '100%';
                                }
                            }
                        });
                        bodyEl.dataset.pmWrapCleaned = '1';
                    }

                    bodyEl.querySelectorAll('table').forEach(tbl => {
                        if (tbl.style.tableLayout === 'fixed' && tbl.dataset.pmFittedW === String(availW)) return;
                        if (tbl.dataset.pmFitted === '1') {
                            tbl.style.removeProperty('table-layout');
                            tbl.style.removeProperty('width');
                        }
                        const parentAvail = tbl.parentElement?.clientWidth || availW;
                        if (tbl.scrollWidth > parentAvail + 1 || tbl.offsetWidth > parentAvail + 1) {
                            tbl.removeAttribute('width');
                            tbl.querySelectorAll('col, colgroup').forEach(c => {
                                c.removeAttribute('width');
                                c.style?.removeProperty('width');
                            });
                            const keepIconMaxPx = Math.min(96, Math.floor(parentAvail * 0.28));
                            let narrowSum = 0;
                            const directCells = [...tbl.querySelectorAll('th, td')].filter(c => c.closest('table') === tbl);
                            directCells.forEach(cell => {
                                if (cell.hasAttribute('data-pm-divider')) return;
                                const rawW = (cell.getAttribute('width') || cell.style?.width || '').trim();
                                const px = rawW && !rawW.endsWith('%') ? parseFloat(rawW) : 0;
                                if (px > 0 && px <= keepIconMaxPx && (narrowSum + px) < parentAvail * 0.5) {
                                    narrowSum += px;
                                } else if (px > keepIconMaxPx || rawW) {
                                    cell.removeAttribute('width');
                                    if (cell.style?.width && !cell.style.width.endsWith('%')) {
                                        cell.style.width = 'auto';
                                    }
                                }
                            });
                            tbl.querySelectorAll('img').forEach(img => {
                                if (parseFloat(img.style?.minWidth) > 48) img.style.minWidth = '0';
                            });
                            tbl.style.setProperty('width', '100%', 'important');
                            tbl.style.setProperty('max-width', '100%', 'important');
                            tbl.style.setProperty('table-layout', 'fixed', 'important');
                            tbl.dataset.pmFitted = '1';
                            tbl.dataset.pmFittedW = String(availW);
                        }
                    });
                });
            },

            useSmartReply(txt) {
                this.startThreadReply('reply', null, txt);
            },

            getActiveThreadAccountEmail() {
                const t = this.threads.find(x => x.compositeKey === this.activeKey) || this.threadCache.get(this.activeKey);
                return t?.accountEmail || this.accounts[0]?.email || '';
            },

};
