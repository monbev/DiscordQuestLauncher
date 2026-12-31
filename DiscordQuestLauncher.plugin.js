/**
 * @name DiscordQuestLauncher
 * @author Suraj64x (original script), monbev (plugin)
 * @description Choose quests, manage the queue and receive background alerts for matching rewards.
 * @version 2.2.1
 * @source https://github.com/monbev/DiscordQuestLauncher
 * @updateUrl https://raw.githubusercontent.com/monbev/DiscordQuestLauncher/main/DiscordQuestLauncher.plugin.js
 */
// SPDX-License-Identifier: GPL-3.0-only
// Based on Suraj64x/discordquest, retrieved 2026-10-02.
// Original quest algorithms with plugin lifecycle tracking. Updates require a user action.
const NAME = "DiscordQuestLauncher";
const PANEL_ID = "discord-quest-launcher-panel";
const FILTER_ID = "discord-quest-launcher-filters";
const PLUGIN_VERSION = "2.2.1";
const QUEST_TASKS = ["WATCH_VIDEO", "PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY", "WATCH_VIDEO_ON_MOBILE"];
const UPDATE_URL = "https://raw.githubusercontent.com/monbev/DiscordQuestLauncher/main/DiscordQuestLauncher.plugin.js";
const NEW_QUEST_FILTERS = {
    reward: {label: "Reward", options: {orbs: "Orbs", decoration: "Avatar Decoration", inGame: "In-Game Rewards"}},
    type: {label: "Quest type", options: {play: "Game", watch: "Video", stream: "Stream a game", activity: "Discord Activity"}}
};
const TASK_HELP = {
    stream: "Share gameplay with at least one friend in a voice channel.",
    activity: "Play an embedded game or app inside Discord."
};
const REWARD_CATEGORY = {1: "inGame", 2: "inGame", 3: "decoration", 4: "orbs"};

function loadNewQuestFilters(saved) {
    return Object.fromEntries(Object.entries(NEW_QUEST_FILTERS).map(([group, {options}]) => {
        const selected = saved?.[group];
        const keys = Object.keys(options);
        const chosen = keys.filter(key => Array.isArray(selected) && selected.includes(key));
        // The empty type list is the canonical wildcard, including newer Discord tasks.
        return [group,group === "type" && chosen.length === keys.length ? [] : chosen];
    }));
}

function hasNewQuestFilters({reward, type}) {
    return reward.length > 0 || type.length > 0;
}

function matchesNewQuestFilters(quest, {reward, type}) {
    if (consoleOnly(quest)) return false;
    if (reward.length) {
        const rewards = quest?.config?.rewardsConfig?.rewards;
        if (!Array.isArray(rewards) || !rewards.some(item => reward.includes(REWARD_CATEGORY[item?.type]))) return false;
    }
    if (!type.length) return true;
    return type.includes(taskGroup(getQuestTask(quest || {})));
}
function taskGroup(task) {
    if (task?.startsWith("WATCH_VIDEO")) return "watch";
    if (task === "PLAY_ON_DESKTOP") return "play";
    if (task === "PLAY_ACTIVITY") return "activity";
    if (task === "STREAM_ON_DESKTOP") return "stream";
    return null;
}
function laneFor(quest) {
    return taskGroup(getQuestTask(quest)) === "watch" ? "video" : "game";
}

function getQuestTask(quest) {
    const tasks = quest.config?.taskConfig?.tasks ?? quest.config?.taskConfigV2?.tasks;
    return QUEST_TASKS.find(task => tasks?.[task] != null);
}

// Console campaigns can have a native Accept button without a desktop task.
function consoleOnly(quest) {
    const tasks = quest?.config?.taskConfig?.tasks ?? quest?.config?.taskConfigV2?.tasks;
    return !!(tasks?.PLAY_ON_XBOX || tasks?.PLAY_ON_PLAYSTATION) && !getQuestTask(quest);
}
function questStatus(quest) {
    const s = quest?.userStatus ?? quest?.user_status ?? {};
    return {...s, enrolledAt: s.enrolledAt || s.enrolled_at, completedAt: s.completedAt || s.completed_at, claimedAt: s.claimedAt || s.claimed_at};
}
function runnableQuests(store, now = Date.now()) {
    return [...store.quests.values()].filter(quest => {
        const s = questStatus(quest);
        return s.enrolledAt && !s.completedAt && !s.claimedAt && Date.parse(quest.config?.expiresAt) > now && getQuestTask(quest);
    });
}
function catalogQuest(q) {
    const c = q?.config || {};
    return {id: q?.id, userStatus: questStatus(q), config: {
        expiresAt: c.expiresAt ?? c.expires_at, taskConfig: c.taskConfig ?? c.task_config ?? c.taskConfigV2 ?? c.task_config_v2,
        messages: {questName: c.messages?.questName || c.messages?.quest_name || c.application?.name},
        rewardsConfig: c.rewardsConfig ?? c.rewards_config
    }};
}
function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text != null) node.textContent = text;
    return node;
}
function control(text, action, className = "") {
    const node = element("button", className, text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
}
function discordClient() {
    return getQuestModule("HTTP API", item => !item?.Request && ["get","post","put","patch","del"].every(key => typeof item?.[key] === "function"));
}
const DIALOG = '[data-mana-component="modal"], [role="dialog"], [role="alertdialog"]';

function questCount(count) {
    return `${count} quest${count === 1 ? "" : "s"}`;
}

function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
}

