import { invoke, isTauri } from '@tauri-apps/api/core'

export type BuildStatus = 'building' | 'succeeded' | 'failed' | 'interrupted'
export type Stage = 'preparing' | 'compiling' | 'packaging'
export type Draft = {
  url: string
  name: string
  description: string
  icon: string
  width: number
  height: number
  resizable: boolean
  darkMode: boolean
  internalNavigation: boolean
  newWindow: boolean
  enableFind: boolean
  alwaysOnTop: boolean
}
export type Build = {
  id: string
  url: string
  name: string
  description: string
  icon: string
  createdAt: number
  status: BuildStatus
  stage: Stage
  installer?: string
  outputPath?: string
  error?: string
  removed?: boolean
}

export const initialDraft: Draft = {
  url: '', name: '', description: '', icon: '', width: 1200, height: 780,
  resizable: true, darkMode: false, internalNavigation: false,
  newWindow: false, enableFind: true, alwaysOnTop: false,
}

export const desktop = isTauri()
export const api = {
  list: () => invoke<Build[]>('list_builds'),
  start: (draft: Draft) => invoke<Build>('start_build', { draft }),
  log: (id: string) => invoke<string>('build_log', { id }),
  open: (id: string) => invoke<void>('open_output', { id }),
  remove: (id: string) => invoke<void>('remove_output', { id }),
}

export function website(value: string) {
  const parsed = new URL(value.trim())
  if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error('Enter an HTTP or HTTPS website URL without credentials.')
  }
  return parsed
}

export function host(value: string) {
  try { return website(value).hostname }
  catch { return '' }
}

export const dateLabel = (timestamp: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(timestamp)
