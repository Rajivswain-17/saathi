import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Commitment, Source } from '../src/core/types'
import { AppIcon, appLabel } from '../src/renderer/src/AppIcon'
import { Row } from '../src/renderer/src/Home'

const brands = [
  ['whatsapp', 'WhatsApp', '#25D366'],
  ['instagram', 'Instagram', '#fdf497'],
  ['linkedin', 'LinkedIn', '#0A66C2'],
  ['discord', 'Discord', '#5865F2'],
  ['slack', 'Slack', '#E01E5A'],
  ['gmail', 'Gmail', '#fc413d']
] as const

function rowLabel(source: Source, place: string, app = '') {
  const c: Commitment = {
    id: '1', direction: 'mine', action: 'Send the report', person: 'Priya', dueAt: null,
    source, place, app, quote: '', context: '', proof: null, draft: null,
    status: 'pending', createdAt: '2026-12-28T12:00:00'
  }
  const row = renderToStaticMarkup(createElement(Row, { c }))
  return row.match(/<p class="who">(.+?)<\/p>/)?.[1]
}

describe('App names and decorative icons', () => {
  it.each(brands)('keeps the name and shows the right logo for %s', (source, name, colour) => {
    const label = rowLabel(source, name)
    expect(label).toContain('data-app="' + source + '"')
    expect(label?.replace(/<[^>]+>/g, '')).toBe('For Priya · ' + name)
    expect(label).toContain(colour)
    expect(label).toContain('aria-hidden="true"')
    expect(label).toContain('focusable="false"')
    expect(label).toContain('width="16" height="16"')
    expect(label).not.toContain('<image')
    const large = renderToStaticMarkup(createElement(AppIcon, { source, size: 24 }))
    expect(large).toContain('width="24" height="24"')
    expect(large).toContain(colour)
  })

  it('leaves typed, missing and unknown app names exactly as they were', () => {
    expect(renderToStaticMarkup(createElement(AppIcon, { source: 'typed' }))).toBe('')
    expect(renderToStaticMarkup(createElement(AppIcon, { source: 'other' }))).toBe('')
    expect(rowLabel('typed', '')).toBe('For <b>Priya</b>')
    expect(rowLabel('typed', '', 'Voice')).toBe('For <b>Priya</b> · Voice')
    expect(rowLabel('typed', 'Slack')).not.toContain('app-icon')
    expect(rowLabel('gmail', '')).toBe('For <b>Priya</b>')
    expect(rowLabel('shortcut', '', 'Notepad.exe')).toBe('For <b>Priya</b> · Notepad')
    expect(rowLabel('shortcut', '', 'Slack Helper.exe')).not.toContain('app-icon')
  })

  it('keeps chat titles, channel names and known shortcut labels as text', () => {
    expect(rowLabel('shortcut', '', 'Slack.exe')).toContain('data-app="slack"')
    for (const [source, text] of [['slack', 'Slack #team'], ['discord', 'Discord · #design'], ['shortcut', 'WhatsApp']] as const) {
      const markup = renderToStaticMarkup(appLabel(source, text))
      expect(markup).toContain('<svg')
      expect(markup.replace(/<[^>]+>/g, '')).toBe(text)
    }
  })
})
