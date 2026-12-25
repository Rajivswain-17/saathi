import { contextBridge, ipcRenderer } from 'electron'
import type { CardState, SaathiApi } from '../core/types'

const on = <T extends unknown[]>(channel: string, fn: (...a: T) => void): (() => void) => {
  const listener = (_: unknown, ...a: unknown[]): void => fn(...(a as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: SaathiApi = {
  list: () => ipcRenderer.invoke('list'),
  setStatus: (id, status) => ipcRenderer.invoke('set-status', id, status),
  remove: (id) => ipcRenderer.invoke('remove', id),
  info: () => ipcRenderer.invoke('info'),
  saveKey: (key) => ipcRenderer.invoke('save-key', key),
  slackConnect: (token) => ipcRenderer.invoke('slack-connect', token),
  slackDisconnect: () => ipcRenderer.invoke('slack-disconnect'),
  slackChats: () => ipcRenderer.invoke('slack-chats'),
  slackChoose: (chats) => ipcRenderer.invoke('slack-choose', chats),
  openCard: () => ipcRenderer.invoke('open-card'),
  cardState: () => ipcRenderer.invoke('card-state'),
  analyse: (text) => ipcRenderer.invoke('analyse', text),
  remember: (drafts) => ipcRenderer.invoke('remember', drafts),
  closeCard: () => ipcRenderer.invoke('close-card'),
  onCard: (fn) => on<[CardState]>('card', fn),
  onChanged: (fn) => on('changed', fn)
}

contextBridge.exposeInMainWorld('saathi', api)
