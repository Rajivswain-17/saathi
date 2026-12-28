import { contextBridge, ipcRenderer } from 'electron'
import type { ChatTurn, Signal, SpeechPart, CardState, SaathiApi } from '../core/types'

const on = <T extends unknown[]>(channel: string, fn: (...a: T) => void): (() => void) => {
  const listener = (_: unknown, ...a: unknown[]): void => fn(...(a as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: SaathiApi = {
  list: () => ipcRenderer.invoke('list'),
  setStatus: (id, status) => ipcRenderer.invoke('set-status', id, status),
  remove: (id) => ipcRenderer.invoke('remove', id),
  update: (id, edit) => ipcRenderer.invoke('update', id, edit),
  snooze: (id, choice) => ipcRenderer.invoke('snooze', id, choice),
  mute: (on) => ipcRenderer.invoke('mute', on),
  setVoice: (mode) => ipcRenderer.invoke('set-voice', mode),
  setBackground: (name, on) => ipcRenderer.invoke('set-background', name, on),
  setWelcome: (on) => ipcRenderer.invoke('set-welcome', on),
  openHelp: (page) => ipcRenderer.invoke('open-help', page),
  getKey: () => ipcRenderer.invoke('get-key'),
  setBrief: (brief) => ipcRenderer.invoke('set-brief', brief),
  hearBrief: () => ipcRenderer.invoke('hear-brief'),
  pickShortcut: (picking) => ipcRenderer.invoke('pick-shortcut', picking),
  setShortcut: (which, shortcut) => ipcRenderer.invoke('set-shortcut', which, shortcut),
  quit: () => ipcRenderer.invoke('quit'),
  setInterrupt: (on) => ipcRenderer.invoke('set-interrupt', on),
  setAutoListen: (on) => ipcRenderer.invoke('set-auto-listen', on),
  voiceCommand: (wav, cut, early) => ipcRenderer.invoke('voice-command', wav, cut, early),
  earlyWords: (id, wav) => ipcRenderer.send('early-words', id, wav),
  voiceStarted: () => ipcRenderer.send('voice-started'),
  talk: () => ipcRenderer.invoke('talk'),
  voiceEnded: () => ipcRenderer.send('voice-ended'),
  interrupted: () => ipcRenderer.send('voice-interrupted'),
  speechEnded: () => ipcRenderer.send('speech-ended'),
  setNames: (names) => ipcRenderer.invoke('set-names', names),
  tryVoice: () => ipcRenderer.invoke('try-voice'),
  pauseSlack: (on) => ipcRenderer.invoke('pause-slack', on),
  info: () => ipcRenderer.invoke('info'),
  saveKey: (key) => ipcRenderer.invoke('save-key', key),
  mailWrite: (id) => ipcRenderer.invoke('mail-write', id),
  mailEdit: (text) => ipcRenderer.invoke('mail-edit', text),
  mailFile: (id) => ipcRenderer.invoke('mail-file', id),
  mailDraft: (text) => ipcRenderer.invoke('mail-draft', text),
  mailSend: (text) => ipcRenderer.invoke('mail-send', text),
  mailConnect: (own) => ipcRenderer.invoke('mail-connect', own),
  mailDisconnect: () => ipcRenderer.invoke('mail-disconnect'),
  folderAdd: () => ipcRenderer.invoke('folder-add'),
  folderRemove: (folder) => ipcRenderer.invoke('folder-remove', folder),
  resumePick: () => ipcRenderer.invoke('resume-pick'),
  slackConnect: (token) => ipcRenderer.invoke('slack-connect', token),
  slackDisconnect: () => ipcRenderer.invoke('slack-disconnect'),
  slackChats: () => ipcRenderer.invoke('slack-chats'),
  slackChoose: (chats) => ipcRenderer.invoke('slack-choose', chats),
  openCard: () => ipcRenderer.invoke('open-card'),
  fitCard: (height) => ipcRenderer.send('card-height', height),
  cardState: () => ipcRenderer.invoke('card-state'),
  analyse: (text) => ipcRenderer.invoke('analyse', text),
  remember: (drafts) => ipcRenderer.invoke('remember', drafts),
  closeCard: () => ipcRenderer.invoke('close-card'),
  onCard: (fn) => on<[CardState]>('card', fn),
  onSpeak: (fn) => on<[SpeechPart]>('speak', fn),
  onTurn: (fn) => on<[ChatTurn]>('turn', fn),
  onSignal: (fn) => on<[Signal]>('signal', fn),
  onAnswering: (fn) => on('answering', fn),
  onListen: (fn) => on<[boolean]>('listen', fn),
  onHold: (fn) => on('hold', fn),
  onHush: (fn) => on('hush', fn),
  onQuiet: (fn) => on('quiet', fn),
  onChanged: (fn) => on('changed', fn)
}

contextBridge.exposeInMainWorld('saathi', api)
