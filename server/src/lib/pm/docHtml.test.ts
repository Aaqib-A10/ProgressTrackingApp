import { describe, it, expect } from 'vitest'
import { type DocNode } from './docSchema'
import { docBodyHtml, docPageHtml } from './docHtml'

// A document as the read-only page someone outside the company opens by a link: every word escaped,
// only known styles written, pictures only as data placed in the page.

const t = (text: string, marks?: DocNode['marks']): DocNode => ({ type: 'text', text, ...(marks ? { marks } : {}) })
const p = (...content: DocNode[]): DocNode => ({ type: 'paragraph', content })
const doc = (...content: DocNode[]): DocNode => ({ type: 'doc', content })
const noPic = () => null
const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('docBodyHtml', () => {
  it('writes the parts of a document', () => {
    const html = docBodyHtml(doc(
      { type: 'paragraph', attrs: { variant: 'title', textAlign: 'center' }, content: [t('Home page')] },
      { type: 'heading', attrs: { level: 2, indent: 1 }, content: [t('Why us')] },
      p(t('Fast', [{ type: 'bold' }, { type: 'italic' }]), t(' and '), t('safe', [{ type: 'textStyle', attrs: { color: '#b91c1c', fontSize: '14pt', fontFamily: '"Times New Roman", serif' } }])),
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(t('Third'))] }] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('Done'))] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2, backgroundColor: '#e0e7ff' }, content: [p(t('Head'))] }] }] },
      { type: 'horizontalRule' },
      p(),
    ), noPic)
    expect(html).toContain('<p class="title" style="text-align:center">Home page</p>')
    expect(html).toContain('<h2 style="margin-left:2em">Why us</h2>')
    expect(html).toContain('<em><strong>Fast</strong></em> and ')
    expect(html).toContain(`<span style="color:#b91c1c;font-family:'Times New Roman', serif;font-size:14pt">safe</span>`)
    expect(html).toContain('<ol start="3"><li><p>Third</p></li></ol>')
    expect(html).toContain('<div class="done"><p>Done</p></div>')
    expect(html).toContain('<th colspan="2" style="background:#e0e7ff"><p>Head</p></th>')
    expect(html).toContain('<hr><p><br></p>')
  })

  it('never lets words, styles or addresses become markup', () => {
    const html = docBodyHtml(doc(
      p(t('<script>alert(1)</script> & "quotes"')),
      p(t('bad link', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])),
      p(t('good link', [{ type: 'link', attrs: { href: 'https://example.com/?a=1&b="x"' } }])),
      p(t('inside', [{ type: 'link', attrs: { href: '#part-2' } }])),
      p(t('styled', [{ type: 'textStyle', attrs: { color: 'red;background:url(https://evil.example/x)', fontFamily: 'Arial";onmouseover="x', fontSize: '12px;position:fixed' } }])),
      p(t('marked', [{ type: 'highlight', attrs: { color: 'expression(alert(1))' } }])),
      { type: 'paragraph', attrs: { textAlign: 'center;color:red', lineHeight: '2;x', indent: 99 }, content: [t('attrs')] },
      { type: 'tableCell', attrs: { backgroundColor: '#fff" onclick="x', colspan: '3"><script>' }, content: [p(t('cell'))] },
      { type: 'iframe', attrs: { src: 'https://evil.example' }, content: [p(t('unknown part'))] },
    ), noPic)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('<p>bad link</p>')
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=&quot;x&quot;" target="_blank" rel="noopener noreferrer nofollow">good link</a>')
    expect(html).toContain('<p>inside</p>')
    expect(html).toContain('<p>styled</p>')
    expect(html).toContain('<mark style="background:#fef08a">marked</mark>')
    expect(html).toContain('<p>attrs</p>')
    expect(html).toContain('<td><p>cell</p></td>')
    expect(html).not.toContain('evil.example')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('onmouseover')
    expect(html).not.toContain('<iframe')
    expect(html).toContain('<p>unknown part</p>')
  })

  it('shows a picture only as data inside the page', () => {
    const pic = (imageId: string, extra: Record<string, unknown> = {}): DocNode => ({ type: 'docImage', attrs: { imageId, alt: 'The "team"', width: 300, align: 'left', ...extra } })
    const html = docBodyHtml(doc(pic('cmabc1234567890'), pic('gone1234567890'), pic('remote123456789')), (id) => (id === 'cmabc1234567890' ? PNG : id === 'remote123456789' ? 'https://evil.example/a.png' : null))
    expect(html).toContain(`<figure class="pic left"><img src="${PNG}" alt="The &quot;team&quot;" width="300"></figure>`)
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html.match(/\[Picture: The &quot;team&quot;\]/g)).toHaveLength(2)
    expect(html).not.toContain('evil.example')
  })
})

describe('docPageHtml', () => {
  it('is one page with no script and an escaped title', () => {
    const html = docPageHtml(doc(p(t('Hello'))), { title: 'RTI <Home> page', from: 'Acme & Sons', image: noPic })
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('<title>RTI &lt;Home&gt; page</title>')
    expect(html).toContain('<b>RTI &lt;Home&gt; page</b>Acme &amp; Sons</header>')
    expect(html).toContain('<main><p>Hello</p></main>')
    expect(html).not.toMatch(/<script|<link |src="http|url\(/i)
  })
})
