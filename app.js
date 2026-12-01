(function () {
  'use strict'

  const D = window.__PSY__ || { meta: {}, chapters: [], kps: [], confusable: [] }
  const L = window.PsyLib
  const PAGES = window.__PAGES__ || {}
  const PDF_URL = '' // 部署后填 PDF 地址，例如 'files/psy.pdf'

  const byId = new Map(D.kps.map(k => [k.id, k]))
  const pairByKey = new Map(D.confusable.map(p => [p.a + '|' + p.b, p]))
  const view = document.getElementById('view')
  const topSub = document.getElementById('topSub')
  const tabbar = document.getElementById('tabbar')
  const sheet = document.getElementById('sheet')
  const sheetTitle = document.getElementById('sheetTitle')
  const sheetMeta = document.getElementById('sheetMeta')
  const sheetBody = document.getElementById('sheetBody')

  const state = { openCh: new Set(), q: '', ch: 0, pairCh: 0, pairQ: '' }
  const esc = L.escapeHtml

  /* ---------- 小工具 ---------- */

  function chapterOf(k) { return D.chapters[k.chapter - 1] }

  /* chapters.json 的节名没有「第一节」前缀，知识点里带前缀，比较前先归一 */
  function normSec(s) {
    return String(s || '').replace(/^第[一二三四五六七八九十百]+节\s*/, '').trim()
  }
  function secIndexOf(chapterNo, sectionTitle) {
    const c = D.chapters[chapterNo - 1]
    if (!c) return -1
    const key = normSec(sectionTitle)
    return (c.sections || []).findIndex(s => normSec(s.title) === key)
  }
  function kpsOfSection(chapterNo, idx) {
    const c = D.chapters[chapterNo - 1]
    const s = c && (c.sections || [])[idx]
    if (!s) return []
    const key = normSec(s.title)
    return D.kps.filter(k => k.chapter === chapterNo && normSec(k.section) === key)
  }

  function pairKey(a, b) { return [a, b].sort().join('|') }

  function pairLink(a, b, cls) {
    const [x, y] = [a, b].sort()
    return `<a class="${cls || 'chip'}" href="#/pair/${x}/${y}">对比</a>`
  }

  /* ---------- 底部 tab 下划线 ---------- */
  const tabInd = document.getElementById('tabInd')
  let indTimer = 0
  let indLeft = 0
  let indWidth = 0

  function paintInd(left, width) {
    indLeft = left
    indWidth = width
    tabInd.style.transform = `translateX(${left}px)`
    tabInd.style.width = width + 'px'
  }

  /* 先拉长到盖住「旧位置 → 新位置」的整段，再收缩到新文字宽度 */
  function moveTabInd(a, animate) {
    if (!tabInd || !a) return
    const label = a.querySelector('.tl') || a
    const tr = tabbar.getBoundingClientRect()
    const lr = label.getBoundingClientRect()
    const toLeft = lr.left - tr.left
    const toW = lr.width
    if (!toW) return
    tabInd.style.opacity = '1'
    clearTimeout(indTimer)
    if (!animate || !indWidth) {      /* 首次出现：直接落位，不做拉伸 */
      tabInd.classList.remove('stretch')
      paintInd(toLeft, toW)
      return
    }
    const spanL = Math.min(indLeft, toLeft)
    const spanR = Math.max(indLeft + indWidth, toLeft + toW)
    tabInd.classList.add('stretch')   /* 拉长这一段更快 */
    paintInd(spanL, spanR - spanL)
    indTimer = setTimeout(() => {
      tabInd.classList.remove('stretch')
      paintInd(toLeft, toW)
    }, 140)
  }

  function setTab(name) {
    let on = null
    tabbar.querySelectorAll('a').forEach(a => {
      const hit = a.dataset.tab === name
      a.classList.toggle('on', hit)
      if (hit) on = a
    })
    if (on) moveTabInd(on, true)
    else if (tabInd) tabInd.style.opacity = '0'
  }

  window.addEventListener('resize', () => {
    const on = tabbar.querySelector('a.on')
    if (on) moveTabInd(on, false)
  })

  function parseHash(input) {
    const raw = (input !== undefined ? input : location.hash).replace(/^#/, '') || '/review'
    const [path, qs] = raw.split('?')
    return { seg: path.split('/').filter(Boolean), params: new URLSearchParams(qs || '') }
  }

  /* 不依赖浏览器的默认 # 跳转：某些内嵌预览会拦截链接，这里自己接管 */
  function go(href) {
    const before = location.hash || ''
    try { location.hash = href } catch (e) { /* 沙箱里可能不允许改 hash */ }
    if ((location.hash || '') === before) render(href)
  }

  document.addEventListener('click', e => {
    const a = e.target && e.target.closest ? e.target.closest('a[href^="#/"]') : null
    if (!a) return
    e.preventDefault()
    e.stopPropagation()
    go(a.getAttribute('href'))
  }, true)

  /* ---------- 路由 ---------- */

  /* 路由层级：判断「前进 / 返回」，决定过渡方向 */
  const DEPTH = { review: 0, chapters: 0, map: 1, pairs: 1, search: 1, notes: 1, sec: 1, kp: 2, pair: 2, graph: 2 }
  let prevDepth = 0
  let lastKpId = ''

  let lastHash = ''
  let lastHead = ''

  const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  /* 页面切换：旧页留在上面淡出，新页在下面淡入，交叉进行 */
  let ghostTimer = 0
  function render(input) {
    const head = parseHash(input).seg[0] || 'review'
    /* 进/出问猫会改 body 布局，残影层对不齐，这两次直接切 */
    const canFade = !reduceMotion() && head !== 'cat' && lastHead !== 'cat' && !!view.firstChild
    lastHead = head
    if (!canFade) { renderNow(input); return }
    crossFade(() => renderNow(input))
  }

  function crossFade(doRender) {
    const bar = document.querySelector('.topbar')
    const barH = bar ? bar.getBoundingClientRect().height : 0
    const ghost = document.createElement('div')
    ghost.className = 'view-ghost'
    ghost.style.top = barH + 'px'
    ghost.style.height = Math.max(0, window.innerHeight - barH) + 'px'
    const copy = view.cloneNode(true)
    copy.removeAttribute('id')
    copy.className = 'view view-ghost-body'
    copy.style.marginTop = (-window.scrollY) + 'px'
    ghost.appendChild(copy)
    document.body.appendChild(ghost)

    doRender()
    try { window.scrollTo(0, 0) } catch (e) {}

    /* 下一帧再起过渡，保证起始透明度被浏览器认到 */
    requestAnimationFrame(() => { ghost.classList.add('fade-out') })
    clearTimeout(ghostTimer)
    ghostTimer = setTimeout(() => { if (ghost.parentNode) ghost.parentNode.removeChild(ghost) }, 280)
  }

  function renderNow(input) {
    lastHash = input !== undefined ? input : location.hash
    const { seg } = parseHash(input)
    const head = seg[0] || 'review'
    const depth = DEPTH[head] ?? 0
    const dir = depth === prevDepth ? 0 : (depth > prevDepth ? 1 : -1)
    prevDepth = depth

    try { window.scrollTo(0, 0) } catch (e) {}
    /* 切页先收键盘：否则搜索页的焦点会把键盘带进问猫，fixed 布局算错 */
    try {
      const ae = document.activeElement
      if (ae && ae !== document.body && typeof ae.blur === 'function') ae.blur()
    } catch (e) {}
    view.className = 'view'
    document.body.classList.toggle('in-chat', head === 'cat')
    document.body.classList.toggle('no-topbar', head === 'review')
    if (head !== 'cat') document.body.style.height = ''

    if (head === 'review') renderReview()
    else if (head === 'kp') renderKp(decodeURIComponent(seg[1] || ''))
    else if (head === 'sec') renderSection(Number(seg[1]), Number(seg[2]))
    else if (head === 'search') renderSearch()
    else if (head === 'pairs') renderPairs()
    else if (head === 'pair') renderPair(seg[1] || '', seg[2] || '')
    else if (head === 'graph') renderGraph(seg[1] ? decodeURIComponent(seg[1]) : '')
    else if (head === 'cat') renderCat()
    else if (head === 'notes') renderNotes()
    else if (head === 'map') renderMap()
    else renderChapters()

    animatePage(dir)
    syncBackButton(seg)
  }

  function animatePage(dir) {
    view.classList.remove('page-in', 'page-back', 'page-fade')
    void view.offsetWidth           /* 强制重排，让动画能重放 */
    view.classList.add(dir > 0 ? 'page-in' : dir < 0 ? 'page-back' : 'page-fade')
  }

  /* ---------- 返回按钮 ---------- */
  const backBtn = document.getElementById('backBtn')

  function backTargetFor(seg) {
    const head = seg[0] || 'chapters'
    if (head === 'kp') {
      const k = byId.get(decodeURIComponent(seg[1] || ''))
      if (k) {
        const idx = secIndexOf(k.chapter, k.section)
        return idx >= 0 ? `#/sec/${k.chapter}/${idx}` : '#/chapters'
      }
      return '#/chapters'
    }
    if (head === 'sec' || head === 'map' || head === 'notes') return '#/chapters'
    if (head === 'pair') return '#/pairs'
    if (head === 'graph') return lastKpId ? `#/kp/${lastKpId}` : '#/chapters'
    return null
  }

  function syncBackButton(seg) {
    const t = backTargetFor(seg)
    backBtn.hidden = !t
    backBtn.dataset.target = t || ''
  }

  backBtn.addEventListener('click', () => {
    const t = backBtn.dataset.target
    if (t) go(t)
  })

  /* ---------- 章节 ---------- */

  function renderChapters() {
    setTab('chapters')
    topSub.textContent = `${D.meta.chapters} 章都在这里 · ${D.meta.kps} 个知识点，慢慢看`
    const cards = D.chapters.map((c, i) => {
      const no = i + 1
      const open = state.openCh.has(no)
      const secs = (c.sections || []).map((s, j) =>
        `<a class="sec" href="#/sec/${no}/${j}">
           <span class="s-t">${esc(s.title)}</span>
           <span class="s-n">书 ${s.book_page} 页</span>
         </a>`).join('')
      return `<section class="card ch${open ? ' open' : ''}">
        <button class="ch-head" data-toggle="${no}" aria-expanded="${open}">
          <span class="badge">${esc(c.num_cn || String(no))}</span>
          <span class="t"><b>${esc(c.title)}</b><span>书 ${c.book_page} 页起 · ${c.kp_count} 个知识点</span></span>
          <span class="arrow">›</span>
        </button>
        <div class="ch-body"${open ? '' : ' hidden'}>${secs}</div>
      </section>`
    }).join('')
    view.innerHTML = `<div class="section-title">全书目录</div>${cards}`
    view.querySelectorAll('[data-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const no = Number(btn.dataset.toggle)
        const section = btn.closest('.ch')
        const body = section.querySelector('.ch-body')
        const willOpen = !state.openCh.has(no)
        if (willOpen) state.openCh.add(no)
        else state.openCh.delete(no)
        btn.setAttribute('aria-expanded', String(willOpen))
        slideBody(section, body, willOpen)
      })
    })
  }

  /* 展开/收起用高度过渡，不整页重绘 */
  function slideBody(section, body, open) {
    if (open) {
      body.hidden = false
      body.classList.add('sliding')
      body.style.maxHeight = '0px'
      section.classList.add('open')
      requestAnimationFrame(() => {
        body.style.maxHeight = body.scrollHeight + 'px'
      })
      const done = e => {
        if (e && e.propertyName !== 'max-height') return
        body.style.maxHeight = 'none'
        body.classList.remove('sliding')
        body.removeEventListener('transitionend', done)
      }
      body.addEventListener('transitionend', done)
    } else {
      section.classList.remove('open')
      body.classList.add('sliding')
      body.style.maxHeight = body.scrollHeight + 'px'
      requestAnimationFrame(() => {
        body.style.maxHeight = '0px'
      })
      const done = e => {
        if (e && e.propertyName !== 'max-height') return
        body.hidden = true
        body.style.maxHeight = ''
        body.classList.remove('sliding')
        body.removeEventListener('transitionend', done)
      }
      body.addEventListener('transitionend', done)
    }
  }

  function renderSection(chNo, secIdx) {
    setTab('chapters')
    const c = D.chapters[chNo - 1]
    if (!c) return renderChapters()
    const s = (c.sections || [])[secIdx]
    if (!s) return renderChapters()
    const kps = kpsOfSection(chNo, secIdx)
    const rows = kps.map(k => `
      <a class="kp-row" href="#/kp/${k.id}">
        <div class="k-t">${esc(k.title)}</div>
        <div class="k-d">${esc(k.definition)}</div>
        <div class="k-p">书 ${k.page_book} 页 · ${(k.confusable || []).length} 个易混</div>
      </a>`).join('')
    topSub.textContent = `第 ${chNo} 章 · ${s.title}`
    view.innerHTML = `
      <div class="crumb"><a href="#/chapters">章节</a> › 第 ${chNo} 章 ${esc(c.title)}</div>
      <div class="section-title">${esc(s.title)} · ${kps.length} 个知识点</div>
      <div class="card">${rows || '<div class="empty">这一节暂时是空的，去别处翻翻吧</div>'}</div>`
  }

  /* ---------- 知识点详情 ---------- */

  function renderKp(id) {
    const k = byId.get(id)
    if (!k) { view.innerHTML = '<div class="empty">这条没找到呀，换个名字再试试</div>'; return }
    lastKpId = k.id
    setTab('chapters')
    const partners = (k.confusable || []).map(x => byId.get(x)).filter(Boolean)
    const tags = (k.tags || []).map(t => `<span class="tag${/高频|易错|易混/.test(t) ? ' hot' : ''}">${esc(t)}</span>`).join('')
    const points = (k.points || []).map(p => `<li>${esc(p)}</li>`).join('')
    const ex = (k.examples || []).length
      ? `<div class="examples"><b>例子</b>：${esc(k.examples.join('；'))}</div>` : ''
    const kw = [...new Set([...(k.keywords || []), ...(k.aliases || [])])]
      .filter(x => x && x !== k.title)
      .slice(0, 6)
      .map(x => `<span class="chip">${esc(x)}</span>`).join('')
    const partnerChips = partners.length
      ? partners.map(p => `<a class="chip" href="#/pair/${[k.id, p.id].sort()[0]}/${[k.id, p.id].sort()[1]}">${esc(p.title)}</a>`).join('')
      : '<span class="hint">这条很省心，没有容易混的同伴</span>'
    const btns = []
    if (partners.length) btns.push(`<a class="btn primary" href="#/pair/${[k.id, partners[0].id].sort()[0]}/${[k.id, partners[0].id].sort()[1]}">对照易混</a>`)
    btns.push(`<button class="btn" data-page="${k.id}">第 ${k.page_book} 页原文</button>`)
    btns.push(`<a class="btn ghost" href="#/graph/${k.id}">关系图</a>`)

    topSub.textContent = `第 ${k.chapter} 章 · ${k.section}`
    view.innerHTML = `
      <div class="crumb"><a href="#/chapters">章节</a> › <a href="#/sec/${k.chapter}/${secIndexOf(k.chapter, k.section)}">${esc(k.section)}</a></div>
      <h1 class="kp-title">${esc(k.title)}</h1>
      <div>${tags}</div>
      <div class="def-block">${esc(k.definition)}</div>
      <ol class="points">${points}</ol>
      ${ex}
      <div class="kv">${kw}</div>
      <div class="section-title">易混</div>
      <div class="kv">${partnerChips}</div>
      ${k.distinction ? `<div class="distinction"><b>区分判据</b>${esc(k.distinction)}</div>` : ''}
      <div class="section-title">原文（书 ${k.page_book} 页 / pdf ${k.page_pdf} 页）</div>
      <div class="quote">${esc(k.quote)}</div>
      <div class="btn-row">${btns.join('')}</div>`

    view.querySelector('[data-page]')?.addEventListener('click', () => openPage(k))
  }

  /* ---------- 搜索 ---------- */

  function renderSearch() {
    setTab('search')
    const fromUrl = parseHash(lastHash).params.get('q')
    if (fromUrl) state.q = fromUrl
    topSub.textContent = '想找哪一条？说个词就行'
    const opts = D.chapters.map((c, i) => `<option value="${i + 1}">第 ${i + 1} 章 ${esc(c.title)}</option>`).join('')
    view.innerHTML = `
      <div class="searchbar">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input id="q" type="search" placeholder="输入概念、术语或人名…" autocomplete="off" value="${esc(state.q)}">
        <button class="clr" id="clr" aria-label="清空">×</button>
      </div>
      <div class="chip-row" style="margin-top:10px">
        <select id="chSel" class="chip" style="appearance:none">
          <option value="0">全部章节</option>${opts}
        </select>
      </div>
      <div id="results"></div>`
    const q = view.querySelector('#q')
    const sel = view.querySelector('#chSel')
    sel.value = String(state.ch || 0)
    const run = () => {
      state.q = q.value
      state.ch = Number(sel.value) || 0
      renderResults()
    }
    q.addEventListener('input', run)
    sel.addEventListener('change', run)
    view.querySelector('#clr').addEventListener('click', () => { q.value = ''; run(); q.focus() })
    renderResults()
    if (!state.q) q.focus({ preventScroll: true })
  }

  function renderResults() {
    const box = document.getElementById('results')
    if (!box) return
    const q = state.q.trim()
    if (!q) {
      box.innerHTML = `<div class="hint">打几个字就好，标题、别名、关键词和定义都会一起帮你找。</div>
        <div class="sugg">
          ${['韦伯定律', '组块', '大五人格', '错觉', '依恋', '自我效能感'].map(s => `<button class="chip" data-s="${s}">${s}</button>`).join('')}
        </div>`
      box.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => {
        const input = document.getElementById('q'); input.value = b.dataset.s; state.q = b.dataset.s; renderResults()
      }))
      return
    }
    const hits = L.search(D.kps, q, state.ch)
    if (!hits.length) {
      box.innerHTML = `<div class="empty">还没找到 <b>${esc(q)}</b> —— 换个说法试试？</div>`
      return
    }
    box.innerHTML = `<div class="hint">找到 ${hits.length} 条${state.ch ? '（只在第 ' + state.ch + ' 章里找）' : ''}</div>
      <div class="card">${hits.map(({ kp }) => `
        <a class="kp-row" href="#/kp/${kp.id}">
          <div class="k-t">${L.highlight(kp.title, q)}</div>
          <div class="k-d">${L.highlight(L.snippet(kp.definition, q, 36), q)}</div>
          <div class="k-p">第 ${kp.chapter} 章 · 书 ${kp.page_book} 页</div>
        </a>`).join('')}</div>`
  }

  /* ---------- 易混 ---------- */

  function renderPairs() {
    setTab('pairs')
    topSub.textContent = `${D.meta.pairs} 对容易混的，每一对都写清了区别`
    const chips = [`<button class="chip${state.pairCh === 0 ? ' on' : ''}" data-ch="0">全部</button>`]
      .concat(D.chapters.map((c, i) => `<button class="chip${state.pairCh === i + 1 ? ' on' : ''}" data-ch="${i + 1}">${i + 1} ${esc(c.title.slice(0, 4))}</button>`))
      .join('')
    view.innerHTML = `
      <div class="chip-row">${chips}</div>
      <div class="searchbar" style="margin:10px 0">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
        <input id="pq" type="search" placeholder="想找哪一对？比如 恒常、注意" value="${esc(state.pairQ)}" autocomplete="off">
      </div>
      <div id="plist"></div>`
    const pq = view.querySelector('#pq')
    pq.addEventListener('input', () => { state.pairQ = pq.value; renderPairList() })
    view.querySelectorAll('[data-ch]').forEach(b => b.addEventListener('click', () => {
      state.pairCh = Number(b.dataset.ch)
      renderPairs()
    }))
    renderPairList()
  }

  function renderPairList() {
    const box = document.getElementById('plist')
    if (!box) return
    const q = state.pairQ.trim().toLowerCase()
    let list = D.confusable
    if (state.pairCh) list = list.filter(p => {
      const ca = byId.get(p.a)?.chapter, cb = byId.get(p.b)?.chapter
      return ca === state.pairCh || cb === state.pairCh
    })
    if (q) list = list.filter(p => (p.a_title + p.b_title + p.distinction).toLowerCase().includes(q))
    if (!list.length) { box.innerHTML = '<div class="empty">这一下没筛出东西，换个词看看</div>'; return }
    box.innerHTML = `<div class="hint">${list.length} 对</div><div class="card">${list.map(p => `
      <a class="pair-row" href="#/pair/${p.a}/${p.b}">
        <div class="p-t">${esc(p.a_title)}<span class="vs">↔</span>${esc(p.b_title)}</div>
        <div class="p-d">${esc(p.distinction)}</div>
        <div class="p-c">第 ${byId.get(p.a)?.chapter || '?'} 章 · 书 ${byId.get(p.a)?.page_book || '?'} 页</div>
      </a>`).join('')}</div>`
  }

  function renderPair(a, b) {
    setTab('pairs')
    const key = pairKey(a, b)
    const pair = pairByKey.get(key)
    const ka = byId.get(a), kb = byId.get(b)
    if (!ka || !kb) { view.innerHTML = '<div class="empty">这对没找到呀，回上一页再挑一个吧</div>'; return }
    const card = (k) => `
      <div class="pair-card">
        <h3><a href="#/kp/${k.id}">${esc(k.title)}</a></h3>
        <div class="pc-def">${esc(k.definition)}</div>
        <ul class="pc-pt">${(k.points || []).slice(0, 3).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
        <div class="pc-pg">第 ${k.chapter} 章 · 书 ${k.page_book} 页 / pdf ${k.page_pdf} 页</div>
      </div>`
    topSub.textContent = `${ka.title} ↔ ${kb.title}`
    view.innerHTML = `
      <div class="crumb"><a href="#/pairs">易混</a> › 对比</div>
      <div class="compare">${card(ka)}${card(kb)}</div>
      <div class="distinction"><b>区分判据</b>${esc((pair && pair.distinction) || ka.distinction || kb.distinction || '（这对还没有判据）')}</div>
      <div class="btn-row">
        <a class="btn" href="#/graph/${ka.id}">以「${esc(ka.title)}」为中心</a>
        <a class="btn ghost" href="#/pairs">返回列表</a>
      </div>`
  }

  /* ---------- 关系图 ---------- */

  function hubId() {
    let best = D.kps[0], n = -1
    for (const k of D.kps) {
      const c = (k.confusable || []).length
      if (c > n) { n = c; best = k }
    }
    return best ? best.id : ''
  }

  function trunc(s, n) { return s.length > n ? s.slice(0, n) + '…' : s }

  function graphSvg(centerId) {
    const center = byId.get(centerId)
    if (!center) return ''
    const ring1 = (center.confusable || []).map(x => byId.get(x)).filter(Boolean).slice(0, 12)
    const r1ids = new Set(ring1.map(k => k.id))
    const CX = 240, CY = 240, R1 = 105, R2 = 170
    const nodes = [], edges = []
    nodes.push(`<g class="node center"><circle cx="${CX}" cy="${CY}" r="26"></circle>
      <text x="${CX}" y="${CY + 4}" text-anchor="middle">${esc(trunc(center.title, 3))}</text>
      <title>${esc(center.title)}</title></g>`)
    ring1.forEach((k, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(ring1.length, 1)
      const x = CX + R1 * Math.cos(ang), y = CY + R1 * Math.sin(ang)
      edges.push(`<line class="edge" x1="${CX}" y1="${CY}" x2="${x}" y2="${y}"></line>`)
      const anchor = Math.cos(ang) > 0.3 ? 'start' : Math.cos(ang) < -0.3 ? 'end' : 'middle'
      const dx = anchor === 'start' ? 26 : anchor === 'end' ? -26 : 0
      const dy = Math.abs(Math.cos(ang)) <= 0.3 ? (Math.sin(ang) > 0 ? 34 : -24) : 4
      nodes.push(`<g class="node ring1" data-id="${k.id}">
        <circle cx="${x}" cy="${y}" r="19"></circle>
        <text x="${x + dx}" y="${y + dy}" text-anchor="${anchor}">${esc(trunc(k.title, 4))}</text>
        <title>${esc(k.title)}</title></g>`)
      const kids = (k.confusable || []).map(x => byId.get(x))
        .filter(x => x && x.id !== centerId && !r1ids.has(x.id)).slice(0, 2)
      kids.forEach((kid, j) => {
        const spread = (j - (kids.length - 1) / 2) * 16
        const ka = ang + spread * Math.PI / 180
        const kx = CX + R2 * Math.cos(ka), ky = CY + R2 * Math.sin(ka)
        edges.push(`<line class="edge faint" x1="${x}" y1="${y}" x2="${kx}" y2="${ky}"></line>`)
        const ka2 = Math.cos(ka) > 0.3 ? 'start' : Math.cos(ka) < -0.3 ? 'end' : 'middle'
        const kdx = ka2 === 'start' ? 20 : ka2 === 'end' ? -20 : 0
        const kdy = Math.abs(Math.cos(ka)) <= 0.3 ? (Math.sin(ka) > 0 ? 26 : -18) : 4
        nodes.push(`<g class="node ring2" data-id="${kid.id}">
          <circle cx="${kx}" cy="${ky}" r="13"></circle>
          <text x="${kx + kdx}" y="${ky + kdy}" text-anchor="${ka2}">${esc(trunc(kid.title, 3))}</text>
          <title>${esc(kid.title)}</title></g>`)
      })
    })
    return `<svg viewBox="0 0 480 480" role="img" aria-label="易混关系图">${edges.join('')}${nodes.join('')}</svg>`
  }

  function renderGraph(id) {
    setTab('pairs')
    const centerId = byId.has(id) ? id : hubId()
    const center = byId.get(centerId)
    topSub.textContent = `和它容易混的 · ${center ? center.title : ''}`
    view.innerHTML = `
      <div class="crumb"><a href="#/pairs">易混</a> › 关系图</div>
      <div class="searchbar" style="margin-bottom:10px">
        <input id="gc" type="search" placeholder="换一个当中心：输入知识点名" autocomplete="off">
      </div>
      <div id="gsugg"></div>
      <div class="graph-wrap">${graphSvg(centerId)}</div>
      <div class="hint" style="text-align:center">点一个名字，它就变成中心 · 有 ${(center.confusable || []).length} 个容易混</div>
      <div class="btn-row" style="justify-content:center">
        <a class="btn" href="#/kp/${centerId}">打开「${esc(center.title)}」</a>
      </div>`
    view.querySelectorAll('.node[data-id]').forEach(n => n.addEventListener('click', () => go('#/graph/' + n.dataset.id)))
    const input = view.querySelector('#gc')
    const sugg = view.querySelector('#gsugg')
    input.addEventListener('input', () => {
      const q = input.value.trim()
      if (!q) { sugg.innerHTML = ''; return }
      const hits = L.search(D.kps, q, 0).slice(0, 6)
      sugg.innerHTML = hits.map(({ kp }) => `<button class="chip" data-id="${kp.id}" style="margin:0 6px 6px 0">${esc(kp.title)}</button>`).join('')
      sugg.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => go('#/graph/' + b.dataset.id)))
    })
  }

  /* ---------- 问猫 ---------- */

  function renderCat() {
    setTab('cat')
    topSub.textContent = '问猫 · 只答这本书里的，不瞎编'
    view.classList.add('chat-view')
    if (window.PsyCat) window.PsyCat.render(view)
    else view.innerHTML = '<div class="empty">猫有点困，问答模块没加载出来。</div>'
  }

  /* ---------- 复习要点（Bento 网格 + 折叠题列 + 全屏读卡） ---------- */

  let RV = []        /* 42 题按书内顺序摊平，读卡里可上一题 / 下一题 */
  let rvIdx = 0

  const rvSheet = document.getElementById('rvSheet')
  const rvScroll = document.getElementById('rvScroll')
  const rvCrumb = document.getElementById('rvCrumb')
  const rvQ = document.getElementById('rvQ')
  const rvA = document.getElementById('rvA')
  const rvIdxEl = document.getElementById('rvIdx')
  const rvBar = document.getElementById('rvBar')
  const rvPrev = document.getElementById('rvPrev')
  const rvNext = document.getElementById('rvNext')

  /* 每章一句人话导语：只做界面引导，不进知识点数据，不替代原文 */
  const RV_LEAD = {
    1: '先弄明白：这门学科到底在看什么。',
    2: '心理学是怎么变成科学的，谁先动的手。',
    3: '所有心理活动，最后都落在这团三斤重的肉上。',
    4: '世界是怎么被一点点收进来的。',
    5: '收进来之后，脑子怎么把它拼成一幅画。',
    6: '你一次能注意几件事，睡着了还算不算清醒。',
    7: '为什么背了会忘，忘了还能不能捡回来。',
    8: '人怎么想、怎么判断、怎么在一堆选项里做决定。',
  }

  function rvBody(title) {
    return String(title || '').replace(/^第[一二三四五六七八九十百]+章\s*/, '')
  }

  /* 「书第 4 章（书 123–164 页）」→ { no: 4, range: '123–164 页' } */
  function rvBook(book) {
    const s = String(book || '')
    const no = (s.match(/书第\s*(\d+)\s*章/) || [])[1]
    const m = s.match(/(\d+)\s*[–—\-~]\s*(\d+)\s*页/)
    return { no: no ? +no : 0, range: m ? m[1] + '–' + m[2] + ' 页' : '' }
  }

  /* 答案排版：编号行悬挂缩进，其余按段落 */
  function rvAnswerHTML(a) {
    return String(a || '').split('\n').map(s => s.trim()).filter(Boolean).map(s => {
      const li = /^(\d+[.、)]|[·•\-])\s*/.test(s)
      return '<p' + (li ? ' class="li"' : '') + '>' + esc(s) + '</p>'
    }).join('')
  }

  function renderReview() {
    setTab('review')
    const R = D.review
    if (!R) { view.innerHTML = '<div class="empty">复习数据没找到，刷新一下试试</div>'; return }
    topSub.textContent = `复习要点 · ${R.meta.chapters} 章 ${R.meta.points} 题，慢慢来`

    RV = []
    R.chapters.forEach((c, ci) => {
      (c.points || []).forEach((p, pi) => {
        RV.push({ ch: ci, i: pi, q: p.q, a: p.a, book: c.book, range: rvBook(c.book).range, title: rvBody(c.title) })
      })
    })

    /* 卡面大小跟题数走：首章与 6 题以上的章占两格，其余一格 —— 便当网格的节奏来自内容，不是装饰 */
    const wide = new Set()
    R.chapters.forEach((c, ci) => { if (ci === 0 || c.points.length >= 6) wide.add(ci) })

    const cards = R.chapters.map((c, ci) => {
      const dots = '<i></i>'.repeat(c.points.length)
      const qs = c.points.map((p, pi) => `<button class="rv-q" type="button" data-ch="${ci}" data-i="${pi}">` +
        `<span class="n">${pi + 1}</span><span class="t">${esc(p.q)}</span></button>`).join('')
      return `<article class="rv-card${wide.has(ci) ? ' wide' : ''}" data-ch="${ci}">
        <button class="rv-head" type="button" aria-expanded="false">
          <span class="rv-no"><span class="num">${String(c.no).padStart(2, '0')}</span><span class="rv-arrow">›</span></span>
          <span class="rv-t">${esc(rvBody(c.title))}</span>
          <span class="rv-meta"><span class="rv-dots" aria-hidden="true">${dots}</span></span>
        </button>
        <div class="rv-list" hidden>${RV_LEAD[c.no] ? `<p class="rv-note">${esc(RV_LEAD[c.no])}</p>` : ''}${qs}</div>
      </article>`
    }).join('')

    view.innerHTML = `
      <div class="rv-hero">
        <p class="rv-hero-t">今天看一章也算数<span>猫在这儿陪你</span></p>
        <span class="rv-hero-w" aria-hidden="true"><svg viewBox="0 0 1000 434"><g transform="translate(0,434) scale(0.1,-0.1)" fill="currentColor" stroke="none"><path d="M2582 4213 c-22 -16 -91 -76 -152 -136 -62 -59 -117 -104 -122 -101 -7 4 -8 2 -4 -4 4 -6 -42 -63 -107 -134 -63 -68 -141 -154 -174 -192 l-60 -70 -194 2 c-157 2 -219 -1 -329 -19 -169 -26 -176 -27 -173 -12 2 7 -3 10 -10 8 -16 -7 -109 74 -101 87 4 7 2 8 -4 4 -7 -4 -37 12 -69 37 -54 41 -230 160 -350 237 -29 18 -50 37 -46 43 3 6 1 7 -5 3 -7 -4 -31 4 -55 18 -81 48 -146 23 -162 -61 -3 -20 -5 -219 -4 -444 2 -367 1 -410 -14 -431 -180 -250 -265 -516 -254 -798 8 -204 47 -332 152 -495 90 -140 199 -236 368 -325 89 -46 95 -60 28 -60 -84 0 -268 -30 -355 -57 -95 -30 -149 -59 -195 -107 -19 -19 -39 -32 -44 -29 -6 3 -7 1 -4 -4 4 -6 -5 -37 -20 -69 -39 -85 -39 -204 0 -285 34 -70 109 -142 185 -177 l57 -27 2498 -3 2497 -2 63 40 c75 47 153 83 222 100 40 11 314 14 1315 16 857 2 1291 7 1344 15 464 64 795 430 823 906 6 105 7 111 25 100 10 -7 16 -17 14 -23 -2 -6 3 -11 12 -10 23 2 77 -83 98 -152 72 -246 -27 -523 -251 -705 -74 -60 -254 -149 -355 -176 -208 -56 -139 -53 -1570 -61 -989 -5 -1339 -10 -1380 -20 -171 -38 -264 -140 -265 -290 0 -117 63 -211 163 -244 79 -27 2644 -29 2857 -3 555 68 970 275 1223 613 253 338 296 870 100 1259 -131 261 -384 502 -659 629 -66 31 -77 40 -102 86 -15 28 -24 56 -21 63 4 7 4 9 0 5 -4 -3 -33 31 -64 77 -295 435 -836 789 -1512 991 -651 194 -1443 202 -2140 22 -214 -55 -483 -150 -675 -238 -249 -115 -490 -212 -527 -214 -14 0 -24 -4 -22 -8 5 -7 -105 -43 -223 -73 -131 -33 -332 -66 -470 -77 -189 -15 -176 -24 -269 203 -39 96 -83 201 -98 234 -15 33 -37 83 -49 110 -84 191 -188 384 -226 418 -52 47 -99 50 -159 10z"/></g></svg></span>
      </div>
      <details class="note-warn">
        <summary>老师的分章和教材不一样，点一下看对照</summary>
        <p>${esc(R.meta.mapping_warning)}</p>
      </details>
      <div class="rv-lead"><b>${R.meta.chapters} 章内容</b><span>想从哪一章开始都行，点一下就好</span></div>
      <div class="rv-bento">
        ${cards}
        <article class="rv-card lucky">
          <button class="rv-lucky" type="button" id="rvLucky">
            <span class="rv-t">随便抽一题</span>
            <span class="rv-meta">${R.meta.points} 题随机</span>
          </button>
        </article>
      </div>
      <div class="rv-foot">
        <span class="rv-foot-w" aria-hidden="true"><svg viewBox="0 0 1000 434"><g transform="translate(0,434) scale(0.1,-0.1)" fill="currentColor" stroke="none"><path d="M2582 4213 c-22 -16 -91 -76 -152 -136 -62 -59 -117 -104 -122 -101 -7 4 -8 2 -4 -4 4 -6 -42 -63 -107 -134 -63 -68 -141 -154 -174 -192 l-60 -70 -194 2 c-157 2 -219 -1 -329 -19 -169 -26 -176 -27 -173 -12 2 7 -3 10 -10 8 -16 -7 -109 74 -101 87 4 7 2 8 -4 4 -7 -4 -37 12 -69 37 -54 41 -230 160 -350 237 -29 18 -50 37 -46 43 3 6 1 7 -5 3 -7 -4 -31 4 -55 18 -81 48 -146 23 -162 -61 -3 -20 -5 -219 -4 -444 2 -367 1 -410 -14 -431 -180 -250 -265 -516 -254 -798 8 -204 47 -332 152 -495 90 -140 199 -236 368 -325 89 -46 95 -60 28 -60 -84 0 -268 -30 -355 -57 -95 -30 -149 -59 -195 -107 -19 -19 -39 -32 -44 -29 -6 3 -7 1 -4 -4 4 -6 -5 -37 -20 -69 -39 -85 -39 -204 0 -285 34 -70 109 -142 185 -177 l57 -27 2498 -3 2497 -2 63 40 c75 47 153 83 222 100 40 11 314 14 1315 16 857 2 1291 7 1344 15 464 64 795 430 823 906 6 105 7 111 25 100 10 -7 16 -17 14 -23 -2 -6 3 -11 12 -10 23 2 77 -83 98 -152 72 -246 -27 -523 -251 -705 -74 -60 -254 -149 -355 -176 -208 -56 -139 -53 -1570 -61 -989 -5 -1339 -10 -1380 -20 -171 -38 -264 -140 -265 -290 0 -117 63 -211 163 -244 79 -27 2644 -29 2857 -3 555 68 970 275 1223 613 253 338 296 870 100 1259 -131 261 -384 502 -659 629 -66 31 -77 40 -102 86 -15 28 -24 56 -21 63 4 7 4 9 0 5 -4 -3 -33 31 -64 77 -295 435 -836 789 -1512 991 -651 194 -1443 202 -2140 22 -214 -55 -483 -150 -675 -238 -249 -115 -490 -212 -527 -214 -14 0 -24 -4 -22 -8 5 -7 -105 -43 -223 -73 -131 -33 -332 -66 -470 -77 -189 -15 -176 -24 -269 203 -39 96 -83 201 -98 234 -15 33 -37 83 -49 110 -84 191 -188 384 -226 418 -52 47 -99 50 -159 10z"/></g></svg></span>
        <p>看到这儿啦，歇一会儿也行。</p>
      </div>`

    view.querySelectorAll('.rv-head').forEach(btn => {
      btn.addEventListener('click', () => toggleRvCard(btn.closest('.rv-card')))
    })
    view.querySelectorAll('.rv-q').forEach(btn => {
      btn.addEventListener('click', () => {
        const ch = +btn.dataset.ch, i = +btn.dataset.i
        const idx = RV.findIndex(r => r.ch === ch && r.i === i)
        if (idx >= 0) openFocus(idx)
      })
    })
    const lucky = view.querySelector('#rvLucky')
    if (lucky) lucky.addEventListener('click', () => {
      openFocus(Math.floor(Math.random() * RV.length))
    })
  }

  /* 折叠：max-height 过渡；动画收尾后放开高度，内部内容变高也不会被裁 */
  function toggleRvCard(card) {
    const list = card.querySelector('.rv-list')
    const head = card.querySelector('.rv-head')
    if (!list || !head) return
    const open = !card.classList.contains('open')
    card.classList.toggle('open', open)
    head.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open) {
      list.hidden = false
      list.style.maxHeight = '0px'
      void list.offsetHeight
      list.style.maxHeight = list.scrollHeight + 'px'
      setTimeout(() => {
        if (card.classList.contains('open')) list.style.maxHeight = 'none'
      }, 320)
    } else {
      list.style.maxHeight = list.scrollHeight + 'px'
      void list.offsetHeight
      list.style.maxHeight = '0px'
      setTimeout(() => {
        if (!card.classList.contains('open')) { list.hidden = true; list.style.maxHeight = '' }
      }, 320)
    }
  }

  /* ---------- 读卡 ---------- */

  function openFocus(idx) {
    if (!RV.length) return
    rvIdx = Math.max(0, Math.min(RV.length - 1, idx))
    paintFocus(0)
    rvSheet.hidden = false
    document.body.style.overflow = 'hidden'
  }

  function paintFocus(dir) {
    const it = RV[rvIdx]
    if (!it) return
    rvCrumb.textContent = it.title + (it.range ? ' · 书 ' + it.range : '')
    rvQ.textContent = it.q
    rvA.innerHTML = rvAnswerHTML(it.a)
    rvIdxEl.textContent = (rvIdx + 1) + ' / ' + RV.length
    rvBar.style.width = ((rvIdx + 1) / RV.length * 100).toFixed(3) + '%'
    rvPrev.disabled = rvIdx === 0
    rvNext.disabled = rvIdx === RV.length - 1
    /* 动效只说明「翻到了哪一边」，不做装饰 */
    rvScroll.classList.remove('in-up', 'in-down')
    void rvScroll.offsetWidth
    if (dir > 0) rvScroll.classList.add('in-up')
    else if (dir < 0) rvScroll.classList.add('in-down')
    rvScroll.scrollTop = 0
  }

  function stepFocus(d) {
    const next = rvIdx + d
    if (next < 0 || next >= RV.length) return
    rvIdx = next
    paintFocus(d)
  }

  function closeFocus() {
    rvSheet.hidden = true
    document.body.style.overflow = ''
  }

  rvPrev.addEventListener('click', () => stepFocus(-1))
  rvNext.addEventListener('click', () => stepFocus(1))
  rvSheet.addEventListener('click', e => { if (e.target.closest('[data-rv-close]')) closeFocus() })

  document.addEventListener('keydown', e => {
    if (rvSheet.hidden) return
    if (e.key === 'Escape') closeFocus()
    else if (e.key === 'ArrowRight') stepFocus(1)
    else if (e.key === 'ArrowLeft') stepFocus(-1)
  })

  /* 左右滑翻题：只在横向位移明显时生效，不抢纵向滚动 */
  let rvTx = 0, rvTy = 0
  rvSheet.addEventListener('touchstart', e => {
    const t = e.touches[0]
    if (t) { rvTx = t.clientX; rvTy = t.clientY }
  }, { passive: true })
  rvSheet.addEventListener('touchend', e => {
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - rvTx, dy = t.clientY - rvTy
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) stepFocus(dx < 0 ? 1 : -1)
  }, { passive: true })

  /* ---------- 笔记（老师考核要点） ---------- */

  function renderNotes() {
    setTab('notes')
    const N = D.notes
    if (!N) { view.innerHTML = '<div class="empty">笔记数据没找到，刷新一下试试</div>'; return }
    const total = N.chapters.reduce((a, c) => a + c.points.length, 0)
    topSub.textContent = `考核要点 · ${N.chapters.length} 章 ${total} 条，一条条过`

    const blocks = N.chapters.map(ch => {
      const rows = ch.points.map((p, i) => {
        const chips = (p.kps || []).map(id => {
          const k = byId.get(id)
          return k ? `<a class="chip" href="#/kp/${id}">${esc(k.title)}</a>` : ''
        }).join('')
        return `<div class="note-item">
          <div class="n-q"><span class="n-no">${i + 1}</span>${esc(p.q)}${p.type ? `<span class="n-type">${esc(p.type)}</span>` : ''}</div>
          <div class="n-kv">${chips || '<span class="n-miss">书中未单独收录，见下方页码</span>'}</div>
          ${p.note ? `<div class="n-note">${esc(p.note)}</div>` : ''}
        </div>`
      }).join('')
      return `<section class="card note-card">
        <div class="note-head">
          <b>${esc(ch.title)}</b>
          <span>${esc(ch.book)}</span>
        </div>
        ${rows}
      </section>`
    }).join('')

    view.innerHTML = `
      <div class="note-warn">${esc(N.meta.mapping_warning)}</div>
      ${blocks}
      <div class="hint">${esc(N.meta.coverage)}</div>`
  }

  /* ---------- 结构树 ---------- */

  function renderMap() {
    setTab('map')
    topSub.textContent = '全书结构 · 14 章 58 节，一眼看清'
    const blocks = D.chapters.map((c, i) => {
      const no = i + 1
      const subs = (c.sections || []).map((s, j) => {
        const kps = kpsOfSection(no, j)
        const leaves = kps.map(k => `<a class="leaf" href="#/kp/${k.id}">${esc(k.title)}<span>p${k.page_book}</span></a>`).join('')
        return `<details class="tree sub">
          <summary>${esc(s.title)}<span class="n">${kps.length} 点</span></summary>
          ${leaves}
        </details>`
      }).join('')
      return `<details class="tree">
        <summary>第 ${no} 章 ${esc(c.title)}<span class="n">${c.kp_count} 点</span></summary>
        ${subs}
      </details>`
    }).join('')
    view.innerHTML = `
      <div class="btn-row" style="margin:0 0 10px">
        <button class="btn" id="allOpen">全都打开</button>
        <button class="btn" id="allClose">都收起来</button>
      </div>
      ${blocks}`
    view.querySelector('#allOpen').addEventListener('click', () => view.querySelectorAll('details').forEach(d => { d.open = true }))
    view.querySelector('#allClose').addEventListener('click', () => view.querySelectorAll('details').forEach(d => { d.open = false }))
  }

  /* ---------- 原书页弹层 ---------- */

  function openPage(k) {
    const text = PAGES[String(k.page_pdf)] || ''
    sheetTitle.textContent = `第 ${k.page_book} 页（pdf ${k.page_pdf}）`
    sheetMeta.innerHTML = `${esc(k.title)}${PDF_URL ? ` · <a href="${PDF_URL}#page=${k.page_pdf}" target="_blank" rel="noopener">打开 PDF</a>` : ''}`
    if (text) {
      const r = L.highlightInPage(text, k.quote)
      sheetBody.innerHTML = r.html
    } else {
      sheetBody.innerHTML = '<p class="hint">这一页的原文没装进来，先看别的吧</p>'
    }
    sheet.hidden = false
    document.body.style.overflow = 'hidden'
  }

  function closeSheet() {
    sheet.hidden = true
    document.body.style.overflow = ''
  }

  sheet.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSheet() })

  window.addEventListener('hashchange', () => render())
  render()
})()
