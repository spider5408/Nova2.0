import fs from 'fs'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { setIntegration } from './index'
import { truncate } from '../util'

let browser: Browser | null = null
let context: BrowserContext | null = null
let page: Page | null = null

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
]

export function detectBrowser(): string | null {
  return EDGE_PATHS.find((p) => fs.existsSync(p)) ?? null
}

export async function getPage(): Promise<Page> {
  if (page && !page.isClosed()) return page
  const exe = detectBrowser()
  if (!exe) throw new Error('Microsoft Edge or Google Chrome is required for browser automation')
  const { chromium } = await import('playwright-core')
  browser = await chromium.launch({ executablePath: exe, headless: false })
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  page = await context.newPage()
  browser.on('disconnected', () => {
    browser = null
    context = null
    page = null
  })
  setIntegration('browser', { status: 'connected', error: null })
  return page
}

export async function closeBrowser(): Promise<void> {
  await browser?.close().catch(() => {})
  browser = null
  page = null
}

export async function pageText(p: Page): Promise<string> {
  const text = await p.evaluate(() => {
    const el = document.querySelector('main, article') ?? document.body
    return (el as HTMLElement).innerText
  })
  return truncate(text.replace(/\n{3,}/g, '\n\n'), 40_000)
}
