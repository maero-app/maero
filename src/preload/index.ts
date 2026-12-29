import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import type { IdeApi } from '@shared/types'

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: IdeApi = {
  usage: {
    get: () => ipcRenderer.invoke('usage:get'),
    refresh: () => ipcRenderer.invoke('usage:refresh'),
    geminiRecheck: () => ipcRenderer.invoke('usage:gemini-recheck'),
    onUpdate: (cb) => on('usage:update', cb)
  },
  resource: {
    get: () => ipcRenderer.invoke('resource:get'),
    watch: (w) => ipcRenderer.send('resource:watch', w),
    onUpdate: (cb) => on('resource:update', cb)
  },
  remote: {
    status: () => ipcRenderer.invoke('remote:status'),
    setEnabled: (on) => ipcRenderer.invoke('remote:set-enabled', on),
    links: () => ipcRenderer.invoke('remote:links'),
    regenerate: () => ipcRenderer.invoke('remote:regenerate'),
    pushTest: () => ipcRenderer.invoke('remote:push-test'),
    setConfig: (patch) => ipcRenderer.invoke('remote:set-config', patch),
    pairStart: () => ipcRenderer.invoke('remote:pair-start'),
    pairCancel: () => ipcRenderer.invoke('remote:pair-cancel'),
    devices: () => ipcRenderer.invoke('remote:devices'),
    revokeDevice: (id) => ipcRenderer.invoke('remote:revoke-device', id),
    clearPhoneLock: () => ipcRenderer.invoke('remote:clear-phone-lock'),
    caInfo: () => ipcRenderer.invoke('remote:ca-info'),
    accessLog: () => ipcRenderer.invoke('remote:access-log'),
    onStatus: (cb) => on('remote:status', cb)
  },
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    onChanged: (cb) => on('models:changed', cb)
  },
  startNotice: () => ipcRenderer.invoke('start-notice'),
  pty: {
    spawn: (req) => ipcRenderer.invoke('pty:spawn', req),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.send('pty:kill', id),
    foreground: (id) => ipcRenderer.invoke('pty:foreground', id),
    list: () => ipcRenderer.invoke('pty:list'),
    screen: (id) => ipcRenderer.invoke('pty:screen', id),
    onData: (cb) => on('pty:data', cb),
    onExit: (cb) => on('pty:exit', cb)
  },
  rules: {
    get: (projectDir) => ipcRenderer.invoke('rules:get', projectDir),
    save: (scope, projectDir, text, base) => ipcRenderer.invoke('rules:save', scope, projectDir, text, base),
    onChanged: (cb) => on('rules:changed', cb)
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    add: (agent, name) => ipcRenderer.invoke('profiles:add', agent, name),
    setActive: (agent, name) => ipcRenderer.invoke('profiles:setActive', agent, name),
    names: () => ipcRenderer.invoke('profiles:names'),
    onChanged: (cb) => on('profiles:changed', cb)
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    pick: () => ipcRenderer.invoke('projects:pick'),
    create: (name) => ipcRenderer.invoke('projects:create', name),
    update: (id, patch) => ipcRenderer.invoke('projects:update', id, patch),
    remove: (id) => ipcRenderer.invoke('projects:remove', id),
    trustPick: (id) => ipcRenderer.invoke('projects:trust-pick', id),
    untrust: (id, path) => ipcRenderer.invoke('projects:untrust', id, path),
    onChanged: (cb) => on('projects:changed', cb)
  },
  acp: { status: () => ipcRenderer.invoke('acp:status') },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
    onOpen: (cb) => on('settings:open', cb)
  },
  firstRun: {
    get: () => ipcRenderer.invoke('first-run:get'),
    setStep: (step) => ipcRenderer.invoke('first-run:step', step),
    done: () => ipcRenderer.invoke('first-run:done'),
    check: (tool) => ipcRenderer.invoke('first-run:check', tool),
    optional: () => ipcRenderer.invoke('first-run:optional'),
    login: (tool) => ipcRenderer.invoke('first-run:login', tool),
    cancelLogin: (tool) => ipcRenderer.invoke('first-run:login-cancel', tool),
    onGuide: (cb) => on('first-run:guide', cb)
  },
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    restart: (confirmed) => ipcRenderer.invoke('update:restart', confirmed),
    onState: (cb) => on('update:state', cb)
  },
  shortcuts: {
    status: () => ipcRenderer.invoke('shortcuts:status'),
    onStatus: (cb) => on('shortcuts:status', cb),
    onRun: (cb) => on('shortcuts:run', cb),
    recording: (v) => ipcRenderer.send('shortcuts:recording', v)
  },
  chat: {
    open: (req) => ipcRenderer.invoke('chat:open', req),
    send: (id, text, atts, mode) => ipcRenderer.invoke('chat:send', id, text, atts, mode),
    enqueue: (id, text, atts, mode) => ipcRenderer.invoke('chat:enqueue', id, text, atts, mode),
    queue: (id) => ipcRenderer.invoke('chat:queue', id),
    imageData: (path) => ipcRenderer.invoke('chat:image-data', path),
    saveFile: (path) => ipcRenderer.invoke('chat:save-file', path),
    copyImage: (path) => ipcRenderer.invoke('chat:copy-image', path),
    queueRemove: (id, itemId) => ipcRenderer.send('chat:queue-remove', id, itemId),
    queueMove: (id, itemId, d) => ipcRenderer.send('chat:queue-move', id, itemId, d),
    queueSendNow: (id, itemId) => ipcRenderer.invoke('chat:queue-send-now', id, itemId),
    onQueue: (cb) => on('chat:queue', cb),
    stop: (id) => ipcRenderer.send('chat:stop', id),
    close: (id) => ipcRenderer.send('chat:close', id),
    list: () => ipcRenderer.invoke('chat:list'),
    history: (id) => ipcRenderer.invoke('chat:history', id),
    page: (id, before) => ipcRenderer.invoke('chat:page', id, before),
    onEvent: (cb) => on('chat:event', cb),
    onInfo: (cb) => on('chat:info', cb),
    onActivity: (cb) => on('chat:activity', cb),
    onPulse: (cb) => on('chat:pulse', cb),
    onWorkerClosed: (cb) => on('chat:closed', cb),
    closeWorker: (id) => ipcRenderer.invoke('chat:close-worker', id),
    closeFinished: (rootId) => ipcRenderer.invoke('chat:close-finished', rootId),
    closedWorkers: (rootId) => ipcRenderer.invoke('chat:closed-workers', rootId),
    reopenWorker: (rootId, id) => ipcRenderer.invoke('chat:reopen-worker', rootId, id),
    subagents: (rootId) => ipcRenderer.invoke('chat:subagents', rootId),
    commands: (rootId) => ipcRenderer.invoke('chat:commands', rootId),
    onSubagents: (cb) => on('chat:subagents-changed', cb),
    workerNotify: (rootId) => ipcRenderer.invoke('chat:worker-notify', rootId),
    onWorkerNotify: (cb) => on('chat:worker-notify', cb),
    presence: (id, p) => ipcRenderer.send('chat:presence', id, p),
    onReveal: (cb) => on('chat:reveal', cb),
    setModel: (id, model, effort) => ipcRenderer.invoke('chat:set-model', id, model, effort),
    switchAgent: (id, agent, model, effort) => ipcRenderer.invoke('chat:switch-agent', id, agent, model, effort),
    aiChoices: () => ipcRenderer.invoke('chat:ai-choices'),
    setSessionRules: (id, rules) => ipcRenderer.invoke('chat:set-session-rules', id, rules),
    rename: (id, title) => ipcRenderer.invoke('chat:rename', id, title),
    move: (id, place) => ipcRenderer.invoke('chat:move', id, place)
  },
  chatLogs: {
    list: () => ipcRenderer.invoke('chats:list'),
    rename: (id, title) => ipcRenderer.invoke('chats:rename', id, title),
    move: (id, place) => ipcRenderer.invoke('chats:move', id, place),
    favorite: (id, on) => ipcRenderer.invoke('chats:favorite', id, on),
    open: (id) => ipcRenderer.invoke('chats:open', id),
    remove: (id) => ipcRenderer.invoke('chats:remove', id),
    undelete: (id) => ipcRenderer.invoke('chats:undelete', id),
    onChanged: (cb) => {
      const h = () => cb()
      ipcRenderer.on('chats:changed', h)
      return () => ipcRenderer.removeListener('chats:changed', h)
    }
  },
  snippets: {
    list: (kind) => ipcRenderer.invoke('snippets:list', kind),
    save: (input) => ipcRenderer.invoke('snippets:save', input),
    remove: (id) => ipcRenderer.invoke('snippets:remove', id),
    touch: (id) => ipcRenderer.invoke('snippets:touch', id),
    onChanged: (cb) => on('snippets:changed', cb)
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    restore: (id) => ipcRenderer.invoke('history:restore', id),
    remove: (id) => ipcRenderer.invoke('history:remove', id),
    undelete: (id) => ipcRenderer.invoke('history:undelete', id),
    patch: (id, p) => ipcRenderer.invoke('history:patch', id, p),
    move: (id, place) => ipcRenderer.invoke('history:move', id, place),
    onChanged: (cb) => on('history:changed', cb)
  },
  permissions: {
    respond: (id, d) => ipcRenderer.send('perm:respond', id, d),
    modes: () => ipcRenderer.invoke('perm:modes'),
    setMode: (mode, chatId) => ipcRenderer.invoke('perm:set-mode', mode, chatId),
    setAsk: (what, on) => ipcRenderer.invoke('perm:set-ask', what, on),
    onModes: (cb) => on('perm:modes', cb),
    secretUses: (limit) => ipcRenderer.invoke('perm:secret-uses', limit),
    pending: () => ipcRenderer.invoke('perm:pending'),
    onRequest: (cb) => on('perm:request', cb),
    onResolved: (cb) => on('perm:resolved', cb),
    onReveal: (cb) => on('perm:reveal', cb)
  },
  show: {
    pending: () => ipcRenderer.invoke('show:pending'),
    open: (id) => ipcRenderer.invoke('show:open', id),
    reveal: (id, token) => ipcRenderer.invoke('show:reveal', id, token),
    copy: (id, token, what) => ipcRenderer.invoke('show:copy', id, token, what),
    close: (id, token) => ipcRenderer.invoke('show:close', id, token),
    onRequest: (cb) => on('show:request', cb),
    onSeen: (cb) => on('show:seen', cb),
    onResolved: (cb) => on('show:resolved', cb)
  },
  pin: {
    pending: () => ipcRenderer.invoke('pin:pending'),
    open: (id) => ipcRenderer.invoke('pin:open', id),
    press: (id, token, seq, x, y) => ipcRenderer.invoke('pin:press', id, token, seq, x, y),
    digits: (id, token, value) => ipcRenderer.invoke('pin:digits', id, token, value),
    done: (id, token) => ipcRenderer.invoke('pin:done', id, token),
    cancel: (id, token) => ipcRenderer.invoke('pin:cancel', id, token),
    onRequest: (cb) => on('pin:request', cb),
    onClaimed: (cb) => on('pin:claimed', cb),
    onResolved: (cb) => on('pin:resolved', cb)
  },
  dialog: {
    pickFolder: (start) => ipcRenderer.invoke('dialog:pickFolder', start),
    pickFiles: () => ipcRenderer.invoke('dialog:pickFiles')
  },
  voice: {
    start: () => ipcRenderer.invoke('voice:start'),
    stop: (opts) => ipcRenderer.send('voice:stop', opts?.discard === true),
    onEvent: (cb) => on('voice:event', cb),
    openWords: () => ipcRenderer.send('voice:open-words')
  },
  conversation: {
    start: (targetChatId) => ipcRenderer.invoke('conv:start', targetChatId),
    stop: () => ipcRenderer.send('conv:stop'),
    state: () => ipcRenderer.invoke('conv:state'),
    setView: (chatId) => ipcRenderer.send('conv:view', chatId),
    answerSwitch: (chatId, move) => ipcRenderer.invoke('conv:switch', chatId, move),
    setPin: (chatId) => ipcRenderer.invoke('conv:pin', chatId),
    onEvent: (cb) => on('conv:event', cb),
    onHotkey: (cb) => on('conv:hotkey', cb),
    hotkeyStatus: () => ipcRenderer.invoke('conv:hotkey-status'),
    onHotkeyStatus: (cb) => on('conv:hotkey-status', cb)
  },
  voiceChat: {
    info: () => ipcRenderer.invoke('voice-chat:info'),
    license: () => ipcRenderer.invoke('voice-chat:license'),
    install: (fresh) => ipcRenderer.send('voice-chat:install', fresh === true),
    cancel: () => ipcRenderer.send('voice-chat:cancel'),
    remove: () => ipcRenderer.invoke('voice-chat:remove'),
    onModel: (cb) => on('voice-chat:model', cb)
  },
  openPrivacySettings: (pane) => ipcRenderer.send('privacy:open', pane),
  browser: {
    setBounds: (b) => ipcRenderer.send('browser:bounds', b),
    navigate: (url) => ipcRenderer.send('browser:navigate', url),
    back: () => ipcRenderer.send('browser:back'),
    forward: () => ipcRenderer.send('browser:forward'),
    reload: () => ipcRenderer.send('browser:reload'),
    openOutside: () => ipcRenderer.send('browser:open-outside'),
    onState: (cb) => on('browser:state', cb),
    onAgent: (cb) => on('browser:agent', cb),
    onTabs: (cb) => on('browser:tabs', cb),
    selectTab: (id) => ipcRenderer.send('browser:select-tab', id),
    closeTab: (id) => ipcRenderer.send('browser:close-tab', id),
    newTab: () => ipcRenderer.send('browser:new-tab'),
    stop: () => ipcRenderer.send('browser:stop'),
    zoom: (step) => ipcRenderer.send('browser:zoom', step),
    find: (text, forward) => ipcRenderer.send('browser:find', text, forward),
    stopFind: () => ipcRenderer.send('browser:stop-find'),
    onFound: (cb) => on('browser:found', cb),
    onCommand: (cb) => on('browser:command', cb),
    hold: (id, held) => ipcRenderer.send('browser:hold', id, held),
    freeze: () => ipcRenderer.invoke('browser:freeze'),
    openDownloads: () => ipcRenderer.send('browser:open-downloads'),
    library: (q) => ipcRenderer.invoke('browser:library', q),
    suggest: (q) => ipcRenderer.invoke('browser:suggest', q),
    toggleBookmark: () => ipcRenderer.send('browser:bookmark'),
    removeBookmark: (id) => ipcRenderer.send('browser:remove-bookmark', id),
    removeVisit: (id) => ipcRenderer.send('browser:remove-visit', id),
    clearVisits: () => ipcRenderer.send('browser:clear-visits'),
    configureHistory: (p) => ipcRenderer.send('browser:configure-history', p),
    onLibrary: (cb) => on('browser:library-changed', cb)
  }
}

contextBridge.exposeInMainWorld('api', api)