// Discord integration. Prefer stable attributes, then accessible names and scoped labels.
// Unknown or conflicting actions are display-only.
const UI = {
    buttons:'button, [role="button"]', headings:'h1, h2, h3, [role="heading"]',
    tile:'article[id^="quest-tile-"]', extraTiles:'article[data-quest-id], [role="article"][data-quest-id], [data-quest-id][data-testid*="quest" i]',
    title:/^(?:доступні квести|available quests|доступные задания|доступные квесты)$/i,
    filters:/^(?:Filters|Фільтри|Фильтры)(?:\s*:\s*\d+)?$/i,
    route:/^\/(?:quest-home|quests)(?:[/?#]|$)/,
    platform:/platform|платформ/i,
    labels:{
        launch:/^(?:launch quest|запустити квест|запустить квест)$/i,
        claim:/^(?:claim(?: reward)?|(?:забрати|отримати|получить|забрать)\s+(?:нагороду|нагороди|награду))$/i,
        watch:/^(?:watch(?: (?:video|now|\d+\s*(?:s|sec|min|m)\+?))?|start video quest|дивитися|переглянути|смотреть|посмотреть)(?:\s+\d+\s*(?:с|хв|сек|мин)\+?)?$/i,
        accept:/^(?:accept(?: (?:the )?quest)?|прийняти(?: квест)?|принять(?: (?:квест|задание))?)$/i,
        close:/^(?:close|закрити|закрыть)(?:\s+(?:video|відео|видео|dialog|діалог|диалог|modal|window|вікно|окно))?$|^[×✕]$/i
    }
};
const TIMING = {autoScan:5000, routeRetry:15000, confirmPoll:500, confirmLimit:12000, mount:300, closePoll:250, closeLimit:1500, handoff:2000, render:50, store:200, catalogTick:15000, catalogTimeout:20000};
function clean(value) { return (value || "").replace(/\s+/g," ").trim(); }
function usable(button) {
    return !button.disabled && !button.hidden && button.isConnected !== false &&
        button.getAttribute?.("aria-disabled") !== "true" && !button.closest?.('[inert], [hidden], [aria-hidden="true"]') &&
        (!button.getClientRects || button.getClientRects().length > 0);
}
function questAction(button) {
    const attr = key => clean(button.getAttribute?.(key));
    const labels = [attr("aria-label"),attr("title"),clean(button.textContent)];
    if (labels.some(text => UI.platform.test(text))) return "manual";
    const kinds = new Set();
    for (const value of [attr("data-quest-action"),attr("data-action"),attr("data-testid")]) {
        const match = /^(?:quest[-_])?(accept|enroll|watch|launch|claim|close)(?:[-_](?:quest|video|reward|modal|dialog|button))*$/i.exec(value);
        if (match) kinds.add(match[1].toLowerCase().replace("enroll","accept"));
    }
    for (const [key,regex] of Object.entries(UI.labels)) if (labels.some(text => regex.test(text))) kinds.add(key);
    if (kinds.size > 1) return "manual";
    return [...kinds][0] || null;
}
function cardButtons(card) {
    return [...card.querySelectorAll(UI.buttons)].filter(button =>
        !button.closest?.('a[href], [role="dialog"], [role="menu"], [data-dql-control], [data-testid*="trailer" i]'));
}
function nativeAction(card,quest) {
    const actions = cardButtons(card).map(button => ({button,kind:questAction(button)}));
    if (actions.some(a => ["manual","launch","claim"].includes(a.kind))) return {reason:"check the platform or action"};
    const type = getQuestTask(quest);
    const valid = actions.filter(a => usable(a.button));
    const timed = a => a.kind === "watch" && ["aria-label","title","text"].some(key => {
        const label = clean(key === "text" ? a.button.textContent : a.button.getAttribute?.(key));
        return UI.labels.watch.test(label) && /\d/.test(label);
    });
    const accepts = valid.filter(a => a.kind === "accept");
    const watches = valid.filter(a => a.kind === "watch");
    const durations = watches.filter(timed);
    // A promotion and a native video control can both say "Watch". Only the
    // latter carries the quest duration. Never guess between equal actions.
    const primary = durations.length ? durations : watches.filter(a =>
        !/^watch now$/i.test(clean(a.button.textContent)) || !!a.button.getAttribute?.("data-quest-action"));
    if (consoleOnly(quest)) return {reason:"Console only"};
    if (!type) {
        const tasks = Object.keys(quest.config?.taskConfig?.tasks ?? quest.config?.taskConfigV2?.tasks ?? {});
        return {reason:"unsupported task (" + (tasks.join(", ") || "missing task data") + ")"};
    }
    const choices = laneFor(quest) === "video" ? [...accepts,...primary] : accepts;
    if (choices.length !== 1) return {reason:choices.length ? "multiple quest buttons" : "no available quest button"};
    return choices[0];
}
function questId(card) {
    const id = /^quest-(?:tile|card)-(.+)$/.exec(card.id || "")?.[1];
    const attr = card.getAttribute?.("data-quest-id");
    return id && attr && id !== attr ? null : id || attr;
}
function questHeading() {
    const titles = [...document.querySelectorAll(UI.headings)].filter(h => !h.closest?.('article,[role="dialog"],[role="article"]'));
    const labeled = titles.find(h => UI.title.test(clean(h.textContent)));
    if (labeled?.parentElement && labeled.parentElement !== document.body) return labeled.parentElement;
    const wrapper = document.querySelector('[data-testid="available-quests-heading"], [class*="headingWrapper"]');
    if (wrapper && !wrapper.closest?.(DIALOG)) return wrapper;
    const first = findQuestCards()[0];
    const grid = first && questCardTarget(first)?.parentElement;
    const previous = grid?.previousElementSibling;
    if (previous?.querySelector?.(UI.headings) && !previous.querySelector(UI.tile)) return previous;
    return null;
}
function cardCategory(buttons) {
    const actions = buttons.map(button => ({kind: questAction(button), enabled: !button.disabled && button.getAttribute?.("aria-disabled") !== "true"}));
    if (actions.some(action => action.kind === "claim")) return "claim";
    if (actions.some(action => action.kind === "launch")) return "other";
    if (actions.some(action => action.kind === "watch")) return "watch";
    if (actions.some(action => ["accept","manual"].includes(action.kind) && action.enabled)) return "accept";
    return "other";
}

function classifyQuestCard(card, quest) {
    const buttons = cardButtons(card);
    const category = cardCategory(buttons);
    if (category === "claim") return "claim";
    if (buttons.some(button => questAction(button) === "launch")) return "other";
    const status = quest?.userStatus ?? quest?.user_status;
    const knownStatus = !!quest && ("userStatus" in quest || "user_status" in quest || !!quest.config);
    if (status?.claimedAt || status?.claimed_at || status?.completedAt || status?.completed_at) return "other";
    const accepted = knownStatus ? !!(status?.enrolledAt || status?.enrolled_at)
        : !!card.querySelector?.('[role="progressbar"]');
    if (accepted) {
        const tasks = quest?.config?.taskConfig?.tasks ?? quest?.config?.taskConfigV2?.tasks ?? {};
        if (tasks.WATCH_VIDEO || tasks.WATCH_VIDEO_ON_MOBILE || category === "watch") return "watch";
        if (tasks.PLAY_ON_DESKTOP || tasks.STREAM_ON_DESKTOP || tasks.PLAY_ACTIVITY || category === "accept") return "play";
        // Recognize accepted game cards with only a game launch/download link.
        if (buttons.some(button => /\bplay\b|\bdownload\b|грати|грайте|завантажити|играть|скачать/i.test(button.textContent || ""))) return "play";
        return "other";
    }
    if (knownStatus) return category === "accept" ? "accept" : category === "watch" ? "watch" : "other";
    return category;
}

function findQuestCards() {
    const tiles = new Set([...document.querySelectorAll(UI.tile),...document.querySelectorAll(UI.extraTiles)]);
    if (tiles.size) return [...tiles].filter(card => !card.closest?.(DIALOG));
    const candidates = new Set();
    for (const button of document.querySelectorAll(UI.buttons)) {
        if (button.closest(`#${FILTER_ID}, #${PANEL_ID}, [role="dialog"]`) || !questAction(button)) continue;
        let node = button.parentElement;
        while (node && node !== document.body) {
            const className = typeof node.className === "string" ? node.className : "";
            if (/(?:quest(?:Tile|Card)|(?:tile|card)(?:Container|Wrapper)?_)/i.test(className) || node.tagName === "ARTICLE") {
                candidates.add(node); break;
            }
            // Semantic fallback for builds with renamed CSS modules. Never use
            // a page/grid containing several quest actions as a single card.
            const actions = cardButtons(node).filter(questAction);
            if (actions.length === 1 && node.querySelector('h2, h3, [role="heading"]') && node.querySelector('img, video')) {
                candidates.add(node); break;
            }
            node = node.parentElement;
        }
    }
    return [...candidates].filter(card => ![...candidates].some(other => other !== card && other.contains(card)));
}
function questCardTarget(card) {
    const parent = card.parentElement;
    // Discord's grid contains one plain wrapper per article. Hide the grid
    // item so excluded articles leave no empty cells. Never hide the grid.
    if (questId(card) && parent?.children?.length === 1 &&
        parent.children[0] === card && (parent.parentElement?.style?.getPropertyValue?.("--custom-min-quest-tile-width") || window.getComputedStyle?.(parent.parentElement || parent)?.display === "grid")) return parent;
    return card;
}
function cardInfo(card, quest) {
    const category = classifyQuestCard(card, quest);
    const status = quest?.userStatus ?? quest?.user_status;
    const tasks = quest?.config?.taskConfig?.tasks ?? quest?.config?.taskConfigV2?.tasks ?? {};
    const buttons = cardButtons(card);
    const launch = buttons.some(button => questAction(button) === "launch");
    const enrolled = status ? !!(status.enrolledAt || status.enrolled_at) : !!card.querySelector?.('[role="progressbar"]');
    const done = !!(status?.completedAt || status?.completed_at || status?.claimedAt || status?.claimed_at);
    const type = tasks.WATCH_VIDEO || tasks.WATCH_VIDEO_ON_MOBILE || category === "watch" ? "video"
        : Object.keys(tasks).length || category === "play" ? "game"
        : /дивитися|відео|watch|video/i.test(card.querySelector?.('[data-testid="quest-description"],p,[class*="description"]')?.textContent || "") ? "video" : "game";
    const state = category === "claim" ? "rewards" : launch || done ? "other"
        : enrolled ? "active" : category === "accept" || category === "watch" ? "new" : "other";
    return {state, type};
}
function formatSeconds(value) {
    const seconds = Math.max(0, Math.floor(value));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function newPlans(saved) {
    return Object.fromEntries(["video","game"].map(key => {
        const {count,until} = saved?.[key] || {};
        return [key,{count:Number.isSafeInteger(count) && count > 0 ? count : 0,
            until:Number.isSafeInteger(until) && until > Date.now() ? until : 0}];
    }));
}
function breakSeconds(settings,kind,done) {
    if (!settings?.safe) return 0;
    if (kind === "video") return settings.videoSeconds;
    const longer = settings.longBreak && done % settings.every === 0;
    return 60 * (longer ? Math.max(settings.longMinutes,settings.gameMinutes) : settings.gameMinutes);
}

class QuestSession {
    constructor(onFinish, onUpdate) {
        this.onFinish = onFinish; this.onUpdate = onUpdate; this.active = true;
        this.cleanups = new Set(); this.subscriptions = new Map(); this.failures = [];
        this.total = 0; this.remaining = 0; this.current = null;
        this.confirmed = new Set(); this.progress = null;
    }
    setQueue(quests) { this.pending = [...quests]; this.total = quests.length; this.remaining = quests.length; this.onUpdate(); }
    beginQuest(quest, remaining) {
        this.current = quest; this.remaining = remaining;
        this.pending = this.pending.filter(item => item.id !== quest.id);
        const tasks = quest.config.taskConfig?.tasks ?? quest.config.taskConfigV2?.tasks ?? {};
        this.task = QUEST_TASKS.find(key => tasks[key]);
        this.target = tasks[this.task]?.target || 0;
        this.progress = null;
        this.lastAdvance = Date.now(); this.lastSignal = this.lastAdvance; this.frozenVisual = null;
        this.readProgress(questStatus(quest));
        this.onUpdate();
    }
    readProgress(status, live = false) {
        if (!this.current || !status) return;
        const now = Date.now(); const previous = this.progress;
        const value = status.progress?.[this.task]?.value ?? (this.current.config.configVersion === 1 ? status.streamProgressSeconds : undefined);
        if (Number.isFinite(value)) this.progress = Math.min(this.target, Math.max(this.progress ?? 0, value));
        if (status.completedAt || status.completed_at) {
            this.progress = this.target; this.confirmed.add(this.current.id);
        }
        if (this.progress !== previous) this.lastAdvance = now;
        if (live || this.progress !== previous) this.lastSignal = now;
        if (live || this.progress !== previous) this.onUpdate();
    }
    visualProgress(now = Date.now()) {
        if (!this.active && this.frozenVisual) return this.frozenVisual;
        const limit = this.task === "WATCH_VIDEO" || this.task === "WATCH_VIDEO_ON_MOBILE" ? 20 : this.task === "PLAY_ACTIVITY" ? 60 : 90;
        const age = Math.max(0, (now - this.lastAdvance) / 1000);
        const waiting = this.active && age >= limit && !this.confirmed.has(this.current?.id);
        const confirmed = Number.isFinite(this.progress) ? this.progress : null;
        const extra = this.active && confirmed !== null ? Math.floor(Math.min(age, limit)) : 0;
        const estimated = confirmed === null ? null : Math.max(confirmed, Math.min(Math.max(0, this.target - 1), confirmed + extra));
        return {estimated, waiting, visualState: waiting ? (this.lastSignal > this.lastAdvance ? "Progress stalled" : "Waiting for update")
            : this.active && estimated >= this.target - 1 && !this.confirmed.has(this.current?.id) ? "Waiting for completion" : ""};
    }
    refreshProgress() {
        if (!this.active || !this.current) return;
        try {
            const store = BdApi.Webpack?.getStore?.("QuestsStore");
            const quest = store?.getQuest?.(this.current.id) ?? store?.quests?.get?.(this.current.id);
            this.readProgress(questStatus(quest));
        } catch {}
    }
    estimatedSeconds() {
        if (!this.active) return 0;
        const remaining = quest => {
            const tasks = quest.config.taskConfig?.tasks ?? quest.config.taskConfigV2?.tasks ?? {};
            const task = QUEST_TASKS.find(key => tasks[key]);
            const target = Number(tasks[task]?.target);
            if (!Number.isFinite(target)) return null;
            const status = quest.userStatus || {};
            const value = quest === this.current ? this.progress : status.progress?.[task]?.value ?? (quest.config.configVersion === 1 ? status.streamProgressSeconds : 0);
            return Math.max(0, target - (Number(value) || 0));
        };
        const values = [...(this.current ? [this.current] : []), ...(this.pending || [])].map(remaining);
        let wait = this.waitSeconds();
        for (let i=1; i<values.length; i++) wait += breakSeconds(this.policy,this.kind,this.plan.count+i);
        return values.some(value => value === null) ? null : values.reduce((sum, value) => sum + value, wait);
    }
    breakText() {
        return (this.kind === "video" ? "Video" : "Game") + " break · " + formatSeconds(this.waitSeconds());
    }
    waitSeconds() {
        return Math.max(0,Math.ceil(((this.plan?.until || 0)-Date.now())/1000));
    }
    clearQuest() {
        for (const cleanup of this.cleanups) {
            try { cleanup(); } catch (failure) { console.error("[" + NAME + "] Cleanup:", failure); }
        }
        this.cleanups.clear(); this.subscriptions.clear();
    }
    failQuest(quest, error, next) {
        if (!this.active || this.current?.id !== quest.id) return;
        const name = quest.config?.messages?.questName || quest.id;
        const detail = String(error?.message || "Unknown error").slice(0, 180);
        this.failures.push({id:quest.id,name,detail});
        console.error("[" + NAME + "] Skipping quest " + quest.id + ":", error);
        this.clearQuest(); this.onUpdate();
        if (error?.status === 429) this.onLimit(error);
        if (this.safe || error?.status === 429 || error?.status === 401) { this.pauseOnError?.(); return; }
        next();
    }
    cleanup(fn) { this.cleanups.add(fn); }
    sleep(ms) {
        return new Promise((resolve, reject) => {
            if (!this.active) return reject(new Error("Run stopped."));
            const cancel = () => { clearTimeout(timer); reject(new Error("Run stopped.")); };
            const timer = setTimeout(() => { this.cleanups.delete(cancel); resolve(); }, ms);
            this.cleanup(cancel);
        });
    }
    request(api, method, args) {
        return new Promise((resolve, reject) => {
            if (!this.active) return reject(new Error("Run stopped."));
            const current = this.current;
            const cancel = () => reject(new Error("Run stopped.")); this.cleanup(cancel);
            Promise.resolve().then(() => {
                if (!this.active || this.current !== current || !this.valid()) throw new Error("Run stopped.");
                return api[method](...args);
            }).then(result => {
                this.cleanups.delete(cancel);
                if (!this.active || !this.valid() || this.current !== current) return reject(new Error("Run stopped."));
                if (this.active && this.current && args[0]?.url?.startsWith(`/quests/${this.current.id}/`)) this.readProgress(result?.body?.userStatus || result?.body, true);
                if (this.active) resolve(result); else reject(new Error("Run stopped."));
            }, error => { this.cleanups.delete(cancel); reject(error); });
        });
    }
    subscribe(dispatcher, event, fn, questId, onError) {
        const wrapped = data => {
            if (!this.active || !this.valid() || this.current?.id !== questId || (data?.questId != null && data.questId !== questId)) return;
            try { this.readProgress(data.userStatus, true); fn(data); } catch (error) { onError(error); }
        };
        const remove = () => dispatcher.unsubscribe(event, wrapped);
        this.subscriptions.set(fn, remove); this.cleanup(remove); dispatcher.subscribe(event, wrapped);
    }
    unsubscribe(dispatcher, event, fn) {
        const remove = this.subscriptions.get(fn);
        if (remove) { remove(); this.cleanups.delete(remove); this.subscriptions.delete(fn); }
    }
    finish(reason = "done", error) {
        if (!this.active) return;
        this.frozenVisual = this.visualProgress();
        this.active = false;
        this.clearQuest(); this.onFinish(reason, error);
    }
    fail(error) { this.finish("error", error); }
}

class ParallelSession {
    constructor(onFinish, onUpdate) {
        this.onFinish = onFinish; this.onUpdate = onUpdate;
        this.active = true; this.starting = true; this.children = []; this.results = [];
    }
    get total() { return this.children.reduce((sum, child) => sum + child.total, 0); }
    get failures() { return this.children.flatMap(child => child.failures); }
    get processed() {
        return this.children.reduce((sum, child) => sum + (!child.active ? child.total :
            child.total - child.remaining - (child.current ? 1 : 0)), 0);
    }
    get runningNames() {
        return this.children.filter(child => child.active && child.current)
            .map(child => `${child.lane}: ${child.current.config?.messages?.questName || child.current.id}`);
    }
    makeChild(kind) {
        const child = new QuestSession((reason,error) => {
            this.results.push({reason,error}); this.onUpdate(); this.checkFinished();
        }, () => this.onUpdate());
        const lane = kind === "video" ? "Video" : "Game / activity";
        Object.assign(child,this.options,{lane,kind,plan:this.options.plans[kind],pauseOnError:() => this.finish("paused")});
        this.children.push(child);
        return child;
    }
    append(quests) {
        if (!this.active || !this.options.valid()) return;
        this.starting = true;
        try {
            for (const kind of ["video","game"]) {
                const additions = quests.filter(q => laneFor(q) === kind);
                if (!this.active || !additions.length) continue;
                const busy = this.children.find(c => c.active && c.kind === kind);
                if (busy) busy.enqueue(additions);
                else {
                    const empty = this.children.findIndex(c => c.kind === kind && !c.active && !c.total);
                    if (empty !== -1) this.children.splice(empty,1);
                    const child = this.makeChild(kind);
                    try { runOriginalScript(child,kind,additions.map(q => q.id)); }
                    catch (error) { child.fail(error); }
                }
            }
        } finally { this.starting = false; this.onUpdate(); this.checkFinished(); }
    }
    launch(selection, options) {
        this.options = options;
        this.makeChild("video"); this.makeChild("game");
        for (const child of this.children) {
            if (!this.active) break;
            try { runOriginalScript(child, child.kind, selection); }
            catch (error) { child.fail(error); }
        }
        this.starting = false; this.onUpdate(); this.checkFinished();
    }
    checkFinished() {
        if (!this.active || this.starting || this.children.some(child => child.active)) return;
        this.active = false;
        const error = this.results.find(result => result.error)?.error;
        this.onFinish(error ? "error" : this.total ? "done" : "empty", error);
    }
    finish(reason) {
        if (!this.active) return;
        this.finalEstimate = this.estimatedSeconds();
        this.active = false;
        for (const child of this.children) child.finish("stopped");
        this.onFinish(reason);
    }
    estimatedSeconds() {
        if (!this.active && this.finalEstimate !== undefined) return this.finalEstimate;
        const values = this.children.map(child => child.estimatedSeconds());
        return values.some(value => value === null) ? null : Math.max(0, ...values);
    }
}

module.exports = class DiscordQuestLauncher {
    start() {
        if (this.enabled) return;
        this.enabled = true;
        this.pendingBatch = null; this.pickerOpen = false;
        this.excluded = new Set(); this.cardChecks = new Map();
        this.owner = this.currentUserId(); this.hadAccount = !!this.owner; this.adding = false; this.retryIds = []; this.lastResult = ""; this.lastProgress = []; this.lastDetail = "";
        this.lastRunSelection = null; this.activeQueue = null; this.restoreQueue();
        this.updateOwner = {}; this.updateCandidate = null; this.updateChecking = false; this.updateWriting = false;
        this.checkPluginUpdate();
        this.updateCheckTimer = setInterval(() => this.checkPluginUpdate(), 4 * 60 * 60 * 1000);
        const savedUI = BdApi.Data?.load(NAME, "uiSettings");
        this.uiSettings = {state: savedUI?.state || "all", newQuestFilters: loadNewQuestFilters(savedUI?.newQuestFilters)};
        if (!["all", "new", "active", "rewards"].includes(this.uiSettings.state)) this.uiSettings.state = "all";
        this.noticeSettings = this.loadNoticeSettings();
        this.loadAuto();
        this.noticeHistory = BdApi.Data?.load(NAME, "noticeHistory") || {};
        this.noticeCards = new Map(); this.systemNotices = new Map(); this.rewardHints = new Set();
        this.pollFailures = 0; this.pollStatus = "Waiting for the first check"; this.nextPoll = 0; this.catalog = null;
        this.noticeVisibilityListener = () => {
            this.checkNotices(); this.pollCatalog(); this.resumeSaved(); this.tickAuto();
        };
        this.onBackground = () => {
            clearTimeout(this.blurTimer);
            this.blurTimer = setTimeout(() => {
                this.blurTimer = null;
                if (this.enabled) { this.resumeSaved(); this.tickAuto(); }
            },750);
        };
        window.addEventListener("blur",this.onBackground);
        this.onOffline = () => { this.cancelAcceptance(); this.session?.finish("paused"); this.setPollStatus("Offline · queue paused"); };
        this.onOnline = () => { this.pollCatalog(); this.scheduleRender(); };
        window.addEventListener("online", this.onOnline);
        window.addEventListener("offline", this.onOffline);
        this.onUserChange = () => { this.syncAccount(); this.scheduleRender(); };
        this.onStoreChange = () => {
            if (!this.enabled || this.storeTimer != null) return;
            this.storeTimer = setTimeout(() => {
                this.storeTimer = null;
                this.checkNotices(); this.scheduleRender(); this.tickAuto();
            }, TIMING.store);
        };
        this.bindStores();
        document.addEventListener?.("visibilitychange", this.noticeVisibilityListener);
        this.restartNoticeChecks(); this.checkNotices(); this.pollCatalog();
        BdApi.DOM.addStyle(NAME, `
            #${PANEL_ID} [hidden], #${PANEL_ID}[hidden] { display:none !important; }
            #${PANEL_ID} .dql-eta { color: var(--text-secondary,var(--text-muted,#b5bac1)); font-size: 12px; margin-top: 4px; }
            #${PANEL_ID} .dql-track { position: relative; height: 6px; border-radius: 4px; overflow: hidden; margin-top: 5px; background: var(--background-modifier-accent,#454550); }
            #${PANEL_ID} .dql-track span { position: absolute; inset: 0 auto 0 0; transition: width .8s linear; border-radius: inherit; }
            #${PANEL_ID} .dql-track .dql-estimated { background: var(--brand-500,#5865f2); opacity: .4; }
            #${PANEL_ID} .dql-track .dql-confirmed { background: var(--brand-500,#5865f2); }
            #${PANEL_ID} .dql-progress-row[data-waiting="true"] { color: var(--status-warning,#f0b232); }
            #${PANEL_ID} .dql-progress-row[data-waiting="true"] .dql-track span { background: var(--status-warning,#f0b232); }
            #${PANEL_ID} .dql-state { font-size: 11px; margin-top: 3px; }
            [class*="contentWrapper_"]:has(> [data-dql-heading="true"] + #${PANEL_ID}) { padding-block-start:16px; }
            [data-dql-heading="true"]:has(+ #${PANEL_ID}) {
                flex-wrap:wrap; gap:8px 12px; padding:0; margin-block-end:12px;
            }
            [class*="heroWrapper_"]:has(+ [data-dql-heading="true"]) { display:none !important; }
            #${FILTER_ID} { display: flex; gap: 4px; flex-wrap: wrap; margin-left: auto;
                padding: 0; background: transparent; }
            #${FILTER_ID} button { padding: 7px 10px; border: 0; border-radius: 7px; cursor: pointer;
                font: 13px/1.4 var(--font-primary, sans-serif); color: var(--text-normal, #fff); background: transparent; }
            #${FILTER_ID} button:hover { background: var(--background-modifier-hover,#ffffff12); }
            #${FILTER_ID} button[aria-pressed="true"] { background: var(--background-modifier-selected,#ffffff20); box-shadow: inset 0 -2px var(--brand-400,#7983f5); }
            #${FILTER_ID} button:focus-visible { outline: 2px solid var(--brand-500, #5865f2); }
            [data-dql-filter-hidden="true"] { display: none !important; }
            #dql-reminders { position:fixed; top:48px; right:20px; z-index:2147483646; display:flex; flex-direction:column; gap:12px; width:min(360px,calc(100vw - 48px)); max-height:calc(100vh - 72px); overflow:auto; }
            body:has(.dql-settings) #dql-reminders { width:min(304px,calc(100vw - 48px)); }
            #dql-reminders .dql-notice { position:relative; overflow:hidden; padding:16px; border-radius:12px; border:1px solid var(--background-modifier-accent,#454550); background:var(--background-floating,#232428); color:var(--text-normal,#fff); box-shadow:0 6px 24px #0005; font:14px/1.5 var(--font-primary,sans-serif); }
            #dql-reminders .dql-source, .dql-reward-hint .dql-source { color:var(--text-muted,#b5bac1); font-size:11px; margin-bottom:5px; }
            #dql-reminders .dql-notice-title { font-weight:600; font-size:16px; }
            #dql-reminders .dql-notice-copy { color:var(--text-muted,#b5bac1); margin-top:5px; overflow-wrap:anywhere; }
            #dql-reminders .dql-notice-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
            #dql-reminders button { padding:7px 10px; border:0; border-radius:6px; background:var(--background-modifier-accent,#454550); color:inherit; cursor:pointer; font:inherit; font-size:12px; }
            #dql-reminders button:first-child { background:var(--brand-500,#5865f2); color:#fff; }
            #dql-reminders button:focus-visible { outline:2px solid var(--brand-500,#5865f2); outline-offset:2px; }
            #dql-reminders .dql-notice-title { padding-right:24px; }
            #dql-reminders .dql-close { position:absolute; top:8px; right:8px; background:transparent; padding:3px 7px; font-size:18px; }
            #dql-reminders .dql-lifetime { height:3px; position:absolute; bottom:0; left:0; right:0; background:var(--background-modifier-accent,#454550); }
            #dql-reminders .dql-lifetime span { display:block; height:100%; background:var(--brand-500,#5865f2); transform-origin:left; transition:transform .1s linear; }
            @media (prefers-reduced-motion:reduce) { #dql-reminders .dql-lifetime span { transition:none; } }
            .dql-reward-hint { padding:12px; margin-top:16px; border-radius:8px; background:var(--background-secondary,#232428); border-left:3px solid var(--brand-500,#5865f2); color:var(--text-normal,#fff); font:13px/1.5 var(--font-primary,sans-serif); }
            #${PANEL_ID} { margin:0; padding:12px; border:1px solid var(--background-modifier-accent,#454550); border-radius:12px;
                background:var(--background-secondary,#232428); color:var(--header-primary,var(--text-normal,#f2f3f5)); font:14px/1.4 var(--font-primary,sans-serif); }
            #${PANEL_ID} .dql-next { margin:0; color:var(--text-secondary,var(--header-secondary,#b5bac1)); }
            #${PANEL_ID} .dql-toolbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px; }
            #${PANEL_ID} .dql-actions { display:flex; flex-wrap:wrap; gap:6px; }
            #${PANEL_ID} + :has(:is(${UI.tile}, ${UI.extraTiles})) {
                padding:0; margin-block-start:16px; gap:16px;
            }
            #${PANEL_ID} button[data-primary="true"]:not(:disabled) { background:var(--brand-600,#4752c4); color:#fff; border-color:transparent; }
            #${PANEL_ID} button[data-primary="true"]:not(:disabled):hover { background:var(--brand-700,#3c45a5); }
            #${PANEL_ID} .dql-picker { margin-top:10px; }
            #${PANEL_ID} .dql-picker-filters { display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px; }
            #${PANEL_ID} .dql-picker-filters label { display:flex; align-items:center; gap:8px; min-width:0; }
            #${PANEL_ID} select { max-width:100%; min-width:0; padding:5px 8px; border:1px solid var(--background-modifier-accent,#454550);
                border-radius:6px; background:var(--background-tertiary,#1e1f22); color:inherit; font:inherit; }
            #${PANEL_ID} .dql-picker-list { margin:8px 0 0; padding:0; list-style:none; max-height:210px; overflow:auto; }
            #${PANEL_ID} .dql-picker-list li { display:flex; flex-wrap:wrap; justify-content:space-between; gap:2px 12px;
                padding:6px 0; border-top:1px solid var(--background-modifier-accent,#454550); }
            #${PANEL_ID} .dql-picker-list small { color:var(--text-secondary,var(--header-secondary,#b5bac1)); font-size:12px; }
            #${PANEL_ID} .dql-picker-note { margin:6px 0 0; color:var(--text-secondary,var(--header-secondary,#b5bac1)); font-size:12px; }
            #${PANEL_ID} .dql-progress { display:block; margin-top:12px; padding:12px; border-radius:9px;
                background:var(--background-tertiary,#1e1f22); font-size:13px; font-variant-numeric:tabular-nums; }
            #${PANEL_ID} .dql-progress-row { margin-top:14px; }
            #${PANEL_ID} .dql-quest-name { font-weight:600; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
            #${PANEL_ID} .dql-row-top { display:flex; justify-content:space-between; align-items:baseline; gap:16px; }
            #${PANEL_ID} .dql-row-time { color:var(--text-muted); flex-shrink:0; font-size:12px; }
            #${PANEL_ID} .dql-state { font-size:12px; }
            #${PANEL_ID} .dql-errors { margin-top:12px; padding:10px 12px; border-radius:8px; background:var(--background-modifier-accent); font-size:12px; }
            #${PANEL_ID} .dql-errors summary { cursor:pointer; color:var(--status-danger,#f23f43); }
            #${PANEL_ID} .dql-errors pre { white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; color:var(--text-muted); }
            #${PANEL_ID} button { max-width:100%; min-height:36px; padding:6px 12px; border:1px solid var(--background-modifier-accent,#454550);
                border-radius:7px; background:var(--background-secondary,#232428); color:inherit; font:inherit; font-size:13px; font-weight:600;
                white-space:normal; text-align:left; cursor:pointer; }
            #${PANEL_ID} button:not(:disabled):hover { background:var(--background-modifier-hover,#ffffff18); }
            #${PANEL_ID} button:focus-visible { outline:2px solid var(--brand-400,#7983f5); outline-offset:2px; }
            #${PANEL_ID} button:disabled { opacity:.65; cursor:default; }
            #dql-reminders button:first-child { background:var(--background-modifier-accent,#454550); color:inherit; }
            .dql-panel,.dql-settings,#dql-reminders {
                --ql-line:color-mix(in srgb,currentColor 11%, transparent);
                --ql-tint:color-mix(in srgb,currentColor 5%, transparent);
                --ql-dim:var(--text-secondary,var(--header-secondary,#b5bac1));
                --ql-base:var(--background-base-low,var(--background-secondary,#232428));
                --ql-mint:var(--text-positive,#55dbac);
                --ql-brand:#5865f2;
            }
            #${PANEL_ID},#dql-reminders .dql-notice {
                background:linear-gradient(115deg,#6975ff12,transparent 58%),var(--ql-base);
                padding:16px 18px; border-radius:16px; border:1px solid var(--ql-line);
                box-shadow:0 2px 4px #0001; box-sizing:border-box;
            }
            #${PANEL_ID} { margin:0 0 16px; container-type:inline-size; }
            #${PANEL_ID} .dql-brand,.dql-settings header { display:flex;align-items:center;gap:12px;min-width:0; }
            .dql-brand-copy { display:flex;align-items:center;flex-wrap:wrap;gap:3px 9px;min-width:0; }
            .dql-mark { display:grid;place-items:center;width:40px;height:40px;flex:none;border-radius:12px;
                background:linear-gradient(140deg,#919aff,#5865f2 55%,#4747bc);box-shadow:inset 0 1px 0 #ffffff40,0 3px 10px #30389733; }
            .dql-mark::before { content:"";display:block;width:24px;height:24px;background:white;
                clip-path:polygon(6% 12%,30% 12%,57% 50%,30% 88%,6% 88%,33% 50%,6% 12%,44% 12%,68% 12%,95% 50%,68% 88%,44% 88%,71% 50%,44% 12%); }
            .dql-title,.dql-settings h2 { font-size:17px;font-weight:700;letter-spacing:-.35px;line-height:1.25;margin:0; }
            #${PANEL_ID} .dql-next { flex-basis:100%;font-size:12px;color:var(--ql-dim); }
            .dql-mode,.dql-type { display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;
                line-height:18px;padding:1px 8px;border-radius:6px;background:var(--ql-tint); }
            .dql-mode[data-safe=true] { color:var(--ql-mint); background:color-mix(in srgb,var(--ql-mint) 11%,transparent); }
            .dql-mode::before {content:"";width:6px;height:6px;border-radius:50%;background:currentColor;}
            #${PANEL_ID} button,.dql-settings button,#dql-reminders button {
                background:var(--ql-tint);border:1px solid var(--ql-line);color:inherit;cursor:pointer;
                border-radius:9px;padding:8px 13px;font:600 13px/1.4 var(--font-primary,sans-serif);transition:background .15s;
            }
            #${PANEL_ID} .dql-actions { gap:8px; }
            #${PANEL_ID} button[data-primary=true],.dql-settings .dql-test,#dql-reminders .dql-notice-actions button:last-child {
                background:var(--ql-brand);color:white;border-color:#ffffff12;box-shadow:inset 0 1px 0 #fff1;
            }
            #${PANEL_ID} .dql-start::before { content:"";display:inline-block;vertical-align:0;margin-right:8px;
                border:5px solid transparent;border-left:8px solid currentColor;border-right:0; }
            #${PANEL_ID} button:disabled {opacity:.48;}
            #${PANEL_ID} .dql-stop:hover { color:var(--text-danger,#ffa1a1); }
            #${PANEL_ID} .dql-picker,.dql-queue { margin-top:14px;padding-top:13px;border-top:1px solid var(--ql-line); }
            #${PANEL_ID} .dql-picker-filters label,.dql-settings .dql-field {font-size:13px;color:var(--ql-dim);}
            #${PANEL_ID} select,.dql-settings input[type=number] {
                border:1px solid var(--ql-line);padding:7px 10px;background:var(--background-base-lowest,var(--background-tertiary,#1b1c20));
                color:var(--text-normal,#eee);font:500 13px var(--font-primary,sans-serif);border-radius:8px;
            }
            .dql-all { margin-left:auto;cursor:pointer; }
            .dql-all input,.dql-select input {width:18px;height:18px;accent-color:#5865f2;cursor:pointer;margin:0;}
            [data-dql-selectable] {position:relative;}
            [data-dql-selectable]:has(> .dql-select input:checked) {outline:2px solid #7983f5;outline-offset:1px;}
            .dql-select {position:absolute;top:10px;left:10px;z-index:3;background:#17181ed9;border:1px solid #ffffff30;
                padding:6px;border-radius:9px;display:flex;cursor:pointer;box-shadow:0 2px 6px #0002;}
            #${PANEL_ID} .dql-progress { background:var(--ql-tint);padding:14px;border-radius:12px; }
            #${PANEL_ID} .dql-track { height:7px; margin:8px 0 5px;background:var(--ql-line); }
            #${PANEL_ID} .dql-state {color:var(--ql-dim);}
            #${PANEL_ID} .dql-track .dql-confirmed,#dql-reminders .dql-lifetime span { background:linear-gradient(90deg,#6876fa,#9c93ff); }
            .dql-queue summary { font-size:13px;font-weight:600;cursor:pointer; }
            .dql-queue-items { max-height:220px;overflow:auto; }
            .dql-item { display:flex;align-items:center;gap:10px;padding:9px 0;font-size:13px; }
            .dql-item strong {flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
            .dql-item small {color:var(--ql-dim);}
            #${PANEL_ID} .dql-item button {flex:none;min-height:26px;padding:4px 10px;font-size:12px;}
            #${FILTER_ID} {gap:3px;background:var(--background-modifier-accent,#ffffff0d);border-radius:11px;padding:3px;}
            #${FILTER_ID} button {font-weight:550;border-radius:8px;}
            #${FILTER_ID} button[aria-pressed=true] { background:var(--background-floating,#36373e);box-shadow:0 1px 4px #0002; }
            .dql-settings { padding:6px;max-width:680px;box-sizing:border-box;container-type:inline-size;color:var(--text-normal,#eee);font:14px/1.45 var(--font-primary,sans-serif); }
            .dql-settings header {margin:4px 4px 14px;}
            .dql-settings .dql-section {background:var(--ql-base);margin:0 0 8px;border:1px solid var(--ql-line);border-radius:12px;}
            .dql-settings .dql-section[open] {border-color:color-mix(in srgb,var(--ql-brand) 48%,var(--ql-line));}
            .dql-settings summary {display:flex;align-items:center;gap:12px;list-style:none;padding:12px 14px;cursor:pointer;border-radius:11px;}
            .dql-settings summary::-webkit-details-marker {display:none;}
            .dql-settings summary:hover {background:var(--ql-tint);}
            .dql-settings .dql-section[open] summary {background:linear-gradient(100deg,#6975ff1f,transparent);border-radius:11px 11px 0 0;}
            .dql-settings summary::after {content:"";display:block;width:7px;height:7px;flex:none;margin:0 4px;
                border:solid var(--ql-dim);border-width:0 2px 2px 0;transform:rotate(-45deg);}
            .dql-settings .dql-section[open] summary::after {transform:rotate(45deg);margin-top:-4px;}
            .dql-settings .dql-caption {flex:1;min-width:0;display:grid;gap:2px;}
            .dql-settings .dql-caption strong {font-size:14px;font-weight:650;}
            .dql-settings .dql-caption small {line-height:1.4;font-size:12px;color:var(--ql-dim);overflow-wrap:anywhere;}
            .dql-settings .dql-badge {background:var(--ql-tint);color:var(--ql-dim);border-radius:6px;padding:2px 8px;font:600 12px/18px var(--font-primary,sans-serif);}
            .dql-settings .dql-badge[data-on=true] {color:var(--ql-mint);background:color-mix(in srgb,var(--ql-mint) 11%,transparent);}
            .dql-settings .dql-body {border-top:1px solid var(--ql-line);margin:0 14px;padding:2px 0 12px;}
            .dql-settings .dql-body > .dql-tools {margin-top:10px;}
            .dql-settings .dql-help {padding:0 0 6px;}
            .dql-settings .dql-help strong {color:var(--text-normal,#eee);font-weight:600;}
            @container (max-width:400px) {
                .dql-settings .dql-field:has(input[type=range]) {flex-wrap:wrap;}
                .dql-settings .dql-sub {padding-left:8px;}
                .dql-settings summary {gap:8px;padding:10px;}
                .dql-settings .dql-body {margin:0 10px;}
            }
            .dql-settings [hidden] {display:none!important;}
            .dql-breaks {display:flex;flex-wrap:wrap;gap:10px;}
            .dql-break {display:flex;align-items:center;gap:12px;justify-content:space-between;flex:1 1 240px;
                background:var(--ql-tint);border-radius:10px;padding:8px 10px;margin-top:10px;font-size:13px;font-variant-numeric:tabular-nums;}
            #${PANEL_ID} .dql-break button,#${PANEL_ID} .dql-priority {color:var(--ql-mint);background:color-mix(in srgb,var(--ql-mint) 10%,transparent);}
            .dql-settings .dql-options {display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 12px;}
            .dql-settings .dql-options button {font-size:12px;min-height:30px;padding:5px 10px;border-radius:15px;}
            .dql-settings button[aria-pressed=true] {background:var(--ql-brand);color:white;}
            .dql-settings button:disabled {opacity:.5;cursor:default;}
            .dql-settings .dql-sub {border-left:2px solid var(--ql-line);padding-left:14px;margin:4px 0 12px;}
            .dql-settings .dql-auto {padding:8px 0 2px;}
            .dql-settings .dql-auto p {margin-bottom:8px;}
            .dql-settings .dql-auto .dql-tools {margin-top:8px;}
            .dql-settings p {margin:2px 0;color:var(--ql-dim);font-size:12px;}
            .dql-settings .dql-field {display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--ql-line);}
            .dql-settings .dql-field:last-child {border-bottom:0;padding-bottom:2px;}
            .dql-settings .dql-field strong {font-weight:550;color:var(--text-normal,#eee);}
            .dql-settings input[type=checkbox] {appearance:none;flex:none;width:38px;height:22px;box-sizing:border-box;
                margin:0;padding:3px;border-radius:14px;border:0;background:#74767e;cursor:pointer;}
            .dql-settings input[type=checkbox]::before {content:"";display:block;width:16px;height:16px;border-radius:50%;background:white;transition:transform .15s;}
            .dql-settings input[type=checkbox]:checked {background:var(--ql-brand);}
            .dql-settings input[type=checkbox]:checked::before {transform:translateX(16px);}
            .dql-settings input[type=number] {width:64px;}
            .dql-settings input[type=range] {max-width:110px;accent-color:var(--ql-brand);}
            .dql-settings .dql-tools {display:flex;flex-wrap:wrap;gap:8px;align-items:center;}
            .dql-settings .dql-sync {font-size:12px;color:var(--ql-dim);padding:10px 12px;background:var(--ql-tint);border-radius:9px;margin:10px 0 0;}
            .dql-settings button:hover,#dql-reminders button:hover {filter:brightness(1.14);}
            .dql-settings :focus-visible,.dql-panel :focus-visible {outline:2px solid #919aff;outline-offset:2px;}
            #dql-reminders .dql-notice {box-shadow:0 8px 30px #0004;background:linear-gradient(130deg,#6876fa20,transparent 70%),var(--background-floating,#232428);}
            #dql-reminders .dql-source {font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--ql-dim);}
            #dql-reminders .dql-notice-actions button {padding:6px 8px;font-size:12px;}
            #dql-reminders .dql-notice-actions button:last-child {margin-left:auto;}
            @container (max-width:560px) {
                .dql-actions {width:100%;}
                .dql-actions button {flex:auto;text-align:center!important;}
                .dql-all {margin-left:0;}
                .dql-row-top {flex-wrap:wrap;gap:3px!important;}
                .dql-picker-filters label {flex:1 1 100%;}
                .dql-picker-filters select {flex:1;}
                .dql-item small {display:none;}
            }
            @media(prefers-reduced-motion:reduce) { #${PANEL_ID} .dql-track span,.dql-settings input::before {transition:none;} }
        `);
        this.observer = new MutationObserver(records => {
            if (!this.enabled || !this.isQuestsPage()) return;
            if (records?.every(r => r.target.closest?.("#" + PANEL_ID + ", #" + FILTER_ID + ", #dql-reminders, .dql-select"))) return;
            this.scheduleRender();
        });
        this.routeListener = () => this.scheduleRender();
        window.addEventListener("popstate", this.routeListener);
        this.routeTimer = setInterval(() => {
            if (this.route !== window.location.pathname || this.owner !== this.currentUserId()) this.render();
            this.resumeSaved();
            this.tickAuto();
            if (this.session?.active) {
                for (const child of this.session.children) {
                    if (child.active && child.resumeNow && !child.waitSeconds()) child.resumeNow();
                    if (child.active && child.breakLabel) setText(child.breakLabel,child.breakText());
                    if (!child.active || child.transitioning) continue;
                    child.refreshProgress();
                    if (child.current && child.visualProgress().waiting && child.safe &&
                        (Date.now() - child.lastSignal >= 90000 || Date.now() - child.lastAdvance >= Math.max(120000,(child.target + 30)*1000))) {
                        this.session?.finish("paused");
                        this.lastDetail = "No recent progress. Check Discord before resuming, or skip this quest.";
                        this.render(); break;
                    }
                }
                if (this.panel?.isConnected && this.session) this.renderProgress(this.session);
            }
        }, 1000);
        this.render();
    }
    onSwitch() { this.scheduleRender(); }
    scheduleRender() {
        if (!this.enabled || this.renderTimer != null) return;
        this.renderTimer = setTimeout(() => { this.renderTimer = null; this.render(); }, TIMING.render);
    }
    isQuestsPage() { return UI.route.test(window.location.pathname); }
    render() {
        if (!this.enabled) return;
        this.syncAccount();
        if (this.route !== window.location.pathname || this.observing !== this.isQuestsPage()) {
            this.route = window.location.pathname; this.observer?.disconnect();
            this.observing = this.isQuestsPage();
            if (this.observing) this.observer?.observe(document.body, {childList:true, subtree:true});
        }
        if (this.observing) this.inspectRewardModals();
        if (!this.isQuestsPage()) {
            this.panel?.remove(); this.panel = null;
            this.filterBar?.remove(); this.filterBar = null; this.restoreCards(); return;
        }
        if (!this.panel?.isConnected) {
            document.getElementById(PANEL_ID)?.remove();
            this.createQuestPanel();
        }
        const counts = this.renderFilters();
        const heading = this.filterHeading;
        if (heading?.parentElement?.insertBefore) {
            if (heading.nextSibling !== this.panel) heading.parentElement.insertBefore(this.panel, heading.nextSibling);
        } else if (heading && !this.panel.isConnected) {
            heading.append(this.panel);
        }
        this.panel.hidden = !heading?.isConnected;
        this.renderQuestActions(counts);
        this.renderProgress(this.session);
        if (!this.picker.hidden || this.pendingBatch) this.progress.hidden = true;
        const session = this.session;
        const running = !!session?.active;
        const detail = running ? session.failures.map(item => item.name + ": " + item.detail).join("\n") : this.lastDetail;
        this.errorDetails.hidden = !detail || !this.picker.hidden || !!this.pendingBatch;
        if (!detail) this.errorDetails.open = false;
        setText(this.errorCopy, detail || "");
    }
    createQuestPanel() {
        const panel = element("section","dql-panel"); panel.id = PANEL_ID;
        panel.setAttribute("aria-label", "Discord Quest Launcher");
        const toolbar = element("div","dql-toolbar"), brand = element("div","dql-brand");
        this.mode = element("span","dql-mode");
        this.nextStep = element("p","dql-next"); this.nextStep.setAttribute("role","status");
        const heading = element("div","dql-brand-copy");
        heading.append(element("strong","dql-title","Quest Launcher"),this.mode,this.nextStep);
        brand.append(element("span","dql-mark"),heading);
        const actions = element("div","dql-actions");
        this.button = control("",() => this.runPrimaryAction());
        this.startNow = control("Accept & Start",() => this.acceptNewQuests(true),"dql-start");
        this.pickButton = control("Choose more",() => {
            this.adding = !this.adding;
            this.selectQuestFilter("new");
        });
        this.retry = control("Retry failed",() => { if (this.retryIds.length) this.execute(this.retryIds); });
        this.stopButton = control("Stop",() => {
            if (!this.acceptingQuests) return this.endQueue();
            if (this.acceptRun?.automatic) this.disableAuto();
            this.cancelAcceptance();
            if (this.session?.active) this.endQueue();
        },"dql-stop");
        actions.append(this.pickButton,this.retry,this.stopButton,this.button,this.startNow);
        toolbar.append(brand,actions);
        this.progress = element("div","dql-progress"); this.progressSummary = null; this.progressSignature = null;
        this.breaks = element("div","dql-breaks");
        this.queue = element("details","dql-queue"); this.queueTitle = element("summary","");
        this.queueItems = element("div","dql-queue-items"); this.queue.append(this.queueTitle,this.queueItems);
        this.queueSignature = null; this.queueSession = null;
        this.errorDetails = element("details","dql-errors");
        this.errorCopy = element("pre","");
        this.errorDetails.append(element("summary","","View quest errors"),this.errorCopy);
        this.picker = this.createQuestPicker();
        panel.append(toolbar,this.picker,this.progress,this.breaks,this.queue,this.errorDetails);
        this.panel = panel;
    }
    createQuestPicker() {
        const picker = document.createElement("div"); picker.className = "dql-picker";
        const filters = document.createElement("div"); filters.className = "dql-picker-filters";
        this.pickerSelects = new Map();
        for (const [group, {label, options}] of Object.entries(NEW_QUEST_FILTERS)) {
            const row = document.createElement("label");
            const name = document.createElement("span"); name.textContent = label;
            const select = document.createElement("select");
            const any = document.createElement("option"); any.value = ""; any.textContent = group === "reward" ? "Any reward" : "Any type";
            select.append(any);
            for (const [key, text] of Object.entries(options)) {
                const option = document.createElement("option"); option.value = key; option.textContent = text;
                if (group === "type" && TASK_HELP[key]) option.title = TASK_HELP[key];
                select.append(option);
            }
            select.addEventListener("change", () => {
                if (select.value === "saved") return;
                this.setNewQuestFilters({...this.uiSettings.newQuestFilters, [group]: select.value ? [select.value] : []});
            });
            row.append(name, select); filters.append(row);
            this.pickerSelects.set(group, {select, saved: null});
        }
        this.selectAll = element("input",""); this.selectAll.type = "checkbox";
        this.selectAll.addEventListener("change",() => {
            for (const {id} of this.acceptanceCandidates().ready) this.setSelected(id,this.selectAll.checked);
            this.render();
        });
        const label = element("label","dql-all"); this.selectionLabel = element("span","");
        label.append(this.selectAll,this.selectionLabel); filters.append(label);
        this.pickerNote = document.createElement("p"); this.pickerNote.className = "dql-picker-note";
        picker.append(filters, this.pickerNote);
        return picker;
    }
    setNewQuestFilters(filters) {
        if (this.acceptingQuests) return;
        this.uiSettings.newQuestFilters = loadNewQuestFilters(filters);
        if (this.auto && JSON.stringify(this.uiSettings.newQuestFilters) !== JSON.stringify(this.auto)) {
            if (this.uiSettings.newQuestFilters.reward.length && this.owner && this.owner === this.currentUserId()) {
                this.auto = loadNewQuestFilters(this.uiSettings.newQuestFilters);
                BdApi.Data?.save?.(NAME,"auto_"+this.owner,this.auto);
                this.autoScanAfter = this.routeRetryAt = 0; this.autoScanned.clear();
                BdApi.UI.showToast("Auto mode now uses your updated filters.",{type:"info"});
            } else {
                this.disableAuto();
                BdApi.UI.showToast("Select a reward in settings to enable Auto again.",{type:"info"});
            }
        }
        this.saveUI(); this.checkNotices();
        this.render();
    }
    setSelected(id,on) {
        if (on) this.excluded.delete(id); else this.excluded.add(id);
    }
    syncChecks(candidates) {
        const cards = new Set();
        for (const {id,card} of candidates) {
            if (!card?.append) continue;
            cards.add(card);
            let entry = this.cardChecks.get(card);
            if (entry && (entry.id !== id || !entry.box.isConnected)) {
                entry.box.remove(); this.cardChecks.delete(card); entry = null;
            }
            if (!entry) {
                const box = element("label","dql-select"), input = element("input","");
                input.type = "checkbox"; input.setAttribute("aria-label","Select " + (this.questForCard(card)?.config?.messages?.questName || id));
                box.addEventListener("click",event => event.stopPropagation());
                input.addEventListener("change",() => { this.setSelected(id,input.checked); this.render(); });
                box.append(input); card.append(box);
                card.setAttribute("data-dql-selectable","true");
                this.cardChecks.set(card, entry = {box,input,id});
            }
            entry.input.checked = !this.excluded.has(id); entry.input.disabled = !!this.acceptingQuests;
        }
        for (const [card,entry] of this.cardChecks) if (!cards.has(card)) {
            entry.box.remove(); card.removeAttribute("data-dql-selectable"); this.cardChecks.delete(card);
        }
    }
    renderQuestPicker(candidates) {
        for (const [group, control] of this.pickerSelects) {
            const selected = this.uiSettings.newQuestFilters[group];
            if (selected.length > 1) {
                if (!control.saved) {
                    control.saved = document.createElement("option"); control.saved.value = "saved";
                    control.select.append(control.saved);
                }
                setText(control.saved, selected.map(key => NEW_QUEST_FILTERS[group].options[key]).join(" + "));
                control.select.value = "saved";
            } else {
                control.saved?.remove(); control.saved = null;
                control.select.value = selected[0] || "";
            }
            if (group === "type") control.select.title = selected.map(key => TASK_HELP[key]).filter(Boolean).join(" ");
            control.select.disabled = !!this.acceptingQuests;
        }
        const count = candidates.ready.filter(item => !this.excluded.has(item.id)).length;
        this.selectAll.checked = count > 0 && count === candidates.ready.length;
        this.selectAll.indeterminate = !!count && !this.selectAll.checked;
        this.selectAll.disabled = !candidates.ready.length || !!this.acceptingQuests;
        setText(this.selectionLabel,count + " of " + candidates.ready.length + " selected");
        const notes = [...(candidates.reasons || [])];
        const note = notes.join("  •  ") || (!candidates.ready.length ? this.nativeFilterActive ?
            "No matches. Discord filters are also active." : "No matches. Try another reward or type." : "");
        setText(this.pickerNote, note); this.pickerNote.hidden = !note;
    }
    currentUserId() {
        return BdApi.Webpack?.getStore?.("UserStore")?.getCurrentUser?.()?.id || null;
    }
    pendingBatchQuests() {
        if (!this.pendingBatch) return [];
        if (this.pendingBatch.owner !== this.currentUserId()) {
            this.pendingBatch = null;
            return [];
        }
        const selection = new Set(this.pendingBatch.ids);
        return runnableQuests(this.questStore()).filter(quest => selection.has(quest.id));
    }
    runPrimaryAction() {
        if (!this.enabled || this.acceptingQuests) return;
        if (this.session?.active) { this.toggleExecution(); return; }
        if (this.lastResult?.startsWith("Paused") && !this.adding) { this.toggleExecution(); return; }
        if (this.pendingBatch && !this.adding) {
            const quests = this.pendingBatchQuests();
            if (!quests.length) { this.render(); return; }
            if (document.querySelector(DIALOG)) {
                BdApi.UI.showToast("Close the open dialog before starting quests.", {type: "info"}); return;
            }
            if (this.rateLimited()) return;
            this.pendingBatch = null;
            this.execute(quests.map(quest => quest.id));
            this.pickerOpen = false;
            this.selectQuestFilter("active");
            return;
        }
        if (this.pickerOpen || this.uiSettings.state === "new") {
            this.acceptNewQuests(); return;
        }
        if (this.uiSettings.state === "active") { this.toggleExecution(); return; }
        this.pickerOpen = true; this.lastResult = ""; this.lastDetail = ""; this.render();
    }
    renderQuestActions(counts) {
        const state = this.uiSettings.state;
        const running = !!this.session?.active;
        const accepting = !!this.acceptingQuests;
        let batch = [], runnable = [];
        try { batch = this.pendingBatchQuests(); runnable = runnableQuests(this.questStore()); } catch {}
        if (this.pendingBatch && !batch.length && this.filterQuestStore?.quests?.size) this.pendingBatch = null;
        const paused = !!this.lastResult?.startsWith("Paused") && !!this.lastRunSelection;
        const choosing = !running && (!paused || this.adding) && (!this.pendingBatch || this.adding) && (this.pickerOpen || state === "new");
        const candidates = choosing && counts ? this.acceptanceCandidates() : {ready:[],manual:0};
        this.syncChecks(candidates.ready);
        const count = candidates.ready.filter(item => !this.excluded.has(item.id)).length;
        this.picker.hidden = !choosing;
        if (choosing) this.renderQuestPicker(candidates);
        const primary = this.button;
        const resume = runnable.filter(q => this.lastRunSelection?.ids.includes(q.id)).length;
        const offline = window.navigator?.onLine === false;
        primary.dataset.primary = String(!choosing);
        primary.hidden = state === "rewards" && !running && !paused && !batch.length;
        primary.disabled = accepting || (!running && (offline || (choosing ? !count : paused ? !resume : state === "active" && !batch.length && !runnable.length)));
        setText(primary,accepting ? "Accepting…" : running ? "Pause" : choosing ? count ? "Accept " + count : "Accept" :
            paused ? "Resume " + resume : batch.length ? "Start " + batch.length : state === "active" ? "Start " + runnable.length : "Pick & accept");
        this.startNow.hidden = !choosing || accepting; this.startNow.disabled = primary.disabled;
        this.startNow.dataset.primary = "true";
        this.pickButton.hidden = (!batch.length && !paused && !this.adding) || running || accepting;
        setText(this.pickButton,this.adding ? "Back to queue" : "Choose more");
        this.stopButton.hidden = !running && !paused && !accepting && !batch.length && !this.auto;
        setText(this.stopButton,accepting && !running ? "Cancel" : this.auto && !running && !paused && !batch.length ? "Stop Auto" : "Stop");
        this.retry.hidden = !this.retryIds.length || running || accepting || paused || !!batch.length;
        let status = offline ? "Offline · waiting for connection" : accepting ? "Accepting selected quests…" :
            running ? "Queue in progress" : choosing ? this.adding ? "Add to your queue" : "Choose quests on the cards below" :
            paused ? "Paused · resume when ready" : batch.length ? questCount(batch.length) + " ready to start" :
            state === "rewards" ? "Claim your rewards on the cards below" : state === "active" ? "Accepted quests" : "Choose a group to get started";
        if (running && this.session.children.some(child => child.active && child.resumeNow) &&
            !this.session.children.some(child => child.active && child.current)) status = "On break · resumes automatically";
        if (running && this.session.children.some(child => child.active && child.current && child.task === "STREAM_ON_DESKTOP"))
            status = "Share a window in a voice channel with another person.";
        if (this.auto && this.autoStatus && !offline && !accepting && !running && !paused && !batch.length) status = this.autoStatus;
        setText(this.nextStep,status);
        const safe = this.session?.children[0]?.safe ?? this.noticeSettings.safe;
        this.mode.dataset.safe = String(safe);
        setText(this.mode,[this.auto && "Auto",safe ? "Safe mode" : "Parallel"].filter(Boolean).join(" · "));
        this.mode.title = safe ? "Independent game and video queues with scheduled breaks" : "One video and one game or activity at a time";
        this.renderQueue(running,paused,batch,state === "active" && !accepting ? runnable : []);
    }
    startQuest(id) {
        if (!this.enabled || this.acceptingQuests || this.currentUserId() !== this.owner ||
            window.navigator?.onLine === false || document.querySelector(DIALOG)) return;
        const quest = runnableQuests(this.questStore()).find(q => q.id === id);
        if (!quest) return this.render();
        if (this.rateLimited()) return;
        if (this.session) return this.session.children.find(c => c.kind === laneFor(quest))?.prioritize?.(id);
        const paused = this.lastResult?.startsWith("Paused") && this.lastRunSelection;
        const ids = paused ? paused.ids : this.pendingBatch?.ids || [id];
        if (!ids.includes(id)) return;
        if (paused) this.plans[laneFor(quest)].until = 0;
        this.pendingBatch = null;
        this.execute([id,...ids.filter(value => value !== id)],!!paused);
    }
    renderQueue(running,paused,batch,idle) {
        const rows = [], waiting = [];
        if (running) {
            for (const child of this.session.children) if (child.active) {
                if (child.current) rows.push([child.current,"Running",() => child.skip?.()]);
                if (child.resumeNow) waiting.push(child);
                for (const q of [...(child.pending || [])].reverse())
                    rows.push([q,"Queued",null,child.current ? "Play Next" : "Start Now"]);
            }
        } else if (paused || batch.length) {
            const quests = this.filterQuestStore?.quests;
            const ids = paused ? this.lastRunSelection.ids : batch.map(q => q.id);
            for (const id of ids) {
                const q = quests?.get?.(id); if (!q) continue;
                rows.push([q,paused ? "Paused" : "Ready",() => {
                    if (paused) {
                        this.restartPending = false; this.activeQueue.delete(id); this.lastRunSelection.ids = [...this.activeQueue];
                        if (!this.activeQueue.size) return this.endQueue();
                        this.persistQueue(false);
                    } else this.pendingBatch.ids = this.pendingBatch.ids.filter(value => value !== id);
                    this.render();
                },"Start Now"]);
            }
        } else for (const q of idle) rows.push([q,"Ready",null,"Start Now"]);
        this.queue.hidden = !rows.length;
        const signature = JSON.stringify([rows.map(([q,status,skip,action]) => [q.id,status,!!skip,action,q.config.messages?.questName]),
            waiting.map(child => child.kind),this.acceptingQuests,window.navigator?.onLine]);
        if (signature === this.queueSignature && this.queueSession === this.session) return;
        this.queueSignature = signature; this.queueSession = this.session;
        this.breaks.replaceChildren(...waiting.map(child => {
            const line = element("div","dql-break");
            child.breakLabel = element("strong","",child.breakText());
            const resume = control("Resume Now",() => child.resumeNow?.());
            resume.setAttribute("aria-label","Resume Now · " + child.lane);
            line.append(child.breakLabel,resume); return line;
        }));
        setText(this.queueTitle,(running || paused || batch.length ? "Queue" : "Start individually") + " · " + questCount(rows.length));
        this.queueItems.replaceChildren(...rows.map(([quest,status,skip,action]) => {
            const line = element("div","dql-item");
            const task = getQuestTask(quest);
            const type = {WATCH_VIDEO:"Video",WATCH_VIDEO_ON_MOBILE:"Mobile",PLAY_ACTIVITY:"Activity",STREAM_ON_DESKTOP:"Stream",PLAY_ON_DESKTOP:"Game"}[task];
            const name = quest.config.messages?.questName || quest.id;
            const tag = element("span","dql-type",type);
            tag.title = TASK_HELP[taskGroup(task)] || type;
            line.append(tag,element("strong","",name),element("small","",status));
            if (action) {
                const start = control(action,() => this.startQuest(quest.id),"dql-priority");
                start.setAttribute("aria-label",action + " · " + name);
                start.disabled = !!this.acceptingQuests || window.navigator?.onLine === false;
                line.append(start);
            }
            if (skip) { const button = control("Skip",skip); button.disabled = !!this.acceptingQuests; line.append(button); }
            return line;
        }));
    }
    toggleExecution() {
        if (!this.enabled || this.acceptingQuests) return;
        if (this.session?.active) this.session.finish("paused");
        else {
            const selected = this.lastResult?.startsWith("Paused") && this.lastRunSelection;
            if (selected && selected.owner !== this.currentUserId()) {
                this.lastRunSelection = null; this.lastResult = ""; this.render(); return;
            }
            this.execute(selected ? selected.ids : undefined,!!selected);
        }
    }
    renderProgress(session) {
        const rows = session?.children.filter(child => child.current).map(child => ({lane: child.lane,
            name: child.current.config.messages?.questName || child.current.id, target: child.target,
            value: child.progress, active: child.active, confirmed: child.confirmed.has(child.current.id), ...child.visualProgress()})) || this.lastProgress || [];
        const title = session?.active ? `Processed ${session.processed} of ${session.total}` : this.lastResult || "";
        this.progress.hidden = !title;
        const seconds = session?.active ? session.estimatedSeconds() : this.lastETA;
        const etaText = seconds == null ? "Estimated time unavailable" : seconds > 0 ? `About ${Math.ceil(seconds / 60)} min remaining` : "Waiting for confirmation";
        const signature = JSON.stringify({title, rows, etaText});
        if (signature === this.progressSignature && this.progress.children.length) return;
        this.progressSignature = signature;
        // Keep progress DOM stable between ticks so CSS transitions can run.
        if (!this.progressSummary) {
            this.progress.replaceChildren();
            this.progressSummary = document.createElement("div"); this.progress.append(this.progressSummary);
            this.progressETA = document.createElement("div"); this.progressETA.className = "dql-eta"; this.progress.append(this.progressETA);
            this.progressRows = document.createElement("div"); this.progress.append(this.progressRows);
            this.rowNodes = new Map();
        }
        this.progressSummary.textContent = title;
        this.progressETA.hidden = !(session?.active || this.lastResult?.startsWith("Paused"));
        this.progressETA.textContent = etaText;
        this.progressETA.title = "Includes scheduled breaks. Server delays and manual streaming can increase the wait.";
        for (const [lane, nodes] of this.rowNodes) if (!rows.some(row => row.lane === lane)) { nodes.line.remove(); this.rowNodes.delete(lane); }
        for (const row of rows) {
            let nodes = this.rowNodes.get(row.lane);
            if (!nodes) {
                const line = document.createElement("div"); line.className = "dql-progress-row";
                const text = document.createElement("div"), name = document.createElement("div"), top = document.createElement("div"), track = document.createElement("div"), estimated = document.createElement("span"), confirmed = document.createElement("span"), state = document.createElement("div");
                name.className = "dql-quest-name"; text.className = "dql-row-time"; top.className = "dql-row-top"; top.append(name, text);
                track.className = "dql-track"; estimated.className = "dql-estimated"; confirmed.className = "dql-confirmed"; state.className = "dql-state";
                track.setAttribute("role", "progressbar"); track.append(estimated, confirmed); line.append(top, track, state); this.progressRows.append(line);
                nodes = {line, name, text, track, estimated, confirmed, state}; this.rowNodes.set(row.lane, nodes);
            }
            const {line, text, track, estimated, confirmed, state} = nodes;
            nodes.name.textContent = row.name; nodes.name.title = row.name;
            line.title = `${row.name}\nConfirmed: ${row.value === null ? "unknown" : formatSeconds(row.value)}. Light segment and ~ timer are estimated.`;
            line.setAttribute("data-waiting", String(!!row.waiting));
            const value = Number.isFinite(row.estimated) ? `${row.estimated > row.value ? "~" : ""}${formatSeconds(row.estimated)} / ${formatSeconds(row.target)}` : "Waiting for progress";
            text.textContent = `${row.lane} · ${value}${row.confirmed ? " ✓" : ""}`;
            estimated.style.width = `${100 * (row.estimated || 0) / (row.target || 1)}%`;
            confirmed.style.width = `${100 * (row.value || 0) / (row.target || 1)}%`;
            track.setAttribute("aria-label", `${row.name}: confirmed progress`); track.setAttribute("aria-valuemin", "0"); track.setAttribute("aria-valuemax", String(row.target));
            if (row.value !== null) track.setAttribute("aria-valuenow", String(row.value)); else track.removeAttribute("aria-valuenow");
            state.textContent = row.confirmed ? "✓ Completed" : row.visualState || (row.active ? "Running" : "Paused / stopped"); state.hidden = false;
        }
    }
    saveUI() { BdApi.Data?.save(NAME, "uiSettings", this.uiSettings); }
    selectQuestFilter(state) {
        if (this.acceptingQuests) return;
        if (state !== "new") this.adding = false;
        this.uiSettings.state = state;
        this.pickerOpen = state === "new";
        this.saveUI();
        this.render();
    }
    restoreCards() {
        this.syncChecks([]);
        this.nativeFilterButton?.removeAttribute("data-dql-native-filter");
        this.nativeFilterButton = null;
        this.nativeFilterActive = false;
        for (const card of this.filteredCards || []) card.removeAttribute("data-dql-filter-hidden");
        this.filteredCards = new Set();
        this.filterHeading?.removeAttribute("data-dql-heading"); this.filterHeading = null;
    }
    questForCard(card) {
        const id = questId(card);
        if (!id) return;
        try {
            const store = this.questStore();
            return store.getQuest(id) ?? store.quests.get?.(id);
        } catch { return undefined; }
    }
    questStore() {
        return this.filterQuestStore ||= getQuestStore();
    }
    loadNoticeSettings() {
        const s = BdApi.Data?.load(NAME, "noticeSettings") || {};
        const number = (key, fallback, min, max) => Number.isFinite(+s[key]) ? Math.round(Math.min(max, Math.max(min,+s[key]))) : fallback;
        return {newQuests:s.newQuests !== false, windows:!!s.windows, sound:s.sound !== false, pauseHover:s.pauseHover !== false,
            safe:s.safe !== false, videoSeconds:number("videoSeconds",0,0,3600), gameMinutes:number("gameMinutes",5,0,1440),
            longBreak:s.longBreak !== false, every:number("every",2,1,50), longMinutes:number("longMinutes",30,0,1440),
            resumeRestart:s.resumeRestart !== false, matching:s.matching !== false, finished:s.finished !== false,
            volume:number("volume",25,0,100), displaySeconds:number("displaySeconds",12,1,300),
            checkSeconds:number("checkSeconds",180,60,3600), snoozeHours:number("snoozeHours",1,1,720)};
    }
    bindStores() {
        const users = BdApi.Webpack?.getStore?.("UserStore"), quests = BdApi.Webpack?.getStore?.("QuestsStore");
        if (this.users === users && this.watchedQuests === quests) return;
        this.unbindStores();
        this.users = users; this.watchedQuests = quests; this.filterQuestStore = quests;
        users?.addChangeListener?.(this.onUserChange); quests?.addChangeListener?.(this.onStoreChange);
    }
    unbindStores() {
        this.users?.removeChangeListener?.(this.onUserChange); this.watchedQuests?.removeChangeListener?.(this.onStoreChange);
        this.users = null; this.watchedQuests = null;
    }
    syncAccount() {
        const owner = this.currentUserId();
        if (!this.enabled || owner === this.owner) return;
        const firstSignIn = !this.owner && !this.hadAccount;
        this.owner = owner; this.cancelAcceptance(); this.session?.finish("switched");
        this.pendingBatch = null; this.activeQueue = null; this.excluded.clear(); this.retryIds = []; this.adding = false; this.queueSignature = null;
        this.lastProgress = []; this.lastResult = ""; this.lastDetail = ""; this.lastRunSelection = null;
        this.filterQuestStore = null; this.catalog = null; this.clearCatalogRequest(); this.nextPoll = 0; this.pollFailures = 0;
        for (const key of [...this.systemNotices.keys()]) this.closeNotice(key);
        this.restoreQueue(); if (!firstSignIn) this.restartPending = false; this.loadAuto(); this.bindStores(); this.checkNotices(); this.pollCatalog();
    }
    setPollStatus(text) {
        this.pollStatus = text;
        if (this.statusNode) setText(this.statusNode, text);
    }
    restartNoticeChecks() {
        clearInterval(this.noticeTimer);
        if (this.enabled) this.noticeTimer = setInterval(() => {
            this.syncAccount(); this.bindStores(); this.checkNotices(); this.pollCatalog();
        }, TIMING.catalogTick);
    }
    recordCatalogCheck(status, count = null) {
        // Keep only the latest result. No quest names, account IDs or response bodies.
        try {
            BdApi.Data?.save?.(NAME, "catalogStatus", {
                version:PLUGIN_VERSION, time:new Date().toISOString(), status, count,
                outsideQuests:!this.isQuestsPage(), hidden:document.visibilityState === "hidden",
                auto:this.auto ? this.autoStatus || "waiting" : "off",
                windows:typeof Notification !== "undefined" ? Notification.permission : "unavailable"
            });
        } catch {}
    }
    clearCatalogRequest() {
        const request = this.catalogRequest; this.catalogRequest = null;
        clearTimeout(request?.timer); request?.cancel?.();
    }
    async pollCatalog() {
        const owner = this.currentUserId(), now = Date.now();
        if (!this.enabled || !owner || owner !== this.owner || (!this.noticeSettings.newQuests && !this.auto) ||
            this.catalogRequest || now < this.nextPoll || now < this.retryAt || window.navigator?.onLine === false) return;
        const request = this.catalogRequest = {};
        const delay = this.noticeSettings.checkSeconds * 1000;
        this.nextPoll = now + delay;
        const valid = () => this.enabled && this.catalogRequest === request && this.currentUserId() === owner;
        this.setPollStatus("Checking the quest catalog…");
        try {
            // Read-only. Use the client's session, never read or store credentials.
            const client = discordClient();
            const result = await Promise.race([
                client.get({url:"/quests/@me",retries:0,timeout:15000}),
                new Promise((_,reject) => {
                    request.cancel = () => reject(Error("Catalog check ended"));
                    request.timer = setTimeout(request.cancel,TIMING.catalogTimeout);
                })
            ]);
            if (!valid() || (!this.noticeSettings.newQuests && !this.auto)) return;
            if (result?.status >= 400) throw result;
            if (!Array.isArray(result?.body?.quests)) throw Error("Catalog unavailable");
            this.catalog = result.body.quests.map(catalogQuest).filter(q => q.id);
            this.pollFailures = 0;
            this.checkNotices(Date.now(), true);
            this.tickAuto();
            this.recordCatalogCheck("ok",this.catalog.length);
            this.setPollStatus("Last checked " + new Date().toLocaleTimeString() + " · " + questCount(this.catalog.length));
        } catch (error) {
            if (!valid()) return;
            if (error?.status === 429) this.noteLimit(error);
            this.pollFailures = Math.min(5, (this.pollFailures || 0) + 1);
            const retry = Number(error?.body?.retry_after || error?.retryAfter || 0) * 1000;
            const backoff = Math.max(retry || 0, Math.min(3600000, delay * 2 ** this.pollFailures));
            this.nextPoll = Date.now() + backoff;
            this.recordCatalogCheck(Number(error?.status) || "unavailable");
            this.setPollStatus("Catalog unavailable" + (Number(error?.status) ? " (HTTP " + Number(error.status) + ")" : "") +
                " · using loaded quests · retry in " + Math.ceil(backoff / 60000) + " min");
        } finally {
            clearTimeout(request.timer);
            if (this.catalogRequest === request) this.catalogRequest = null;
        }
    }
    checkNotices(now = Date.now(), refreshed = false) {
        if (!this.enabled) return;
        try {
            const user = BdApi.Webpack?.getStore?.("UserStore")?.getCurrentUser?.();
            if (this.owner !== (user?.id || null)) { this.syncAccount(); return; }
            if (!user?.id) { this.noticeAccount = null; this.noticeSnapshot = null; this.renderNotices(now); return; }
            this.noticeAccount = user.id;
            const store = BdApi.Webpack?.getStore?.("QuestsStore") || this.filterQuestStore;
            const list = new Map((this.catalog || []).map(q => [q.id, q]));
            for (const q of store?.quests?.values?.() || []) {
                const s = questStatus(q);
                const catalog = list.get(q.id);
                const remoteStatus = questStatus(catalog);
                if (remoteStatus.completedAt || remoteStatus.claimedAt) continue;
                if (!catalog || s.enrolledAt || s.completedAt || s.claimedAt) list.set(q.id,q);
                else if (!getQuestTask(catalog) || !catalog.config.rewardsConfig || !catalog.config.expiresAt) {
                    // A catalog entry may arrive before all its metadata or the local store.
                    list.set(q.id,{...catalog,config:{...catalog.config,
                        taskConfig:catalog.config.taskConfig ?? q.config?.taskConfig ?? q.config?.taskConfigV2,
                        rewardsConfig:catalog.config.rewardsConfig ?? q.config?.rewardsConfig,
                        expiresAt:catalog.config.expiresAt ?? q.config?.expiresAt}});
                }
            }
            if (this.auto) {
                const eligible = [...list.values()].filter(q => {
                    const status = questStatus(q);
                    return !status.completedAt && !status.claimedAt && Date.parse(q.config?.expiresAt) > now &&
                        matchesNewQuestFilters(q,this.auto);
                });
                this.autoIds = eligible.filter(q => !questStatus(q).enrolledAt && getQuestTask(q)).map(q => q.id);
                this.autoAccepted = eligible.filter(q => questStatus(q).enrolledAt && getQuestTask(q)).map(q => q.id);
            }
            if (!list.size && !refreshed) { this.noticeSnapshot = null; this.renderNotices(now); return; }
            const history = this.noticeHistory[user.id] ||= {initialized: false, seen: {}};
            history.seen ||= {};
            const before = JSON.stringify(history);
            delete history.rewards; delete history.rewardNotices;
            history.newQuests ||= {pending: {}, dismissed: {}, snoozeUntil: 0};
            const fresh = history.newQuests; fresh.shown ||= {};
            const available = {};
            for (const quest of list.values()) {
                if (!quest?.id || !quest.config) continue;
                const status = questStatus(quest);
                const filters = this.uiSettings.newQuestFilters;
                const expiry = Date.parse(quest.config.expiresAt);
                const enrolled = status.enrolledAt || status.completedAt || status.claimedAt;
                if (!enrolled && (!Number.isFinite(expiry) || !getQuestTask(quest) ||
                    (this.noticeSettings.matching && filters.reward.length && !quest.config.rewardsConfig?.rewards?.length))) continue;
                const eligible = !enrolled && expiry > now && (!this.noticeSettings.matching || matchesNewQuestFilters(quest,filters));
                const name = quest.config.messages?.questName || quest.config.application?.name || quest.id;
                if (eligible) available[quest.id] = name;
                if (!history.seen[quest.id]) {
                    history.seen[quest.id] = now;
                    if (history.initialized && eligible) fresh.pending[quest.id] = name;
                }
            }
            for (const id of Object.keys(fresh.pending)) if (!available[id]) delete fresh.pending[id];
            history.initialized = true; this.noticeSnapshot = {history};
            const system = this.systemNotices.get("new");
            if (system?.ids && !system.ids.some(id => fresh.pending[id])) {
                system.notification.close(); this.systemNotices.delete("new");
            }
            if (JSON.stringify(history) !== before) this.saveNoticeHistory();
            this.renderNotices(now);
        } catch (error) { console.error("[" + NAME + "] Notifications:", error); }
    }
    saveNoticeHistory() { BdApi.Data?.save(NAME, "noticeHistory", this.noticeHistory); }
    notifyQuests(title, names) {
        this.closeNotice("test"); this.testNotice = {title, copy: names.join(" · ")}; this.renderNotices();
        this.playNoticeSound();
        if (this.noticeSettings.windows && typeof Notification !== "undefined" && Notification.permission === "granted") {
            try {
                const account = this.noticeAccount;
                const notification = new Notification(NAME, {body: "Test notification — click to open Quests in Discord.", tag: NAME + "-test"});
                notification.onclick = event => { event?.preventDefault?.(); this.openNoticeQuests(account, "test"); };
                this.systemNotices.set("test", {notification});
            } catch (error) {
                console.error(`[${NAME}] Test Windows notification:`, error);
                BdApi.UI.showToast("Windows test notification could not be shown.", {type: "error"});
            }
        }
    }
    async playNoticeSound() {
        if (!this.enabled || !this.noticeSettings.sound || !this.noticeSettings.volume) return;
        try {
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) return;
            const audio = this.audioContext ||= new Audio();
            if (audio.state === "suspended") await audio.resume();
            if (!this.enabled || audio.state === "closed" || !this.noticeSettings.sound) return;
            const start = audio.currentTime;
            // A short, quiet sine chime with soft attack/release. No downloads.
            for (const [frequency, offset] of [[523.25, 0], [659.25, 0.12]]) {
                const oscillator = audio.createOscillator(); const gain = audio.createGain();
                oscillator.type = "sine"; oscillator.frequency.setValueAtTime(frequency, start + offset);
                gain.gain.setValueAtTime(0.0001, start + offset);
                gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.12 * this.noticeSettings.volume / 100), start + offset + 0.025);
                gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.3);
                oscillator.connect(gain); gain.connect(audio.destination);
                oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
                oscillator.start(start + offset); oscillator.stop(start + offset + 0.32);
            }
        } catch (error) { console.error("[" + NAME + "] Notification sound:", error); }
    }
    inspectRewardModals() {
        for (const modal of document.querySelectorAll(DIALOG)) {
            const title = modal.querySelector('h1, h2, [role="heading"]')?.textContent || "";
            if (!/reward error|помилка винагороди|ошибка награды/i.test(title)) continue;
            const body = modal.querySelector('main[class*="bodyInner"], main, [class*="bodyInner"]');
            if (!body || body.querySelector('.dql-reward-hint')) continue;
            const hint = document.createElement("aside"); hint.className = "dql-reward-hint";
            const label = document.createElement("div"); label.className = "dql-source"; label.textContent = "Tip from DiscordQuestLauncher";
            const copy = document.createElement("div"); copy.textContent = "Having trouble claiming? Try claiming this reward from another Discord session, such as your browser or phone.";
            hint.append(label, copy); body.append(hint); this.rewardHints.add(hint);
        }
        for (const hint of this.rewardHints) if (!hint.isConnected) this.rewardHints.delete(hint);
    }
    closeNotice(kind) {
        const card = this.noticeCards?.get(kind);
        if (card) { clearTimeout(card.timer); card.node.remove(); this.noticeCards.delete(kind); }
        if (kind === "test") this.testNotice = null;
        this.systemNotices?.get(kind)?.notification.close(); this.systemNotices?.delete(kind);
        if (!this.noticeCards?.size) {
            this.noticeStack?.remove(); this.noticeStack = null;
            clearInterval(this.noticeAnimationTimer); this.noticeAnimationTimer = null;
        }
    }
    async openNoticeQuests(account = this.noticeAccount, kind = "new") {
        if (!this.enabled || this.noticeNavigating) return false;
        const currentUser = BdApi.Webpack?.getStore?.("UserStore")?.getCurrentUser?.();
        if (account && currentUser?.id !== account) {
            BdApi.UI.showToast("This notification belongs to another Discord account.", {type: "info"}); return false;
        }
        this.noticeNavigating = true;
        const owner = this.updateOwner;
        try {
            if (kind !== "auto") window.focus?.();
            if (!this.isQuestsPage()) {
                let transition;
                // Current Discord exports have mangled names. Identify the
                // specific routing function by its own diagnostic string.
                const isTransition = item => typeof item === "function" && Function.prototype.toString.call(item).includes("transitionTo -");
                try { const found = BdApi.Webpack?.getModule?.(isTransition, {searchExports: true}); if (isTransition(found)) transition = found; } catch {}
                if (!transition) {
                    try {
                        const router = BdApi.Webpack?.getModule?.(item => typeof item?.transitionTo === "function" && (typeof item?.replaceWith === "function" || typeof item?.transitionToGuild === "function"), {searchExports: true});
                        if (router?.transitionTo) transition = router.transitionTo.bind(router);
                    } catch {}
                }
                if (!transition && typeof webpackChunkdiscord_app !== "undefined") {
                    try {
                        const runtime = webpackChunkdiscord_app.push([[Symbol()], {}, value => value]); webpackChunkdiscord_app.pop();
                        for (const module of Object.values(runtime?.c || {})) {
                            if (isTransition(module?.exports)) { transition = module.exports; break; }
                            for (const key of Object.keys(module?.exports || {})) {
                                try { if (isTransition(module.exports[key])) { transition = module.exports[key]; break; } } catch {}
                            }
                            if (transition) break;
                        }
                    } catch {}
                }
                if (transition) transition("/quest-home");
                else {
                    // Native navigation fallback: click Discord's route link,
                    // never change location directly or reload the client.
                    const link = [...document.querySelectorAll('a[href]')].find(node => UI.route.test(node.getAttribute("href") || ""));
                    if (!link) throw new Error("Discord quest navigation unavailable");
                    link.click();
                }
            }
            for (let attempt = 0; attempt < 12 && !this.isQuestsPage(); attempt++) {
                await new Promise(resolve => {
                    this.noticeNavigationResolve = resolve;
                    this.noticeNavigationTimer = setTimeout(() => { this.noticeNavigationTimer = null; this.noticeNavigationResolve = null; resolve(); }, 250);
                });
                if (!this.enabled || this.updateOwner !== owner) return false;
            }
            if (!this.isQuestsPage()) throw new Error("Discord did not open Quests");
            if (kind === "new" && !this.noticeCards.has(kind)) {
                const state = this.noticeSnapshot?.history.newQuests;
                const ids = this.systemNotices.get(kind)?.ids;
                if (state && ids && this.noticeAccount === account) {
                    for (const id of ids) state.shown[id] = Date.now();
                    this.saveNoticeHistory();
                }
            }
            this.closeNotice(kind); this.scheduleRender(); return true;
        } catch (error) {
            if (this.enabled && this.updateOwner === owner) {
                console.error(`[${NAME}] Quest navigation:`, error);
                if (kind !== "auto") BdApi.UI.showToast("Could not open Quests automatically. Open Quests from Discord's navigation.", {type: "error"});
            }
            return false;
        } finally { if (this.updateOwner === owner) this.noticeNavigating = false; }
    }
    reminderAction(action, now = Date.now()) {
        const state = this.noticeSnapshot?.history.newQuests;
        if (!state) return;
        if (action === "snooze") {
            state.snoozeUntil = now + this.noticeSettings.snoozeHours * 3600000;
            // Visible quests return after snooze; already expired notices stay read.
            for (const id of this.noticeCards.get("new")?.ids || []) delete state.shown[id];
        } else {
            const visible = this.noticeCards.get("new")?.ids || [];
            for (const id of Object.keys(state.pending)) if (!state.shown[id] || visible.includes(id)) state.dismissed[id] = now;
        }
        this.saveNoticeHistory(); this.closeNotice("new"); this.renderNotices(now);
    }
    resetNoticeClock(card, now) {
        clearTimeout(card.timer); card.duration = this.noticeSettings.displaySeconds * 1000;
        card.remaining = card.duration; card.deadline = now + card.remaining;
        if (!card.pauses.size) card.timer = setTimeout(() => { this.closeNotice(card.kind); this.renderNotices(); }, card.remaining);
        this.paintNoticeClock(card, now);
    }
    pauseNotice(card, reason, pause, now = Date.now()) {
        if (pause && reason !== "window" && !this.noticeSettings.pauseHover || this.noticeCards.get(card.kind) !== card) return;
        if (pause) {
            if (!card.pauses.size) { card.remaining = Math.max(0, card.deadline - now); clearTimeout(card.timer); }
            card.pauses.add(reason);
        } else {
            const wasPaused = card.pauses.size; card.pauses.delete(reason);
            if (wasPaused && !card.pauses.size) {
                card.deadline = now + card.remaining;
                card.timer = setTimeout(() => { this.closeNotice(card.kind); this.renderNotices(); }, card.remaining);
            }
        }
        this.paintNoticeClock(card, now);
    }
    paintNoticeClock(card, now = Date.now()) {
        const remaining = card.pauses.size ? card.remaining : Math.max(0, card.deadline - now);
        const transform = "scaleX(" + Math.min(1, remaining / card.duration) + ")";
        if (card.bar.style.transform !== transform) card.bar.style.transform = transform;
    }
    renderNotices(now = Date.now()) {
        if (!this.enabled || !this.noticeCards) return;
        const desired = new Map(); const state = this.noticeSnapshot?.history.newQuests;
        const active = this.noticeCards.get("new");
        if (state && this.noticeSettings.newQuests && state.snoozeUntil <= now) {
            const ids = Object.keys(state.pending).filter(id => !state.dismissed[id] && (!state.shown[id] || active?.account === this.noticeAccount && active.ids.includes(id)));
            if (ids.length) desired.set("new", {ids, title: ids.length + (ids.length === 1 ? " new quest" : " new quests"),
                copy: ids.slice(0, 3).map(id => state.pending[id]).join(" · ") + (ids.length > 3 ? "…" : "")});
        }
        const arrivals = desired.get("new");
        const background = document.visibilityState === "hidden" || document.hasFocus?.() === false;
        if (arrivals && background && this.noticeSettings.windows && typeof Notification !== "undefined" && Notification.permission === "granted") {
            const ids = arrivals.ids.filter(id => !state.shown[id] && !state.systemSeen?.[id]);
            if (ids.length) try {
                const account = this.noticeAccount;
                const notification = new Notification(NAME, {body:arrivals.title + "\n" + arrivals.copy, tag:NAME + "-new", silent:!this.noticeSettings.sound});
                notification.onclick = event => { event?.preventDefault?.(); this.openNoticeQuests(account); };
                this.systemNotices.set("new",{notification,ids:arrivals.ids});
                state.systemSeen ||= {};
                for (const id of ids) state.systemSeen[id] = now;
                this.saveNoticeHistory();
            } catch (error) { console.warn("Quest notification unavailable",error); }
        }
        if (this.testNotice) desired.set("test", {ids: [], ...this.testNotice});
        for (const [kind, card] of this.noticeCards) if (!desired.has(kind) || card.account !== this.noticeAccount) this.closeNotice(kind);
        for (const [kind, data] of desired) {
            let card = this.noticeCards.get(kind);
            const hiddenWindow = document.visibilityState === "hidden";
            // Keep arrivals pending until the user can see the card. Do not
            // consume its lifetime, mark it shown or play an invisible alert.
            if (!card && hiddenWindow) continue;
            if (card) this.pauseNotice(card, "window", hiddenWindow, now);
            if (hiddenWindow) continue;
            if (!card) {
                if (!this.noticeStack?.isConnected) { this.noticeStack = document.createElement("div"); this.noticeStack.id = "dql-reminders"; document.body.append(this.noticeStack); }
                const node = document.createElement("section"); node.className = "dql-notice"; node.setAttribute("aria-label", "DiscordQuestLauncher notification");
                const label = document.createElement("div"); label.className = "dql-source"; label.textContent = "Quest Launcher";
                const title = document.createElement("div"); title.className = "dql-notice-title"; title.setAttribute("role", "status"); title.setAttribute("aria-live", "polite");
                const copy = document.createElement("div"); copy.className = "dql-notice-copy";
                const actions = document.createElement("div"); actions.className = "dql-notice-actions";
                if (kind === "new") {
                    const snooze = document.createElement("button"); snooze.type = "button";
                    snooze.addEventListener("click", () => this.reminderAction("snooze")); actions.append(snooze);
                    const dismiss = document.createElement("button"); dismiss.type = "button"; dismiss.textContent = "Dismiss";
                    dismiss.addEventListener("click", () => this.reminderAction("dismiss")); actions.append(dismiss);
                }
                if (kind === "new" || kind === "test") {
                    const open = document.createElement("button"); open.type = "button"; open.textContent = "Open Quests";
                    const noticeAccount = this.noticeAccount;
                    open.addEventListener("click", () => this.openNoticeQuests(noticeAccount, kind)); actions.append(open);
                    node.addEventListener("click", event => {
                        if (event.target?.closest?.('button, a, input')) return;
                        this.openNoticeQuests(noticeAccount, kind);
                    });
                    title.style.cursor = "pointer"; copy.style.cursor = "pointer";
                }
                const close = document.createElement("button"); close.type = "button"; close.className = "dql-close"; close.textContent = "×"; close.setAttribute("aria-label", "Close notification");
                close.addEventListener("click", () => { if (kind === "new") this.reminderAction("dismiss"); else { this.closeNotice(kind); this.renderNotices(); } });
                const track = document.createElement("div"); track.className = "dql-lifetime"; track.setAttribute("aria-hidden", "true"); const bar = document.createElement("span"); track.append(bar);
                node.append(label, title, copy, actions, close, track); this.noticeStack.append(node);
                card = {node, title, copy, actions, bar, kind, ids: [], pauses: new Set(), account: this.noticeAccount}; this.noticeCards.set(kind, card);
                node.addEventListener("mouseenter", () => this.pauseNotice(card, "hover", true)); node.addEventListener("mouseleave", () => this.pauseNotice(card, "hover", false));
                node.addEventListener("focusin", () => this.pauseNotice(card, "focus", true));
                node.addEventListener("focusout", event => { if (!node.contains?.(event.relatedTarget)) this.pauseNotice(card, "focus", false); });
                this.resetNoticeClock(card, now);
            }
            const unseen = kind === "new" ? data.ids.filter(id => !state.shown[id]) : [];
            if (unseen.length) {
                for (const id of unseen) state.shown[id] = now;
                this.saveNoticeHistory(); this.resetNoticeClock(card, now);
                if (unseen.some(id => !state.systemSeen?.[id])) this.playNoticeSound();
            }
            card.ids = data.ids;
            if (card.title.textContent !== data.title) card.title.textContent = data.title;
            if (card.copy.textContent !== data.copy) card.copy.textContent = data.copy;
            if (kind === "new") { const label = "Snooze " + this.noticeSettings.snoozeHours + "h"; if (card.actions.children[0].textContent !== label) card.actions.children[0].textContent = label; }
            this.paintNoticeClock(card, now);
        }
        if (this.noticeCards.size && !this.noticeAnimationTimer) this.noticeAnimationTimer = setInterval(() => {
            for (const card of this.noticeCards.values()) this.paintNoticeClock(card);
        }, 100);
    }
    noteLimit(error) {
        const seconds = Number(error?.body?.retry_after ?? error?.retryAfter);
        this.retryAt = Date.now() + Math.ceil(1000 * (Number.isFinite(seconds) && seconds > 0 ? seconds : 60));
        if (this.owner) BdApi.Data?.save?.(NAME,"retry_"+this.owner,this.retryAt);
    }
    rateLimited() {
        if (!(this.retryAt > Date.now())) return false;
        BdApi.UI.showToast("Discord requested a pause. Retry in " + formatSeconds(Math.ceil((this.retryAt-Date.now())/1000)) + ".",{type:"info"});
        return true;
    }
    loadAuto() {
        if (this.owner) this.hadAccount = true;
        this.retryAt = Number(this.owner && BdApi.Data?.load?.(NAME,"retry_"+this.owner)) || 0;
        const saved = this.owner && BdApi.Data?.load?.(NAME,"auto_"+this.owner);
        const filters = loadNewQuestFilters(saved);
        const validType = Array.isArray(saved?.type) && saved.type.every(key => Object.hasOwn(NEW_QUEST_FILTERS.type.options,key));
        this.auto = validType && filters.reward.length ? filters : null;
        this.autoIds = []; this.autoScanAfter = 0; this.attempted = new Set(); this.autoProcessed = new Set();
        this.routeRetryAt = 0; this.autoStatus = ""; this.autoAccepted = []; this.autoScanned = new Set();
        if (this.auto) this.uiSettings.newQuestFilters = loadNewQuestFilters(filters);
    }
    disableAuto() {
        if (!this.auto) return;
        this.auto = null; this.autoIds = []; this.autoAccepted = []; this.autoStatus = "";
        if (this.acceptRun?.automatic) this.cancelAcceptance();
        if (this.owner) BdApi.Data?.save?.(NAME,"auto_"+this.owner,null);
        if (!this.noticeSettings.newQuests) { this.clearCatalogRequest(); this.setPollStatus("Background checks are off"); }
        this.scheduleRender();
    }
    autoSettings(group,updateSummaries) {
        const owner = this.owner;
        const draft = loadNewQuestFilters(this.auto || this.uiSettings?.newQuestFilters);
        const content = element("div","dql-auto");
        const status = element("p","dql-sync");
        const actions = element("div","dql-tools");
        const choices = [];
        const apply = control("Enable Auto",() => {
            if (!owner || this.currentUserId() !== owner || !this.enabled || this.acceptingQuests) return;
            if (this.auto) this.disableAuto();
            else {
                if (!draft.reward.length) return;
                this.auto = loadNewQuestFilters(draft);
                this.uiSettings.newQuestFilters = loadNewQuestFilters(draft);
                this.saveUI(); BdApi.Data?.save?.(NAME,"auto_"+owner,this.auto);
                this.attempted.clear(); this.autoProcessed.clear(); this.autoScanned.clear(); this.routeRetryAt = this.autoScanAfter = 0;
                this.checkNotices(); this.pollCatalog();
            }
            refresh(); this.render();
        },"dql-test");
        const refresh = () => {
            updateSummaries();
            this.autoStatusNode.hidden = !this.auto;
            if (this.auto) setText(this.autoStatusNode,this.autoStatus || "Waiting for the catalog");
            const valid = !!(owner && draft.reward.length);
            apply.disabled = !valid || owner !== this.currentUserId();
            setText(apply,this.auto ? "Disable Auto" : "Enable Auto");
            for (const [btn,key,value] of choices) {
                btn.disabled = !!this.auto;
                btn.setAttribute("aria-pressed",String(value === "" ? !draft[key].length : draft[key].includes(value)));
            }
            setText(status,!owner ? "Sign in to configure Auto mode." : this.auto ?
                "On · New filters also apply to Auto. Removing the reward filter turns Auto off." :
                valid ? "Off · Enabling also saves these filters in New." : "Off · Select at least one reward.");
        };
        content.append(element("p","","Auto starts matching accepted quests and enrolls new ones. When Discord loses focus it can open Quests. Claim rewards manually."));
        for (const [key,{label,options}] of Object.entries(NEW_QUEST_FILTERS)) {
            const row = element("div","dql-options"); content.append(element("strong","",label),row);
            const choicesForGroup = key === "type" ? {"":"Any type",...options} : options;
            for (const [value,name] of Object.entries(choicesForGroup)) {
                const btn = control(name,() => {
                    const values = !value ? [] : draft[key].includes(value) ? draft[key].filter(v => v !== value) : [...draft[key],value];
                    draft[key] = loadNewQuestFilters({[key]:values})[key];
                    refresh();
                });
                if (key === "type" && TASK_HELP[value]) btn.title = TASK_HELP[value];
                choices.push([btn,key,value]); row.append(btn);
            }
        }
        const hints = element("div","dql-help");
        for (const [key,text] of Object.entries(TASK_HELP)) {
            const hint = element("p","");
            hint.append(element("strong","",NEW_QUEST_FILTERS.type.options[key]+" · "),element("span","",text));
            hints.append(hint);
        }
        content.append(hints);
        this.autoStatusNode = element("p","",this.autoStatus || "Waiting for the catalog");
        actions.append(apply); content.append(actions,status,this.autoStatusNode); group.append(content); refresh();
    }
    isBackground() {
        return document.visibilityState === "hidden" || document.hasFocus?.() === false;
    }
    openForQueue() {
        if (!this.isBackground()) return this.autoState("Waiting for Discord to lose focus");
        if (this.noticeNavigating || Date.now() < this.routeRetryAt) return;
        this.routeRetryAt = Date.now() + TIMING.routeRetry;
        this.autoState("Opening Quests");
        const owner = this.owner, token = this.updateOwner;
        this.openNoticeQuests(owner,"auto").then(ok => {
            if (!this.enabled || owner !== this.owner || token !== this.updateOwner) return;
            if (!ok) {
                this.autoState("Quests unavailable · retry scheduled");
                return;
            }
            this.scheduleRender(); this.autoScanAfter = 0;
        });
    }
    autoState(message) {
        if (message === this.autoStatus) return;
        this.autoStatus = message;
        if (this.autoStatusNode) setText(this.autoStatusNode,message);
        if (this.auto && this.panel?.isConnected) this.scheduleRender();
    }
    tickAuto() {
        if (!this.enabled || !this.auto || !this.owner || this.currentUserId() !== this.owner) return;
        if (this.acceptingQuests) return this.autoState("Accepting matching quests");
        if (this.pendingBatch || this.adding) return this.autoState("Waiting for your selection");
        if (this.lastRunSelection && !this.session) return this.autoState("Queue paused");
        if (window.navigator?.onLine === false) return this.autoState("Offline");
        if (Date.now() < this.retryAt) return this.autoState("Waiting for Discord’s retry window");
        if (this.noticeNavigating) return;
        if (document.querySelector(DIALOG)) return this.autoState("Waiting for the open dialog");
        const wanted = id => !this.excluded.has(id) && !this.autoProcessed.has(id) && !this.activeQueue?.has(id);
        const accepted = this.autoAccepted.filter(wanted);
        if (accepted.length && this.filterQuestStore?.quests) {
            const eligible = runnableQuests(this.filterQuestStore).filter(q => accepted.includes(q.id) && matchesNewQuestFilters(q,this.auto));
            if (eligible.length) this.startConfirmed(eligible.map(q => q.id));
        }
        if (this.lastRunSelection && !this.session) return;
        const ids = this.autoIds.filter(id => wanted(id) && !this.attempted.has(id));
        const unloaded = accepted.some(id => wanted(id) && !questStatus(this.filterQuestStore?.quests?.get(id)).enrolledAt);
        if (!ids.length && !unloaded) {
            const awaiting = this.autoIds.some(id => wanted(id) && this.attempted.has(id));
            return this.autoState(awaiting ? "Check unconfirmed quests · Auto stays on" :
                this.session ? "Queue running" : "Watching for matching quests");
        }
        if (!this.isQuestsPage()) {
            if (!unloaded && ids.every(id => this.autoScanned.has(id))) return this.autoState("Some quests need your input");
            return this.openForQueue();
        }
        if (!["new","all"].includes(this.uiSettings.state)) {
            if (!this.isBackground()) return this.autoState("Waiting for New or All");
            this.selectQuestFilter("new");
        }
        if (this.autoScanAfter > Date.now()) return;
        this.autoScanAfter = Date.now() + TIMING.autoScan;
        const candidates = this.acceptanceCandidates();
        for (const id of candidates.manualIds) this.autoScanned.add(id);
        const ready = candidates.ready.filter(item => ids.includes(item.id));
        if (ready.length) {
            this.autoState("Accepting matching quests");
            this.acceptNewQuests(true,new Set(ready.map(item => item.id)));
        } else this.autoState(candidates.manual ? "Some quests need your input" : "Waiting for matching cards");
    }
    getSettingsPanel() {
        const s = this.noticeSettings ||= this.loadNoticeSettings();
        const panel = element("div","dql-settings"), header = element("header",""), top = element("div","");
        top.append(element("h2","","Quest Launcher"), element("p","","Version " + PLUGIN_VERSION + "  ·  Queue and alerts autosave"));
        header.append(element("span","dql-mark"),top); panel.append(header);
        const summaries = [];
        const updateSummaries = () => { for (const update of summaries) update(); };
        const section = (title,describe) => {
            const group = element("details","dql-section"), summary = element("summary","");
            const caption = element("span","dql-caption"), info = element("small",""), badge = element("span","dql-badge");
            const body = element("div","dql-body");
            caption.append(element("strong","",title),info);
            summary.append(caption,badge); group.append(summary,body); panel.append(group);
            group.setAttribute("name","dql-settings-sections");
            summaries.push(() => {
                const [description,label,on] = describe();
                setText(info,description); setText(badge,label); badge.dataset.on = String(on);
            });
            return body;
        };
        const save = () => {
            updateSummaries();
            BdApi.Data?.save(NAME,"noticeSettings",s);
            if (!this.enabled) return;
            if (!s.pauseHover) for (const card of this.noticeCards.values())
                for (const reason of [...card.pauses]) if (reason !== "window") this.pauseNotice(card,reason,false);
            if (!s.newQuests) {
                this.closeNotice("new");
                if (!this.auto) { this.clearCatalogRequest(); this.setPollStatus("Background checks are off"); }
            }
            else if (this.pollStatus === "Background checks are off") this.setPollStatus("Waiting for the next check");
            this.checkNotices(); this.pollCatalog(); this.render();
        };
        const field = (group,key,title,help,min,max,factor = 1) => {
            const row = element("label","dql-field"), copy = element("div",""), input = element("input","");
            copy.append(element("strong","",title));
            if (help) copy.append(element("p","",help));
            input.setAttribute("aria-label",title);
            if (min == null) {
                input.type = "checkbox"; input.checked = s[key]; input.setAttribute("role","switch");
                input.setAttribute("aria-checked",String(input.checked));
            } else {
                input.type = "number"; input.min = min; input.max = max; input.value = s[key] / factor;
            }
            input.addEventListener("change",() => {
                if (min == null) {
                    s[key] = input.checked; input.setAttribute("aria-checked",String(input.checked));
                } else {
                    input.value = Math.max(min,Math.min(max,Math.round(Number(input.value) || min)));
                    s[key] = Number(input.value) * factor;
                    if (key === "checkSeconds" && !this.pollFailures) this.nextPoll = Date.now() + s[key] * 1000;
                }
                save();
            });
            row.append(copy,input); group.append(row); return input;
        };
        const queue = section("Queue",() => [
            s.safe ? "Games " + s.gameMinutes + " min · Videos " + s.videoSeconds + " sec" : "No scheduled breaks",
            s.safe ? "Safe mode" : "Parallel",s.safe
        ]);
        const safe = field(queue,"safe","Safe mode","Schedule breaks and pause on errors or stalled progress.");
        const schedule = element("div","dql-sub"), extra = element("div","dql-sub");
        queue.append(schedule);
        field(schedule,"gameMinutes","Between games (minutes)","Includes streams and activities.",0,1440);
        field(schedule,"videoSeconds","Between videos (seconds)","Zero starts the next video immediately.",0,3600);
        const longBreak = field(schedule,"longBreak","Longer breaks","Replaces the usual game break when more games are queued.");
        schedule.append(extra);
        field(extra,"every","After this many games","",1,50);
        field(extra,"longMinutes","Break length (minutes)","At least as long as the usual game break.",0,1440);
        const sync = () => { schedule.hidden = !s.safe; extra.hidden = !s.longBreak; };
        safe.addEventListener("input",() => { schedule.hidden = !safe.checked; });
        longBreak.addEventListener("input",() => { extra.hidden = !longBreak.checked; }); sync();
        field(queue,"resumeRestart","Resume after restart","Only resume a previously running queue. Manual pauses stay paused.");
        queue.append(element("p","dql-sync","Changes apply on the next start. Breaks never delay acceptance."));
        this.autoSettings(section("Auto mode",() => [
            this.auto ? ["reward","type"].map(group => this.auto[group].map(key => NEW_QUEST_FILTERS[group].options[key]).join(", ") || "Any type").join(" · ")
                : "Choose rewards and quest types",
            this.auto ? "On" : "Off",!!this.auto
        ]), updateSummaries);
        const alerts = section("Background notifications",() => [
            s.newQuests ? "Every " + s.checkSeconds / 60 + " min · " + (s.matching ? "My filters" : "All quests") :
                s.finished ? "Queue results only" : "Alerts disabled",
            s.newQuests || s.finished ? "On" : "Off",s.newQuests || s.finished
        ]);
        field(alerts,"newQuests","New quests","Check for new quests while Discord is open, even when minimized.");
        field(alerts,"matching","Use my filters","Only notify for the reward and quest types selected in New.");
        field(alerts,"finished","Queue finished","Show the result when the queue ends.");
        field(alerts,"windows","Windows notifications",typeof Notification !== "undefined" && Notification.permission === "granted" ?
            "Send system alerts when Discord is in the background." : "System permission unavailable. In-app alerts still work.");
        field(alerts,"checkSeconds","Check every (minutes)","The first catalog check sets a baseline.",1,60,60);
        this.statusNode = element("p","dql-sync",s.newQuests || this.auto ? this.pollStatus || "Waiting for Discord" : "Background checks are off");
        this.statusNode.setAttribute("role","status"); alerts.append(this.statusNode);
        const details = section("Sound & display",() => [
            "Show for " + s.displaySeconds + " sec · Snooze " + s.snoozeHours + " h",
            s.sound && s.volume ? s.volume + "%" : "Muted",false
        ]);
        field(details,"sound","Notification sound");
        const row = element("div","dql-field"), volume = element("input",""), value = element("span","",s.volume + "%");
        volume.type = "range"; volume.min = 0; volume.max = 100; volume.value = s.volume; volume.setAttribute("aria-label","Volume");
        volume.addEventListener("input",() => { s.volume = Number(volume.value); value.textContent = s.volume + "%"; updateSummaries(); });
        volume.addEventListener("change",save);
        const tools = element("div","dql-tools"); tools.append(volume,value,control("Test sound",() => this.playNoticeSound()));
        row.append(element("strong","","Volume"),tools); details.append(row);
        field(details,"displaySeconds","Show alerts for (seconds)","",1,300);
        field(details,"snoozeHours","Snooze for (hours)","",1,720);
        field(details,"pauseHover","Pause countdown on hover or focus");
        const actions = element("div","dql-tools");
        actions.append(control("Test notification",() => this.notifyQuests("Test notification",["New quest alerts will appear here."]),"dql-test"),
            control("Reset snooze & dismissals",() => {
                const state = this.noticeSnapshot?.history.newQuests; if (!state) return;
                state.snoozeUntil = 0;
                for (const id of Object.keys(state.dismissed)) delete state.shown[id];
                state.dismissed = {}; this.saveNoticeHistory(); this.checkNotices();
            }));
        alerts.append(actions); updateSummaries(); return panel;
    }
    renderFilters() {
        const heading = questHeading();
        if (!heading) { this.filterBar?.remove(); this.filterBar = null; this.restoreCards(); return; }
        if (!this.filterBar?.isConnected) {
            document.getElementById(FILTER_ID)?.remove();
            const bar = document.createElement("div"); bar.id = FILTER_ID;
            bar.setAttribute("role", "group"); bar.setAttribute("aria-label", "Quest filters");
            this.filterButtons = new Map();
            for (const [key, label] of [["all", "All"], ["new", "New"], ["active", "In progress"], ["rewards", "Rewards"]]) {
                const button = document.createElement("button"); button.type = "button";
                button.addEventListener("click", () => this.selectQuestFilter(key));
                this.filterButtons.set(key, {button, label}); bar.append(button);
            }
            const controls = [...(heading.children || [])].find(node =>
                [...(node.querySelectorAll?.(UI.buttons) || [])].some(btn => UI.filters.test(clean(btn.getAttribute?.("aria-label") || btn.textContent))));
            if (controls && heading.insertBefore) heading.insertBefore(bar, controls); else heading.append(bar);
            this.filterBar = bar;
        }
        if (this.filterBar.parentElement !== heading && this.filterBar.parent !== heading) heading.append(this.filterBar);
        if (this.filterHeading !== heading) {
            this.filterHeading?.removeAttribute("data-dql-heading"); this.filterHeading = heading;
        }
        if (heading.getAttribute("data-dql-heading") !== "true") heading.setAttribute("data-dql-heading", "true");
        const nativeFilter = [...(heading.querySelectorAll?.("button") || [])].find(button =>
            UI.filters.test(clean(button.getAttribute?.("aria-label") || button.textContent)));
        if (nativeFilter !== this.nativeFilterButton) {
            this.nativeFilterButton?.removeAttribute("data-dql-native-filter");
            this.nativeFilterButton = nativeFilter;
        }
        // Leave an active Discord filter accessible so it can be cleared.
        this.nativeFilterActive = !!nativeFilter && /\d/.test(nativeFilter.textContent);

        const cards = findQuestCards();
        const live = new Set(cards.map(questCardTarget));
        for (const card of this.filteredCards || []) if (!live.has(card)) card.removeAttribute("data-dql-filter-hidden");
        this.filteredCards = live;
        const counts = {all: 0, new: 0, active: 0, rewards: 0};
        for (const card of cards) {
            const target = questCardTarget(card);
            const quest = this.questForCard(card);
            const info = cardInfo(card, quest);
            counts.all++;
            const matchesNew = info.state === "new" && (!quest?.config?.expiresAt || Date.parse(quest.config.expiresAt) > Date.now()) && matchesNewQuestFilters(quest, this.uiSettings.newQuestFilters);
            if (matchesNew) counts.new++;
            if (info.state === "active" || info.state === "rewards") counts[info.state]++;
            const state = this.uiSettings.state;
            const hide = state === "new" ? !matchesNew : state !== "all" && state !== info.state;
            if (hide && target.getAttribute("data-dql-filter-hidden") !== "true") target.setAttribute("data-dql-filter-hidden", "true");
            if (!hide && target.hasAttribute("data-dql-filter-hidden")) target.removeAttribute("data-dql-filter-hidden");
        }
        const filtered = hasNewQuestFilters(this.uiSettings.newQuestFilters);
        for (const [key, {button, label}] of this.filterButtons) {
            const text = key === "new" && filtered ? `New · ${counts.new} ${counts.new === 1 ? "match" : "matches"}` : `${label} (${counts[key]})`;
            if (button.textContent !== text) button.textContent = text;
            const pressed = String(this.uiSettings.state === key);
            if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
            button.title = key === "new" && filtered ? "New quests matching your saved filters" :
                cards.length ? "" : "Quest cards are not loaded or their layout is not recognized.";
        }
        return counts;
    }
    persistQueue(running = !!this.session?.active) {
        if (!this.owner || !BdApi.Data?.save || this.currentUserId() !== this.owner) return;
        const ids = this.activeQueue ? [...this.activeQueue] : [];
        const key = "queue_" + this.owner;
        if (!ids.length && BdApi.Data.delete) BdApi.Data.delete(NAME,key);
        else BdApi.Data.save(NAME,key,ids.length ? {ids,plans:this.plans,running} : []);
    }
    restoreQueue() {
        const saved = this.owner && BdApi.Data?.load?.(NAME,"queue_" + this.owner);
        const ids = Array.isArray(saved) ? saved : saved?.ids;
        this.plans = newPlans(saved?.plans);
        this.restartPending = false;
        if (Array.isArray(ids) && ids.length) {
            this.activeQueue = new Set(ids);
            this.lastRunSelection = {owner:this.owner,ids:[...ids]};
            this.restartPending = saved.running === true;
            this.lastResult = "Paused · saved queue"; this.lastETA = null;
        }
    }
    resumeSaved() {
        if (!this.restartPending || !this.noticeSettings.resumeRestart || !this.lastRunSelection || this.adding ||
            this.session || this.acceptingQuests || !this.owner || this.currentUserId() !== this.owner ||
            window.navigator?.onLine === false || document.querySelector(DIALOG)) return;
        if (Date.now() < this.retryAt) return;
        const store = this.filterQuestStore?.quests;
        const ready = this.lastRunSelection.ids.every(id => {
            const local = store?.get(id), remote = this.catalog?.find(q => q.id === id);
            const status = questStatus(local);
            if (status.completedAt || status.claimedAt || (status.enrolledAt && getQuestTask(local))) return true;
            const cached = questStatus(remote);
            return !!(cached.completedAt || cached.claimedAt || Date.parse((local || remote)?.config?.expiresAt) <= Date.now());
        });
        if (!store?.size || !ready) {
            if (!this.isQuestsPage()) this.openForQueue();
            return;
        }
        this.toggleExecution();
    }
    endQueue() {
        this.restartPending = false;
        this.disableAuto();
        if (this.acceptRun) this.acceptRun.discard = true;
        this.cancelAcceptance();
        this.session?.finish("stopped");
        this.lastRunSelection = this.activeQueue = this.pendingBatch = null;
        this.adding = false; this.lastResult = ""; this.lastDetail = ""; this.lastProgress = [];
        this.retryIds = []; this.persistQueue(); this.render();
    }
    startConfirmed(ids,run = null) {
        if (!ids.length || !this.enabled || this.owner !== this.currentUserId() ||
            (this.acceptingQuests && (run !== this.acceptRun || run?.cancelled)) ||
            (this.lastRunSelection && !this.session) || window.navigator?.onLine === false ||
            Date.now() < this.retryAt || document.querySelector(DIALOG)) return [];
        const byId = new Map(runnableQuests(this.questStore()).map(q => [q.id,q]));
        const fresh = [...new Set(ids)].filter(id => byId.has(id) && !this.activeQueue?.has(id));
        if (!fresh.length) return [];
        if (this.session?.active) {
            for (const id of fresh) this.activeQueue.add(id);
            this.lastRunSelection.ids = [...this.activeQueue]; this.persistQueue(true);
            this.session.append(fresh.map(id => byId.get(id)));
        } else this.execute(fresh,false,run);
        return fresh;
    }
    execute(selection,resuming = false,run = null) {
        if (!this.enabled || this.session?.active || (this.acceptingQuests && (run !== this.acceptRun || run?.cancelled)) || this.rateLimited()) return;
        if (window.navigator?.onLine === false || document.querySelector(DIALOG)) {
            BdApi.UI.showToast("Reconnect and close any open dialog before starting.",{type:"info"}); return;
        }
        const owner = this.currentUserId();
        if (owner !== this.owner) { this.syncAccount(); return; }
        if (!owner && BdApi.Webpack?.getStore?.("UserStore")) return;
        let available;
        try { available = runnableQuests(this.questStore()); }
        catch { BdApi.UI.showToast("Quest data unavailable. Reopen Quests.",{type:"error"}); return; }
        const availableIds = new Set(available.map(q => q.id));
        this.activeQueue = new Set(selection ? selection.filter(id => availableIds.has(id)) : availableIds);
        this.restartPending = false;
        if (!resuming) this.plans = newPlans();
        if (!this.noticeSettings.safe) for (const plan of Object.values(this.plans)) plan.until = 0;
        this.persistQueue(true);
        this.lastResult = ""; this.lastDetail = ""; this.retryIds = [];
        const session = new ParallelSession((reason, error) => {
            if (this.session !== session) return;
            if (reason === "switched" || owner !== this.currentUserId()) { this.session = null; return; }
            this.retryIds = session.failures.filter(item => !item.skipped).map(f => f.id).filter(Boolean);
            if (reason === "paused" || error) {
                this.cancelAcceptance();
                this.lastRunSelection = {owner,ids:[...this.activeQueue]}; this.persistQueue(false);
            } else if (this.enabled) {
                this.activeQueue = null; this.lastRunSelection = null; this.persistQueue();
            }
            const skipped = session.failures.filter(item => item.skipped).length;
            const failures = session.failures.length - skipped;
            this.lastETA = session.estimatedSeconds();
            this.lastProgress = session.children.filter(child => child.current).map(child => ({lane: child.lane,
                name: child.current.config.messages?.questName || child.current.id, target: child.target,
                value: child.progress, active: false, confirmed: child.confirmed.has(child.current.id), ...child.visualProgress()}));
            const confirmed = session.children.reduce((sum, child) => sum + child.confirmed.size, 0);
            this.lastDetail = session.failures.filter(item => !item.skipped).map(item => item.name + ": " + item.detail).join("\n");
            this.lastResult = error ? "Paused · " + String(error.message || "unknown error").slice(0, 180)
                : reason === "empty" ? "No accepted quests found"
                : reason === "stopped" ? "Stopped"
                : reason === "paused" ? "Paused. Select Resume quests to continue."
                : `Confirmed ${confirmed} of ${session.total} · skipped: ${skipped} · failed: ${failures}${session.total - confirmed - failures - skipped > 0 ? " · remaining quests await confirmation" : ""}`;
            this.session = null; this.render();
            if (reason === "paused" && failures) BdApi.UI.showToast("Queue paused. Check the error, then resume or skip.",{type:"error"});
            if (reason === "stopped" || reason === "paused") return;
            if (error) console.error("[" + NAME + "] Quest script:", error);
            const messages = {empty: "No accepted incomplete quests.", done: "Queue processed. Check your rewards in Discord.",
                error: "DiscordQuest: " + String(error?.message || "Execution error. See the Discord console.").slice(0, 180), desktop: "This quest requires the official Discord desktop app."};
            messages.done = this.lastResult + ". Check your rewards in Discord.";
            const message = failures ? `Queue processed. Failed quests: ${failures}. Open View quest errors for details.` : (messages[reason] || messages.done);
            if (reason === "done" && this.noticeSettings.finished && this.noticeSettings.windows &&
                (document.visibilityState === "hidden" || document.hasFocus?.() === false) &&
                typeof Notification !== "undefined" && Notification.permission === "granted") {
                try {
                    const notification = new Notification(NAME, {body:message,tag:NAME+"-finished",silent:!this.noticeSettings.sound});
                    notification.onclick = () => this.openNoticeQuests(owner,"finished");
                    this.systemNotices.set("finished",{notification});
                } catch {}
            }
            if (reason !== "done" || failures || this.noticeSettings.finished)
                BdApi.UI.showToast(message, {type: reason === "error" || failures ? "error" : "info"});
        }, () => this.render());
        this.session = session;
        this.lastRunSelection = {owner, ids:[...this.activeQueue]};
        const valid = () => this.enabled && session.active && this.session === session && owner === this.currentUserId() && window.navigator?.onLine !== false;
        session.launch(this.lastRunSelection.ids,{valid, safe:this.noticeSettings.safe, policy:{...this.noticeSettings},plans:this.plans,
            checkpoint:() => this.persistQueue(), onLimit:error => this.noteLimit(error),
            onPriority:(id,current) => {
                const ids = [...this.activeQueue].filter(value => value !== id);
                ids.splice(current ? ids.indexOf(current)+1 : 0,0,id);
                this.activeQueue = new Set(ids); this.persistQueue();
            },
            onProcessed:id => { if (valid()) { this.autoProcessed.add(id); this.activeQueue.delete(id); this.persistQueue(); } }});
    }
    acceptanceCandidates(now = Date.now()) {
        const result = {ready: [], manual: 0, reasons:[],manualIds:[]}; const seen = new Set();
        for (const card of findQuestCards()) {
            if (!this.acceptanceCardVisible(card)) continue;
            const quest = this.questForCard(card), id = quest?.id;
            if (!id || seen.has(id)) continue; seen.add(id);
            const status = quest.userStatus ?? quest.user_status ?? {};
            const tasks = (quest.config?.taskConfig ?? quest.config?.taskConfigV2)?.tasks || {};
            if (status.enrolledAt || status.enrolled_at || status.completedAt || status.completed_at || status.claimedAt || status.claimed_at ||
                !(Date.parse(quest.config?.expiresAt) > now)) continue;
            if (cardInfo(card, quest).state !== "new" || !["all", "new"].includes(this.uiSettings.state) ||
                !matchesNewQuestFilters(quest, this.uiSettings.newQuestFilters)) continue;
            const {button,kind,reason} = nativeAction(card,quest);
            if (reason) {
                result.manual++; result.manualIds.push(id);
                result.reasons.push((quest.config.messages?.questName || "Quest") + " · " + reason);
                continue;
            }
            result.ready.push({id, card, mobile:!!tasks.WATCH_VIDEO_ON_MOBILE, button, video:kind === "watch"});
        }
        return result;
    }
    acceptanceCardVisible(card) {
        if (card.isConnected === false) return false;
        for (let node = card; node && node !== document.body; node = node.parentElement) {
            if (node.hidden || node.getAttribute?.("data-dql-filter-hidden") === "true" || node.getAttribute?.("aria-hidden") === "true") return false;
            const style = window.getComputedStyle?.(node);
            if (style?.display === "none" || style?.visibility === "hidden" || style?.visibility === "collapse" || style?.contentVisibility === "hidden") return false;
        }
        // Laid-out cards below the viewport still count; display:none cards do not.
        return !card.getClientRects || card.getClientRects().length > 0;
    }
    acceptanceDialog(modal, watch) {
        if (modal.getAttribute?.("role") === "alertdialog") return null;
        const text = (modal.textContent || "").replace(/\s+/g, " ");
        // Require quest-specific handoff text. Never dismiss generic QR, login or verification prompts.
        const phone = /continue on your phone|продовж\S* на (?:своєму )?телефоні|продолж\S* на (?:своем |своём )?телефоне/i.test(text)
            && /QR[\s-]*(?:code|код)/i.test(text) && /quest|квест|завдан|задан/i.test(text);
        if (!phone && !(watch && modal.querySelector?.("video"))) return null;
        if (modal.querySelector?.('input, [role="alertdialog"], [class*="captcha" i]')?.nodeType) return null;
        const matches = [...(modal.querySelectorAll?.(UI.buttons) || [])].filter(button => questAction(button) === "close" && usable(button));
        if (matches.length !== 1) return null;
        const [close] = matches;
        close.click();
        return phone ? "phone" : "video";
    }
    waitForAcceptance(ms) {
        return new Promise(resolve => {
            this.acceptResolve = resolve;
            this.acceptTimer = setTimeout(() => { this.acceptTimer = this.acceptResolve = null; resolve(); }, ms);
        });
    }
    cancelAcceptance() {
        if (this.acceptRun) this.acceptRun.cancelled = true;
        clearTimeout(this.acceptTimer); this.acceptTimer = null; this.acceptResolve?.(); this.acceptResolve = null;
    }
    async acceptNewQuests(startAfter = false,autoIds = null) {
        if (!this.enabled || this.acceptingQuests || (this.session?.active && !autoIds) || window.navigator?.onLine === false || this.rateLimited()) return;
        const owner = this.currentUserId();
        if (!owner) return BdApi.UI.showToast("Sign in before accepting quests.", {type:"error"});
        if (document.querySelector(DIALOG)) return BdApi.UI.showToast("Close the open dialog before accepting quests.", {type:"info"});
        const run = this.acceptRun = {automatic:!!autoIds};
        const valid = () => this.enabled && this.acceptRun === run && !run.cancelled && this.currentUserId() === owner && this.isQuestsPage() &&
            window.navigator?.onLine !== false && !(Date.now() < this.retryAt);
        const ids = new Set(this.pendingBatch?.owner === owner ? this.pendingBatch.ids : []);
        const confirmed = new Set(), pending = new Set();
        const reconcile = () => {
            const store = this.questStore();
            for (const id of pending) {
                const quest = store.getQuest(id) ?? store.quests.get(id);
                const s = questStatus(quest);
                if (!s.enrolledAt && !s.completedAt && !s.claimedAt) continue;
                pending.delete(id); confirmed.add(id);
                if (!s.completedAt && !s.claimedAt && getQuestTask(quest)) ids.add(id);
            }
        };
        const launchReady = () => {
            if (!startAfter || !valid() || !ids.size || document.querySelector(DIALOG)) return;
            const started = this.startConfirmed([...ids],run);
            if (started.length) {
                this.pendingBatch = null;
                for (const id of started) ids.delete(id);
            }
        };
        let stopped = false, manual = 0;
        try {
            const candidates = this.acceptanceCandidates(); manual = candidates.manual;
            const selected = candidates.ready.filter(item => !this.excluded.has(item.id) && (!autoIds || autoIds.has(item.id)));
            if (!selected.length) return;
            this.acceptingQuests = true; this.render();
            for (const [i, candidate] of selected.entries()) {
                // Wait only for Discord confirmation and dialog transitions.
                if (!valid()) return;
                const late = document.querySelector(DIALOG);
                if (late && (!i || this.acceptanceDialog(late,false) !== "phone")) { stopped = true; break; }
                if (late) {
                    for (let step=0; step*TIMING.closePoll<TIMING.closeLimit && document.querySelector(DIALOG) === late; step++) {
                        await this.waitForAcceptance(TIMING.closePoll);
                        if (!valid()) return;
                    }
                    if (document.querySelector(DIALOG)) { stopped = true; break; }
                }
                reconcile(); launchReady();
                if (!valid()) return;
                const current = this.acceptanceCandidates().ready.find(item => item.id === candidate.id);
                if (!current || current.button.isConnected === false) continue;
                pending.add(current.id);
                this.attempted?.add(current.id);
                current.button.click();
                let closed = null, idle = 0, phone = false;
                for (let attempt = 0; attempt*TIMING.confirmPoll < TIMING.confirmLimit; attempt++) {
                    if (!valid()) return;
                    reconcile();
                    const modal = document.querySelector(DIALOG);
                    if (modal && modal !== closed) {
                        if (closed) { stopped = true; break; }
                        const kind = this.acceptanceDialog(modal,current.video);
                        if (!kind) {
                            // Give a newly mounted dialog one render pass to load its heading.
                            if (!attempt && !modal.textContent && modal.nodeType) { await this.waitForAcceptance(TIMING.mount); continue; }
                            stopped = true; break;
                        }
                        closed = modal; phone = kind === "phone";
                    }
                    if (!document.querySelector(DIALOG)) {
                        // The store can update just before the handoff mounts.
                        if (confirmed.has(current.id) && (closed || idle * TIMING.confirmPoll >=
                            (current.mobile || current.video ? TIMING.handoff : TIMING.confirmPoll))) break;
                        if (phone && idle * TIMING.confirmPoll >= TIMING.handoff) break;
                        idle++;
                    } else idle = 0;
                    await this.waitForAcceptance(TIMING.confirmPoll);
                }
                if (!valid()) return;
                reconcile();
                if (stopped || document.querySelector(DIALOG)) { stopped = true; break; }
                launchReady();
                if (!startAfter && !phone && pending.has(current.id)) { stopped = true; break; }
            }
            if (!valid()) return;
            reconcile(); launchReady();
            const summary = ["Accepted " + questCount(confirmed.size)];
            if (manual) summary.push(manual === 1 ? "1 requires manual action" : manual + " require manual action");
            if (pending.size) summary.push(pending.size + " awaiting confirmation");
            if (stopped) summary.push("batch stopped · check Discord before retrying");
            BdApi.UI.showToast(summary.join(" · "), {type:"info"});
            this.checkNotices();
        } catch (error) {
            stopped = true;
            if (valid()) BdApi.UI.showToast("Acceptance stopped · " + String(error.message || error).slice(0,120), {type:"error"});
        } finally {
            if (this.acceptRun === run) {
                if (!run.discard && this.enabled && this.currentUserId() === owner && ids.size && !autoIds) {
                    if (this.lastResult?.startsWith("Paused") && this.activeQueue) {
                        for (const id of ids) this.activeQueue.add(id);
                        this.lastRunSelection.ids = [...this.activeQueue]; this.persistQueue();
                    } else this.pendingBatch = {owner,ids:[...ids]};
                    this.adding = false;
                }
                this.acceptingQuests = false; this.acceptRun = null;
                if (autoIds && this.auto && this.currentUserId() === owner) {
                    this.checkNotices();
                    this.autoState(stopped ? "Waiting for Discord · Auto stays on" :
                        pending.size ? "Waiting for enrollment confirmation" : this.session ? "Queue running" : "Watching for matching quests");
                }
                if (startAfter && !autoIds && !run.cancelled && this.session?.active) {
                    this.pickerOpen = false; this.selectQuestFilter("active");
                } else this.render();
            }
        }
    }
    async checkPluginUpdate() {
        // Local feature builds must not be replaced by the stable main branch.
        if (PLUGIN_VERSION.endsWith("-dev")) return;
        if (!this.enabled || this.updateChecking || this.updateWriting || !BdApi.Net?.fetch || !BdApi.UI?.showNotification) return;
        const owner = this.updateOwner; this.updateChecking = true;
        try {
            const response = await BdApi.Net.fetch(UPDATE_URL, {timeout: 10000});
            if (!response.ok) throw new Error(`Update check HTTP ${response.status}`);
            const source = await response.text();
            if (!this.enabled || this.updateOwner !== owner) return;
            const header = source.match(/^\s*\/\*\*[\s\S]*?\*\//)?.[0] || "";
            const name = header.match(/@name\s+([^\r\n]+)/)?.[1]?.trim();
            const version = header.match(/@version\s+(\d+\.\d+\.\d+)\s*(?:\r?\n|\*\/)/)?.[1];
            if (name !== NAME || !version || !source.includes("module.exports")) throw new Error("Invalid plugin update file");
            const incoming = version.split(".").map(Number), installed = PLUGIN_VERSION.split(".").map(Number);
            const difference = incoming.map((value, index) => value - installed[index]).find(value => value !== 0) || 0;
            if (difference <= 0 || this.updateCandidate?.version === version) return;
            // Compile for syntax validation without running the downloaded code.
            new Function(source);
            this.updateNotification?.close?.();
            this.updateCandidate = {version, source};
            this.updateNotification = BdApi.UI.showNotification({
                title: "DiscordQuestLauncher Update Available",
                content: `Version ${version} is available. Update now? Active quests will finish before installation.`,
                duration: Infinity,
                actions: [{label: "Update", onClick: () => this.requestPluginUpdate()},
                    {label: "Later", onClick: () => this.updateNotification?.close?.()}]
            });
        } catch (error) {
            if (this.enabled && this.updateOwner === owner) console.error(`[${NAME}] Update check:`, error);
        } finally { if (this.updateOwner === owner) this.updateChecking = false; }
    }
    requestPluginUpdate() {
        if (!this.enabled || !this.updateCandidate || this.updateWriting || this.updateWaitTimer) return;
        if (this.session?.active || this.acceptingQuests) {
            BdApi.UI.showToast("Update will install when the current quest run ends.", {type: "info"});
            this.updateWaitTimer = setInterval(() => {
                if (!this.session?.active && !this.acceptingQuests) { clearInterval(this.updateWaitTimer); this.updateWaitTimer = null; this.installPluginUpdate(); }
            }, 1000);
        } else this.installPluginUpdate();
    }
    async installPluginUpdate() {
        if (!this.enabled || this.session?.active || this.acceptingQuests || !this.updateCandidate || this.updateWriting) return;
        const owner = this.updateOwner, candidate = this.updateCandidate; this.updateWriting = true;
        try {
            const folder = BdApi.Plugins?.folder;
            if (!folder) throw new Error("BetterDiscord plugins folder unavailable");
            const fs = require("fs"), path = require("path");
            const target = path.join(folder, NAME + ".plugin.js");
            const temporary = target + ".tmp";
            await fs.promises.copyFile(target, target + ".backup");
            await fs.promises.writeFile(temporary, candidate.source, "utf8");
            if (!this.enabled || this.updateOwner !== owner || this.session?.active || this.acceptingQuests) return;
            await fs.promises.rename(temporary,target);
            if (!this.enabled || this.updateOwner !== owner) return;
            this.updateNotification?.close?.(); this.updateCandidate = null;
            BdApi.UI.showToast(`DiscordQuestLauncher updated to ${candidate.version}.`, {type: "success"});
        } catch (error) {
            if (this.enabled && this.updateOwner === owner) {
                console.error(`[${NAME}] Update installation:`, error);
                BdApi.UI.showToast("Update failed. Try again or download the plugin from GitHub.", {type: "error"});
            }
        } finally { if (this.updateOwner === owner) this.updateWriting = false; }
    }
    stop() {
        this.enabled = false;
        this.clearCatalogRequest(); this.catalog = null; this.statusNode = null; this.autoStatusNode = null;
        this.unbindStores(); clearTimeout(this.storeTimer); this.storeTimer = null;
        this.observing = false; this.route = null; this.filterQuestStore = null;
        clearTimeout(this.blurTimer); this.blurTimer = null; window.removeEventListener("blur",this.onBackground);
        window.removeEventListener("online", this.onOnline); window.removeEventListener("offline", this.onOffline);
        clearTimeout(this.noticeNavigationTimer); this.noticeNavigationResolve?.();
        this.noticeNavigationTimer = null; this.noticeNavigationResolve = null; this.noticeNavigating = false;
        this.acceptRun = null; this.acceptingQuests = false; clearTimeout(this.acceptTimer);
        this.acceptTimer = null; this.acceptResolve?.(); this.acceptResolve = null;
        this.updateOwner = null; clearInterval(this.updateCheckTimer); clearInterval(this.updateWaitTimer);
        this.updateCheckTimer = null; this.updateWaitTimer = null; this.updateNotification?.close?.();
        this.updateNotification = null; this.updateCandidate = null;
        document.removeEventListener?.("visibilitychange", this.noticeVisibilityListener);
        this.noticeVisibilityListener = null;
        if (this.audioContext) { this.audioContext.close().catch(() => {}); this.audioContext = null; }
        for (const kind of [...(this.noticeCards?.keys() || [])]) this.closeNotice(kind);
        clearInterval(this.noticeAnimationTimer); this.noticeAnimationTimer = null;
        for (const notice of this.systemNotices?.values() || []) notice.notification.close(); this.systemNotices?.clear();
        this.testNotice = null; this.noticeSnapshot = null;
        for (const hint of this.rewardHints || []) hint.remove(); this.rewardHints?.clear();
        clearInterval(this.noticeTimer); this.noticeTimer = null;
        this.observer?.disconnect(); this.observer = null;
        window.removeEventListener("popstate", this.routeListener);
        clearInterval(this.routeTimer); clearTimeout(this.renderTimer); this.renderTimer = null;
        this.session?.finish("stopped"); this.session = null; this.queueSession = null;
        this.panel?.remove(); this.panel = null;
        this.filterBar?.remove(); this.filterBar = null; this.restoreCards();
        BdApi.DOM.removeStyle(NAME);
    }
};
module.exports.filters = {questAction, cardCategory, classifyQuestCard, cardInfo, findQuestCards, questCardTarget};

