import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'

const siteHtml = readFileSync(new URL('../site/index.html', import.meta.url), 'utf-8')

describe('GitHub Pages site (site/index.html)', () => {
  test('explains what it is and how a Muse agent installs/uses it', () => {
    expect(siteHtml).toContain('github.com/Dmytroportianka/lunatic')
    expect(siteHtml).toContain('install this')
    expect(siteHtml).toContain('MCP server')
    expect(siteHtml).toContain('strategy builder')
    expect(siteHtml).toContain('onboarding')
    expect(siteHtml).toContain('only asked once')
    expect(siteHtml).toContain('help you come up with a strategy')
  })

  test('states explicitly that the user is responsible, not the authors', () => {
    expect(siteHtml).toContain('You, the user, are solely responsible')
    expect(siteHtml).toContain('Not investment')
    expect(siteHtml).toContain('without warranty of any kind')
    expect(siteHtml).toContain('accept no liability')
    expect(siteHtml).toContain('If you do not accept this, do not install')
  })

  test('design is black-and-white dark sky with a full moon', () => {
    expect(siteHtml).toContain('class="moon"')
    expect(siteHtml).toContain('background:#000')
    // Sky covers the whole page (fixed viewport layer behind all
    // content), not just a header/container band.
    expect(siteHtml).toContain('body::before')
    expect(siteHtml).toContain('position:fixed')
    expect(siteHtml).toContain('background:transparent')
    expect(siteHtml).not.toContain('#0f766e') // no teal brand colour
    expect(siteHtml).not.toContain('#fef3c7') // no amber warning card
  })

  test('imaginary dialogue shows the Muse workflow end to end', () => {
    expect(siteHtml).toContain('Imaginary example')
    expect(siteHtml).toContain('MUSE · agent window')
    expect(siteHtml).toContain('record_buy')
    expect(siteHtml).toContain('processed no financial operation')
    expect(siteHtml).toContain('It is not yours until you agree')
    expect(siteHtml).toContain('save_thesis')
    expect(siteHtml).toContain('set_sell_reasons')
    expect(siteHtml).toContain('backtest_strategy')
    expect(siteHtml).toContain('SCHEDULED LOCAL CHECK')
    expect(siteHtml).toContain('Lunatic sent nothing itself')
  })

  test('real screenshots of the actual widget and ticker page are embedded', () => {
    expect(siteHtml).toContain('assets/backtest-widget.png')
    expect(siteHtml).toContain('assets/ticker-page.png')
    expect(siteHtml).toContain('Real screenshot of the actual backtest widget')
    expect(siteHtml).toContain('MU (Micron Technology)')
    expect(siteHtml).toContain('36% win rate')
    expect(existsSync(new URL('../site/assets/backtest-widget.png', import.meta.url))).toBe(true)
    expect(existsSync(new URL('../site/assets/ticker-page.png', import.meta.url))).toBe(true)
  })

  test('states the BYO data/AI model and key hygiene', () => {
    expect(siteHtml).toContain('your own') // own subscription / own agent
    expect(siteHtml).toContain('Never paste a key into a conversation')
    expect(siteHtml).toContain('phones home to nobody')
  })

  test('the Pages workflow publishes exactly this site folder', () => {
    const workflow = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf-8')
    expect(workflow).toContain('path: site')
    expect(workflow).toContain('actions/deploy-pages')
    expect(workflow).toContain('enablement: true') // self-enable Pages on first deploy
    expect(existsSync(new URL('../site/index.html', import.meta.url))).toBe(true)
  })

  test('stranger-ready docs exist and are linked from the README', () => {
    const quickstart = readFileSync(new URL('../docs/QUICKSTART.md', import.meta.url), 'utf-8')
    const demoSpec = readFileSync(new URL('../docs/DEMO_MODE.md', import.meta.url), 'utf-8')
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf-8')
    expect(readme).toContain('docs/QUICKSTART.md')
    expect(readme).toContain('docs/DEMO_MODE.md')
    expect(quickstart).toContain('Path A')
    expect(quickstart).toContain('DATA_PROVIDER=fixture')
    expect(quickstart).toContain('never executes trades')
    expect(demoSpec).toContain('Demo data is always labelled')
    expect(demoSpec).toContain('No suggested strategies, in demo or out of it')
    expect(demoSpec).toContain('.agent-vm-data-demo/')
  })

  test('README links the GitHub Pages site', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf-8')
    expect(readme).toContain('https://dmytroportianka.github.io/lunatic/')
    expect(readme).toContain('GitHub Pages')
  })
})