function getQuestModule(name, predicate) {
    const store = BdApi.Webpack?.getStore?.(name);
    if (predicate(store)) return store;
    const found = BdApi.Webpack?.getModule?.(predicate, {searchExports: true});
    if (predicate(found)) return found;
    throw new Error(`Discord module unavailable: ${name}. Reopen Quests or update the plugin.`);
}

function getQuestStore() {
    return getQuestModule("QuestsStore", item => typeof item?.quests?.values === "function" && typeof item?.getQuest === "function");
}

function runOriginalScript(session, lane, selection) {
const byId = new Map(runnableQuests(getQuestStore()).map(q => [q.id,q]));
const quests = selection.map(id => byId.get(id)).filter(q => q && laneFor(q) === lane).reverse();
let isApp = typeof DiscordNative !== "undefined"

session.setQueue(quests);
if(quests.length === 0) {
	console.log("You don't have any uncompleted quests!"); session.finish("empty");
} else {
	// The raw HTTP transport also has these verbs, but accepts URL strings.
	// Discord's REST client accepts request objects and has no Request constructor.
	const originalApi = discordClient();
	const api = {get: (...args) => session.request(originalApi, "get", args), post: (...args) => session.request(originalApi, "post", args)};
    let doJob = function() {
        if (!session.active || !session.valid()) return;
        session.clearQuest();
        if (session.current) {
            const id = session.current.id;
            const success = !session.failures.some(item => item.id === id);
            if (success) session.plan.count++;
            const pause = success && quests.length ? breakSeconds(session.policy,lane,session.plan.count) : 0;
            session.plan.until = pause ? Date.now() + pause * 1000 : 0;
            session.onProcessed(id);
        }
        session.transitioning = true;
        session.current = null;
        session.remaining = quests.length;
        if (!quests.length) { session.finish(); return; }
        session.onUpdate();
        if (session.waitSeconds()) {
            let timer;
            const clear = () => { clearTimeout(timer); session.resumeNow = null; };
            session.cleanup(clear);
            session.resumeNow = () => {
                if (!session.valid() || !session.active || !session.transitioning) return;
                clear(); session.cleanups.delete(clear);
                try { begin(); } catch (error) { session.fail(error); }
            };
            const tick = () => {
                if (!session.active || !session.valid()) return;
                const ms = session.plan.until - Date.now();
                if (ms <= 0) session.resumeNow?.();
                else timer = setTimeout(tick, Math.min(ms, 86400000));
            };
            tick();
        } else begin();
    };
    session.enqueue = additions => {
        quests.unshift(...[...additions].reverse());
        session.total += additions.length;
        session.pending = [...quests]; session.remaining = quests.length;
    };
    session.prioritize = id => {
        if (!session.active || !session.valid()) return;
        const index = quests.findIndex(q => q.id === id);
        if (index < 0) return;
        quests.push(...quests.splice(index,1)); session.pending = [...quests];
        session.onPriority(id,session.current?.id);
        if (session.resumeNow) session.resumeNow();
        else session.onUpdate();
    };
    session.skip = () => {
        if (!session.active || !session.current || session.transitioning) return;
        session.failures.push({id:session.current.id,name:session.current.config.messages?.questName || session.current.id,detail:"Skipped",skipped:true});
        doJob();
    };
    function begin() {
        if (!session.active || !session.valid()) return;
        if (session.plan.until) { session.plan.until = 0; session.checkpoint(); }
        session.transitioning = false;
        const available = new Map(runnableQuests(getQuestStore()).map(q => [q.id,q]));
        let quest;
        while (quests.length && !quest) {
            const q = quests.pop(); quest = available.get(q.id);
            if (!quest) { session.onProcessed(q.id); session.pending = session.pending.filter(item => item.id !== q.id); }
        }
        if(!quest) { session.finish(); return; }
		session.beginQuest(quest, quests.length);
		try {

		const pid = Math.floor(Math.random() * 30000) + 1000
		
		const questName = quest.config.messages.questName
		const taskConfig = quest.config.taskConfig ?? quest.config.taskConfigV2
		const taskName = getQuestTask(quest)
		const taskData = taskConfig.tasks[taskName]
		const applicationId = quest.config.application?.id ?? taskData.applications?.[0]?.id
		const secondsNeeded = taskData.target
		let secondsDone = questStatus(quest).progress?.[taskName]?.value ?? 0

		if(taskName === "WATCH_VIDEO" || taskName === "WATCH_VIDEO_ON_MOBILE") {
			const speed = 7
			let completed = false
			let fn = async () => {			
				while(true) {
					const remaining = Math.min(speed, secondsNeeded - secondsDone)
					await session.sleep(remaining * 1000)

					const timestamp = secondsDone + speed
					const res = await api.post({url: `/quests/${quest.id}/video-progress`, body: {timestamp: Math.min(secondsNeeded, timestamp + Math.random())}})
					completed = res.body.completed_at != null
					secondsDone = Math.min(secondsNeeded, timestamp)

					if(timestamp >= secondsNeeded) {
						break
					}
				}
				if(!completed) {
					await api.post({url: `/quests/${quest.id}/video-progress`, body: {timestamp: secondsNeeded}})
				}
				console.log("Quest completed!")
				doJob()
			}
			fn().catch(error => session.failQuest(quest, error, doJob))
			console.log(`Spoofing video for ${questName}.`)
		} else if(taskName === "PLAY_ON_DESKTOP") {
			if(!isApp) {
				console.log("This no longer works in browser for non-video quests. Use the discord desktop app to complete the", questName, "quest!"); session.finish("desktop");
			} else {
				const RunningGameStore = getQuestModule("RunningGameStore", item => typeof item?.getRunningGames === "function" && typeof item?.getGameForPID === "function");
				const FluxDispatcher = getQuestModule("Dispatcher", item => typeof item?.dispatch === "function" && typeof item?.subscribe === "function" && typeof item?.unsubscribe === "function");
				api.get({url: `/applications/public?application_ids=${applicationId}`}).then(res => {
					const appData = res.body[0]
					const exeName = appData.executables?.find(x => x.os === "win32")?.name?.replace(">","") ?? appData.name.replace(/[\/\\:*?"<>|]/g, "")
					
					const fakeGame = {
						cmdLine: `C:\\Program Files\\${appData.name}\\${exeName}`,
						exeName,
						exePath: `c:/program files/${appData.name.toLowerCase()}/${exeName}`,
						hidden: false,
						isLauncher: false,
						id: applicationId,
						name: appData.name,
						pid: pid,
						pidPath: [pid],
						processName: appData.name,
						start: Date.now(),
					}
					const realGames = RunningGameStore.getRunningGames()
					const fakeGames = [fakeGame]
					const realGetRunningGames = RunningGameStore.getRunningGames
					const realGetGameForPID = RunningGameStore.getGameForPID
                    session.cleanup(() => {
                        if (RunningGameStore.getRunningGames === realGetRunningGames) return;
                        RunningGameStore.getRunningGames = realGetRunningGames;
                        RunningGameStore.getGameForPID = realGetGameForPID;
                        FluxDispatcher.dispatch({type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: realGames, games: realGames});
                    });
					RunningGameStore.getRunningGames = () => fakeGames
					RunningGameStore.getGameForPID = (pid) => fakeGames.find(x => x.pid === pid)
					FluxDispatcher.dispatch({type: "RUNNING_GAMES_CHANGE", removed: realGames, added: [fakeGame], games: fakeGames})
					
					let fn = data => {
					if (!session.active) return;
						let progress = quest.config.configVersion === 1 ? data.userStatus.streamProgressSeconds : Math.floor(data.userStatus.progress.PLAY_ON_DESKTOP.value)
						console.log(`Quest progress: ${progress}/${secondsNeeded}`)
						
						if(progress >= secondsNeeded) {
							console.log("Quest completed!")
							
							RunningGameStore.getRunningGames = realGetRunningGames
							RunningGameStore.getGameForPID = realGetGameForPID
							FluxDispatcher.dispatch({type: "RUNNING_GAMES_CHANGE", removed: [fakeGame], added: [], games: []})
							session.unsubscribe(FluxDispatcher, "QUESTS_SEND_HEARTBEAT_SUCCESS", fn)
							
							doJob()
						}
					}
					session.subscribe(FluxDispatcher, "QUESTS_SEND_HEARTBEAT_SUCCESS", fn, quest.id, error => session.failQuest(quest, error, doJob))
					
					console.log(`Spoofed your game to ${appData.name}. Wait for ${Math.ceil((secondsNeeded - secondsDone) / 60)} more minutes.`)
				}).catch(error => session.failQuest(quest, error, doJob))
			}
		} else if(taskName === "STREAM_ON_DESKTOP") {
			if(!isApp) {
				console.log("This no longer works in browser for non-video quests. Use the discord desktop app to complete the", questName, "quest!"); session.finish("desktop");
			} else {
				const ApplicationStreamingStore = getQuestModule("ApplicationStreamingStore", item => typeof item?.getStreamerActiveStreamMetadata === "function");
				const FluxDispatcher = getQuestModule("Dispatcher", item => typeof item?.dispatch === "function" && typeof item?.subscribe === "function" && typeof item?.unsubscribe === "function");
				let realFunc = ApplicationStreamingStore.getStreamerActiveStreamMetadata
                session.cleanup(() => { ApplicationStreamingStore.getStreamerActiveStreamMetadata = realFunc; });
				ApplicationStreamingStore.getStreamerActiveStreamMetadata = () => ({
					id: applicationId,
					pid,
					sourceName: null
				})
				
				let fn = data => {
					if (!session.active) return;
					let progress = quest.config.configVersion === 1 ? data.userStatus.streamProgressSeconds : Math.floor(data.userStatus.progress.STREAM_ON_DESKTOP.value)
					console.log(`Quest progress: ${progress}/${secondsNeeded}`)
					
					if(progress >= secondsNeeded) {
						console.log("Quest completed!")
						
						ApplicationStreamingStore.getStreamerActiveStreamMetadata = realFunc
						session.unsubscribe(FluxDispatcher, "QUESTS_SEND_HEARTBEAT_SUCCESS", fn)
						
						doJob()
					}
				}
				session.subscribe(FluxDispatcher, "QUESTS_SEND_HEARTBEAT_SUCCESS", fn, quest.id, error => session.failQuest(quest, error, doJob))
				
				console.log(`Spoofed your stream to the target game. Stream any window in vc for ${Math.ceil((secondsNeeded - secondsDone) / 60)} more minutes.`)
				console.log("Remember that you need at least 1 other person to be in the vc!")
			}
		} else if(taskName === "PLAY_ACTIVITY") {
			const ChannelStore = getQuestModule("ChannelStore", item => typeof item?.getSortedPrivateChannels === "function");
			let channelId = ChannelStore.getSortedPrivateChannels()?.[0]?.id;
			if (!channelId) {
				const GuildChannelStore = getQuestModule("GuildChannelStore", item => typeof item?.getAllGuilds === "function");
				channelId = Object.values(GuildChannelStore.getAllGuilds()).find(item => item?.VOCAL?.length)?.VOCAL[0]?.channel?.id;
			}
			if (!channelId) throw new Error("No voice/private channel available for this activity quest.");
			const streamKey = `call:${channelId}:1`
			
			let fn = async () => {
				console.log("Completing quest", questName, "-", quest.config.messages.questName)
				
				while(true) {
					const res = await api.post({url: `/quests/${quest.id}/heartbeat`, body: {stream_key: streamKey, terminal: false}})
					const progress = res.body.progress.PLAY_ACTIVITY.value
					console.log(`Quest progress: ${progress}/${secondsNeeded}`)
					
					await session.sleep(20 * 1000)
					
					if(progress >= secondsNeeded) {
						await api.post({url: `/quests/${quest.id}/heartbeat`, body: {stream_key: streamKey, terminal: true}})
						break
					}
				}
				
				console.log("Quest completed!")
				doJob()
			}
			fn().catch(error => session.failQuest(quest, error, doJob))
		}
		} catch(error) { session.failQuest(quest, error, doJob); }
	}
	doJob()
}
}
