/* menmen: load MathJax only when the note actually contains math */
(function () {
  var loading = false
  var loaded = false
  var queue = []
  var hubQueue = []
  var realHub = null

  function serverBase () {
    try {
      if (window.location && window.location.origin && /^https?:/i.test(window.location.protocol)) {
        return window.location.origin.replace(/\/$/, '')
      }
    } catch (e) { /* ignore */ }
    var base = document.querySelector('base')
    if (base && base.href) return base.href.replace(/\/$/, '')
    if (window.config && window.config.serverURL) return window.config.serverURL
    return ''
  }

  function isRealHub (hub) {
    return hub && typeof hub.Queue === 'function' && !hub.__menmenStub
  }

  function installHubQueue () {
    if (loaded) return
    if (!window.MathJax) window.MathJax = {}
    if (isRealHub(window.MathJax.Hub)) {
      realHub = window.MathJax.Hub
      return
    }
    window.MathJax.Hub = {
      __menmenStub: true,
      Queue: function () {
        if (isRealHub(realHub)) {
          return realHub.Queue.apply(realHub, arguments)
        }
        hubQueue.push(Array.prototype.slice.call(arguments))
        if (!loaded && !loading) {
          window.menmenEnsureMathJax(flushHubQueue)
        }
      }
    }
  }

  function removeStubHub () {
    if (window.MathJax && window.MathJax.Hub && window.MathJax.Hub.__menmenStub) {
      delete window.MathJax.Hub
    }
  }

  function captureRealHub () {
    var hub = window.MathJax && window.MathJax.Hub
    if (!isRealHub(hub)) {
      return false
    }
    realHub = hub
    loaded = true
    return true
  }

  if (window.__menmenHubPending && window.__menmenHubPending.length) {
    hubQueue = hubQueue.concat(window.__menmenHubPending)
    window.__menmenHubPending = []
  }
  installHubQueue()

  function flushHubQueue () {
    if (!isRealHub(realHub)) return
    while (hubQueue.length) {
      var args = hubQueue.shift()
      try {
        realHub.Queue.apply(realHub, args)
      } catch (e) {
        console.warn('menmen: MathJax Hub.Queue replay failed', e)
      }
    }
  }

  function previewRoot () {
    return document.querySelector('.ui-view-area .markdown-body') || document.getElementById('doc')
  }

  /** 预览区是否含公式（含未包裹为 span.mathjax 的 \\[ \\]） */
  function domHintsMath (root) {
    root = root || previewRoot()
    if (!root) return false
    if (root.querySelector('span.mathjax')) return true
    var text = root.textContent || ''
    return (
      /\\[\[\(]/.test(text) ||
      /\$\$[\s\S]+?\$\$/.test(text) ||
      /(^|[^\\])\$(?!\$)[^\$\n]+?\$/.test(text)
    )
  }

  /** 协同/只读视图偶发未走 markdown-it-mathjax，将裸 TeX 包成 span.mathjax */
  function wrapOrphanLatexInRoot (root) {
    if (!root) return false
    var changed = false
    var blocks = root.querySelectorAll('p, li, blockquote, td, th, div')
    blocks.forEach(function (el) {
      if (el.closest('pre, code, textarea, .CodeMirror')) return
      if (el.querySelector('span.mathjax, pre, code')) return
      var html = el.innerHTML
      if (!html || (html.indexOf('\\[') < 0 && html.indexOf('\\(') < 0)) return
      var next = html
      next = next.replace(/\\\[([\s\S]*?)\\\]/g, '<span class="mathjax raw">\\[$1\\]</span>')
      next = next.replace(/\\\(([\s\S]*?)\\\)/g, '<span class="mathjax raw">\\($1\\)</span>')
      next = next.replace(
        /(^|[^\\])\$(?!\$)([^\$\n]+?)\$/g,
        '$1<span class="mathjax raw">\\($2\\)</span>'
      )
      if (next !== html) {
        el.innerHTML = next
        changed = true
      }
    })
    return changed
  }

  function typesetPending () {
    var root = previewRoot()
    wrapOrphanLatexInRoot(root)
    if (!isRealHub(realHub)) return
    var nodes = root
      ? root.querySelectorAll('span.mathjax')
      : document.querySelectorAll('#doc span.mathjax, .ui-view-area span.mathjax')
    if (nodes.length) {
      Array.prototype.forEach.call(nodes, function (n) {
        rememberTexSource(n)
        n.classList.remove('raw')
      })
      realHub.Queue(['Typeset', realHub, Array.prototype.slice.call(nodes)], function () {
        Array.prototype.forEach.call(nodes, function (n) {
          stampTexOnRender(n, rememberTexSource(n))
          liftBlockMath(n)
        })
        stripMathJaxMenu()
        paintFormulaBadges()
      })
      return
    }
    if (root && domHintsMath(root)) {
      realHub.Queue(['Typeset', realHub, root], stripMathJaxMenu)
    }
  }

  var formulaBadges = []

  function looksLikeTex (s) {
    return /\\[A-Za-z]|\\begin\{|_\{|\\\(|\\\[/.test(String(s || ''))
  }

  function texScript (node) {
    if (!node || !node.querySelector) return null
    var found = node.querySelector('script[type^="math/tex"]')
    if (found && looksLikeTex(found.textContent)) return found
    var prev = node.previousElementSibling
    var guard = 0
    while (prev && guard++ < 4) {
      if (prev.matches && prev.matches('script[type^="math/tex"]') && looksLikeTex(prev.textContent)) return prev
      if (prev.querySelector) {
        found = prev.querySelector('script[type^="math/tex"]')
        if (found && looksLikeTex(found.textContent)) return found
      }
      prev = prev.previousElementSibling
    }
    return null
  }

  function mathJaxOriginalText (node) {
    var hub = window.MathJax && window.MathJax.Hub
    if (!hub || typeof hub.getJaxFor !== 'function' || !node) return ''
    var el = node
    for (var i = 0; i < 8 && el; i++) {
      try {
        var jax = hub.getJaxFor(el)
        if (jax && looksLikeTex(jax.originalText)) return String(jax.originalText).trim()
      } catch (err) { /* ignore */ }
      el = el.parentElement
    }
    return ''
  }

  function nearestMathSpan (node) {
    var el = node
    for (var hop = 0; hop < 8 && el; hop++) {
      if (el.matches && el.matches('span.mathjax')) return el
      var prev = el.previousElementSibling
      var guard = 0
      while (prev && guard++ < 5) {
        if (prev.matches && prev.matches('span.mathjax')) return prev
        if (prev.querySelector) {
          var inner = prev.querySelector('span.mathjax')
          if (inner) return inner
        }
        prev = prev.previousElementSibling
      }
      el = el.parentElement
    }
    return null
  }

  function stampTexOnRender (source, raw) {
    if (!source || !looksLikeTex(raw)) return
    var sib = source.nextElementSibling
    for (var i = 0; i < 4 && sib; i++) {
      var hit = sib.matches && sib.matches('.MathJax_Display, .MathJax, .MathJax_SVG, .MathJax_SVG_Display, mjx-container')
      if (!hit && sib.querySelector) hit = sib.querySelector('.MathJax, .MathJax_Display, mjx-container')
      if (hit) {
        if (sib.setAttribute) sib.setAttribute('data-menmen-tex', raw)
        var frames = sib.querySelectorAll ? sib.querySelectorAll('.MathJax, .MathJax_SVG, mjx-container') : []
        Array.prototype.forEach.call(frames, function (frame) {
          if (frame.setAttribute) frame.setAttribute('data-menmen-tex', raw)
        })
      }
      if (sib.matches && sib.matches('span.mathjax')) break
      sib = sib.nextElementSibling
    }
  }

  function rememberTexSource (node) {
    if (!node || !node.setAttribute) return ''
    var prev = node.getAttribute('data-menmen-tex') || ''
    var script = texScript(node)
    var raw = script && script.textContent ? script.textContent.trim() : ''
    if (looksLikeTex(raw)) {
      node.setAttribute('data-menmen-tex', raw)
      return raw
    }
    if (looksLikeTex(prev)) return prev
    if (prev && !(node.querySelector && node.querySelector('.MathJax, .MathJax_Display, mjx-container, .katex'))) return prev
    if (node.querySelector && node.querySelector('.MathJax, .MathJax_Display, mjx-container, .katex')) return prev
    raw = (node.textContent || '').trim()
    if (looksLikeTex(raw) || (raw && raw.indexOf('\\') < 0 && raw.length < 80)) {
      node.setAttribute('data-menmen-tex', raw)
      return raw
    }
    return prev
  }

  function liftBlockMath (node) {
    if (!node) return
    ensureFormulaChromeStyle()
    var box = null
    if (node.matches && node.matches('.MathJax_Display, mjx-container')) box = node
    else if (node.querySelector) box = node.querySelector('.MathJax_Display, mjx-container')
    if (!box && node.nextElementSibling && node.nextElementSibling.matches && node.nextElementSibling.matches('.MathJax_Display, mjx-container')) {
      box = node.nextElementSibling
    }
    if (!box) return
    var wrap = box.closest ? box.closest('span.mathjax') : null
    if (!wrap && node.matches && node.matches('span.mathjax')) wrap = node
    if (wrap && wrap.style) {
      wrap.style.display = 'block'
      wrap.style.textAlign = 'center'
    }
  }

  function ensureFormulaChromeStyle () {
    if (document.getElementById('menmen-formula-chrome-style')) return
    var style = document.createElement('style')
    style.id = 'menmen-formula-chrome-style'
    style.textContent = 'span.mathjax:has(.MathJax_Display),span.mathjax:has(mjx-container[display="true"]){display:block;text-align:center;}.menmen-formula-dock-math span.mathjax{display:block;text-align:center;}'
    ;(document.head || document.documentElement).appendChild(style)
  }

  function plainMathText (node) {
    if (!node) return ''
    var clone = node.cloneNode(true)
    var junk = clone.querySelectorAll('.MathJax_Preview, .MathJax, .MathJax_Display, .MathJax_SVG, .MathJax_SVG_Display, .MJX_Assistive_MathML, mjx-assistive-mml, script, .katex, .katex-display')
    Array.prototype.forEach.call(junk, function (el) {
      if (el.parentNode) el.parentNode.removeChild(el)
    })
    return (clone.textContent || '').replace(/\s+/g, ' ').trim()
  }

  function texOf (node) {
    if (!node) return ''
    var script = texScript(node)
    var raw = script && script.textContent ? script.textContent.trim() : ''
    if (looksLikeTex(raw)) {
      if (node.setAttribute) node.setAttribute('data-menmen-tex', raw)
      return raw
    }
    var stored = node.getAttribute && node.getAttribute('data-menmen-tex')
    if (looksLikeTex(stored)) return stored
    var jax = mathJaxOriginalText(node)
    if (looksLikeTex(jax)) {
      if (node.setAttribute) node.setAttribute('data-menmen-tex', jax)
      return jax
    }
    var span = nearestMathSpan(node)
    if (span && span !== node) {
      var fromSpan = texOf(span)
      if (looksLikeTex(fromSpan)) return fromSpan
    }
    var rendered = node.querySelector && node.querySelector('.MathJax, .MathJax_Display, mjx-container, .katex')
    if (rendered) return stored || ''
    if (stored) return stored
    raw = plainMathText(node)
    return looksLikeTex(raw) ? raw : ''
  }

  function formulaLatex (node) {
    var raw = texOf(node)
    if (looksLikeTex(raw)) return raw
    if (raw && !(node && node.querySelector && node.querySelector('.MathJax, .MathJax_Display, mjx-container, .katex'))) return raw
    return ''
  }

  function normTex (s) {
    return String(s || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim()
  }

  function postToHost (payload) {
    var raw = JSON.stringify(payload)
    try {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(raw)
        return
      }
    } catch (e) { /* ignore */ }
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage(raw, '*')
    } catch (e2) { /* ignore */ }
  }

  function formulaTipText (hit) {
    if (!hit) return '未入库 / 可右键锚定'
    var parts = []
    if (hit.anchored) parts.push('✔ 已锚定')
    if (Number(hit.verifiedCount) > 0) parts.push('✔ 代码实证 ' + hit.verifiedCount)
    else if (Number(hit.stencilGroundedCount) > 0) parts.push('⚙ 算子模板 ' + hit.stencilGroundedCount)
    else if (Number(hit.counterexampleCount) > 0) parts.push('反例 ' + hit.counterexampleCount)
    return parts.length ? parts.join(' · ') : '未入库 / 可右键锚定'
  }

  function paintFormulaBadges () {
    var root = previewRoot()
    if (!root) return
    var nodes = root.querySelectorAll('span.mathjax')
    var cursor = {}
    Array.prototype.forEach.call(nodes, function (node) {
      var prev = node.querySelector('button.menmen-formula-badge:not(.menmen-formula-badge-lean)')
      var prevLean = node.querySelector('button.menmen-formula-badge-lean')
      var key = normTex(texOf(node))
      var group = []
      if (key) {
        for (var i = 0; i < formulaBadges.length; i++) {
          var b = formulaBadges[i]
          var verified = Number(b.verifiedCount || 0)
          var counter = Number(b.counterexampleCount || 0)
          var stencil = Number(b.stencilGroundedCount || 0)
          if (!b.anchored && verified <= 0 && counter <= 0 && stencil <= 0 && b.hasSorry !== 0 && b.hasSorry !== 1) continue
          if (normTex(b.latexNorm) === key) group.push(b)
        }
        group.sort(function (a, b) {
          var ao = a.occurrenceIndex != null ? Number(a.occurrenceIndex) : Number(a.ordinal || 0)
          var bo = b.occurrenceIndex != null ? Number(b.occurrenceIndex) : Number(b.ordinal || 0)
          return ao - bo
        })
      }
      var idx = cursor[key] || 0
      var hit = group[idx] || null
      if (hit) cursor[key] = idx + 1
      if (!hit) {
        if (prev && prev.parentNode) prev.parentNode.removeChild(prev)
        if (prevLean && prevLean.parentNode) prevLean.parentNode.removeChild(prevLean)
        setProofMark(node, '')
        markFormulaTip(node, '未实证', '')
        return
      }
      var verifiedHit = Number(hit.verifiedCount) > 0
      var stencilHit = !verifiedHit && Number(hit.stencilGroundedCount) > 0
      var counterHit = !verifiedHit && !stencilHit && Number(hit.counterexampleCount) > 0
      markFormulaTip(node, formulaTipText(hit), hit.equationId || '')
      var proofBit = hit.hasSorry === 0 || hit.hasSorry === 1 || hit.hasSorry === '0' || hit.hasSorry === '1'
      setProofMark(node, proofBit ? String(hit.hasSorry) : '')
      if (!verifiedHit && !stencilHit && !counterHit && !proofBit) {
        if (prev && prev.parentNode) prev.parentNode.removeChild(prev)
        if (prevLean && prevLean.parentNode) prevLean.parentNode.removeChild(prevLean)
        return
      }
      var label = verifiedHit ? ('✔ ' + hit.verifiedCount) : (stencilHit ? ('⚙ ' + hit.stencilGroundedCount) : (counterHit ? ('✗ ' + hit.counterexampleCount) : (Number(hit.hasSorry) === 1 ? '◐' : '⊢')))
      var color = verifiedHit ? '#15803d' : (stencilHit ? '#2563eb' : (counterHit ? '#b91c1c' : (Number(hit.hasSorry) === 1 ? '#d97706' : '#4f46e5')))
      var proofOnly = proofBit && !verifiedHit && !stencilHit && !counterHit
      var btn = prev
      if (!btn) {
        btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'menmen-formula-badge'
        btn.style.cssText = 'display:inline-block;margin-left:6px;padding:0 4px;border:0;background:transparent;font-size:11px;line-height:1.2;white-space:nowrap;vertical-align:super;cursor:pointer;'
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation()
          var id = btn.getAttribute('data-equation-id')
          postToHost({
            type: btn.getAttribute('data-menmen-proof-btn') === '1' ? 'menmen-formula-proof-open' : 'menmen-formula-badge-click',
            equationId: id
          })
        })
        node.appendChild(btn)
      }
      btn.textContent = label
      btn.style.color = color
      btn.style.fontSize = '11px'
      btn.style.whiteSpace = 'nowrap'
      btn.setAttribute('data-equation-id', hit.equationId || '')
      btn.setAttribute('data-menmen-proof-btn', proofOnly ? '1' : '')
      if (proofBit && !proofOnly) {
        var leanBtn = prevLean
        if (!leanBtn) {
          leanBtn = document.createElement('button')
          leanBtn.type = 'button'
          leanBtn.className = 'menmen-formula-badge menmen-formula-badge-lean'
          leanBtn.style.cssText = 'display:inline-block;margin-left:2px;padding:0 4px;border:0;background:transparent;font-size:11px;line-height:1.2;white-space:nowrap;vertical-align:super;cursor:pointer;'
          leanBtn.addEventListener('click', function (ev) {
            ev.stopPropagation()
            postToHost({ type: 'menmen-formula-proof-open', equationId: leanBtn.getAttribute('data-equation-id') })
          })
          node.appendChild(leanBtn)
        }
        leanBtn.textContent = Number(hit.hasSorry) === 1 ? '◐' : '⊢'
        leanBtn.style.color = Number(hit.hasSorry) === 1 ? '#d97706' : '#4f46e5'
        leanBtn.style.fontSize = '11px'
        leanBtn.style.whiteSpace = 'nowrap'
        leanBtn.setAttribute('data-equation-id', hit.equationId || '')
      } else if (prevLean && prevLean.parentNode) {
        prevLean.parentNode.removeChild(prevLean)
      }
    })
  }

  function formulaHoverHost (node) {
    if (!node) return null
    var displaySel = '.MathJax_Display, .katex-display, mjx-container'
    var disp = node.matches && node.matches(displaySel)
      ? node
      : (node.querySelector ? node.querySelector(displaySel) : null)
    if (!disp && node.nextElementSibling && node.nextElementSibling.matches && node.nextElementSibling.matches(displaySel)) {
      disp = node.nextElementSibling
    }
    return disp || node
  }

  function markFormulaTip (node, text, equationId) {
    var host = formulaHoverHost(node)
    if (!host) return
    host.setAttribute('data-menmen-tip', text || '未入库 / 可右键锚定')
    if (equationId) host.setAttribute('data-menmen-eq', equationId)
    else host.removeAttribute('data-menmen-eq')
  }

  function setProofMark (node, value) {
    var host = formulaHoverHost(node)
    var on = value === '0' || value === '1'
    if (node) {
      if (on) node.setAttribute('data-menmen-proof', value)
      else node.removeAttribute('data-menmen-proof')
    }
    if (host) {
      if (on) host.setAttribute('data-menmen-proof', value)
      else host.removeAttribute('data-menmen-proof')
    }
  }

  function formulaMarked (hit, name) {
    var nodes = []
    function push (el) {
      if (!el || nodes.indexOf(el) >= 0) return
      nodes.push(el)
    }
    push(formulaHoverHost(hit))
    if (hit && hit.closest) {
      push(hit.closest('span.mathjax'))
      push(hit.closest('.MathJax_Display, .katex-display, mjx-container'))
    }
    var source = formulaSource(hit)
    push(source)
    if (source) push(formulaHoverHost(source))
    push(hit)
    for (var i = 0; i < nodes.length; i++) {
      if (!nodes[i].getAttribute) continue
      var value = nodes[i].getAttribute(name)
      if (value != null && value !== '') return value
    }
    return ''
  }

  var formulaTipEl = null
  var formulaTipTimer = null
  var formulaTipAnchor = null
  var dockTipBlock = null
  var dockTipRaf = 0

  var hoverFrame = null
  var hoverSvg = null
  var formulaDock = null
  var dockRequest = null

  function formulaBlock (node) {
    if (!node || !node.closest) return null
    var display = node.closest('.MathJax_Display, .katex-display')
    if (display) return display
    var mjx = node.closest('mjx-container')
    if (mjx) return mjx
    return node.closest('.MathJax, .katex, span.mathjax')
  }

  function mathContentBox (root) {
    if (!root) return null
    if (root.matches && root.matches('mjx-container')) return root
    if (!root.querySelector) return null
    var mjx = root.querySelector('mjx-container')
    if (mjx) return mjx
    // MathJax 2 的 .MathJax 只是一行高的 strut，多行 cases 的绘制盒在 .math 上。
    var painted = root.querySelector('.MathJax_Display .math, .MathJax .math')
    if (painted) return painted
    return root.querySelector('.MathJax_Display > .MathJax, .MathJax')
  }

  function mathVisualBox (node) {
    if (!node) return null
    liftBlockMath(node)
    var box = mathContentBox(node)
    if (box) return box
    var next = node.nextElementSibling
    if (next) {
      var sib = mathContentBox(next)
      if (sib) return sib
    }
    return node
  }

  function formulaGlyph (block) {
    var el = mathVisualBox(block)
    if (!el) return null
    var rect = el.getBoundingClientRect()
    if ((rect.width < 2 || rect.height < 2) && block && block.nextElementSibling) {
      var sib = block.nextElementSibling
      if (sib.matches && sib.matches('.MathJax_Display, .katex-display, .MathJax, .katex, mjx-container')) return sib
    }
    return el
  }

  function ensureFormulaTip () {
    if (formulaTipEl) return formulaTipEl
    formulaTipEl = document.createElement('div')
    formulaTipEl.className = 'menmen-formula-tip'
    formulaTipEl.style.cssText = 'position:fixed;z-index:82;display:none;padding:3px 10px;border-radius:8px;background:#0f172a;color:#fff;font-size:12px;line-height:1.35;white-space:nowrap;pointer-events:none;box-shadow:0 6px 16px rgba(15,23,42,0.18);'
    document.body.appendChild(formulaTipEl)
    return formulaTipEl
  }

  function ensureHoverFrame () {
    if (hoverFrame) return hoverFrame
    hoverFrame = document.createElement('div')
    hoverFrame.style.cssText = 'position:fixed;z-index:70;display:none;pointer-events:none;border:1px solid rgba(56,189,248,0.9);background:rgba(224,242,254,0.45);border-radius:12px;box-sizing:border-box;'
    document.body.appendChild(hoverFrame)
    return hoverFrame
  }

  function ensureHoverSvg () {
    if (hoverSvg) return hoverSvg
    hoverSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    hoverSvg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:71;overflow:visible;'
    document.body.appendChild(hoverSvg)
    return hoverSvg
  }

  function clearHoverChrome () {
    if (hoverFrame) hoverFrame.style.display = 'none'
    if (hoverSvg) {
      var paths = hoverSvg.querySelectorAll('path')
      Array.prototype.forEach.call(paths, function (p) { p.parentNode.removeChild(p) })
    }
  }

  function pageBox () {
    var page = previewRoot()
    if (!page) page = document.body
    return page.getBoundingClientRect()
  }

  function paintHoverChrome (glyph) {
    if (anchorCard) {
      clearHoverChrome()
      return
    }
    var r = glyph.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) {
      clearHoverChrome()
      return
    }
    var page = pageBox()
    var inset = page.width * 0.02
    var left = page.left + inset
    var width = Math.max(page.width - inset * 2, r.width)
    var padY = Math.max(4, r.height * 0.18)
    var top = r.top - padY
    var height = r.height + padY * 2
    var frame = ensureHoverFrame()
    frame.style.display = 'block'
    frame.style.left = left + 'px'
    frame.style.top = top + 'px'
    frame.style.width = width + 'px'
    frame.style.height = height + 'px'
    frame.style.borderRadius = (height / 2) + 'px'
  }

  function hideFormulaTip (force) {
    clearTimeout(formulaTipTimer)
    formulaTipTimer = null
    if (!force && dockTipBlock && dockTipBlock.isConnected) {
      showFormulaTip(dockTipBlock)
      return
    }
    formulaTipAnchor = null
    if (formulaTipEl) formulaTipEl.style.display = 'none'
    clearHoverChrome()
  }

  function placeDockTip () {
    if (!dockTipBlock || !dockTipBlock.isConnected) return
    showFormulaTip(dockTipBlock)
  }

  function glyphBox (node) {
    var glyph = formulaGlyph(node) || node
    if (!glyph || !glyph.getBoundingClientRect) return null
    var rect = glyph.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return null
    return rect
  }

  function rebindDockTip () {
    if (!formulaDock || !dockRequest) return
    if (dockTipBlock && dockTipBlock.isConnected && glyphBox(dockTipBlock)) return
    var root = previewRoot()
    if (!root) return
    var key = dockRequest.latexNorm || normTex(dockRequest.latexRaw)
    var want = Number(dockRequest.occurrenceIndex || 0)
    var nodes = root.querySelectorAll('span.mathjax')
    var seen = 0
    for (var i = 0; i < nodes.length; i++) {
      if (normTex(texOf(nodes[i])) !== key) continue
      if (seen === want) {
        var block = formulaBlock(nodes[i]) || nodes[i]
        var next = nodes[i].nextElementSibling
        var nextBlock = next ? (formulaBlock(next) || next) : null
        if (glyphBox(block)) dockTipBlock = block
        else if (nextBlock && glyphBox(nextBlock)) dockTipBlock = nextBlock
        return
      }
      seen++
    }
  }

  function relayoutPinnedChrome () {
    if (!formulaDock) return
    rebindDockTip()
    if (dockTipBlock && dockTipBlock.isConnected && glyphBox(dockTipBlock)) {
      placeDockTip()
      return
    }
    clearHoverChrome()
    if (formulaTipEl) formulaTipEl.style.display = 'none'
    clearAnchorBeziers()
  }

  function schedulePinnedRelayout () {
    requestAnimationFrame(function () {
      relayoutPinnedChrome()
      requestAnimationFrame(relayoutPinnedChrome)
    })
    setTimeout(relayoutPinnedChrome, 60)
  }

  function tipTextOf (el) {
    var node = el
    while (node && node.getAttribute) {
      var text = node.getAttribute('data-menmen-tip')
      if (text) return text
      node = node.parentElement
    }
    return '未入库 / 可右键锚定'
  }

  function showFormulaTip (block) {
    if (formulaDock && dockTipBlock && dockTipBlock.isConnected) block = dockTipBlock
    var glyph = formulaGlyph(block) || block
    var text = tipTextOf(glyph)
    var tip = ensureFormulaTip()
    tip.textContent = text
    tip.style.display = 'block'
    paintHoverChrome(glyph)
    var r = glyph.getBoundingClientRect()
    var left = r.left + Math.max(0, (r.width - tip.offsetWidth) / 2)
    left = Math.max(8, Math.min(left, window.innerWidth - tip.offsetWidth - 8))
    var top = r.top - 7 - tip.offsetHeight - 6
    if (top < 8) top = r.bottom + 7 + 6
    tip.style.left = left + 'px'
    tip.style.top = top + 'px'
    formulaTipAnchor = block
    if (formulaDock && dockTipBlock) drawDockBeziers()
  }

  function sameFormula (node, block) {
    if (!node || !block || !node.closest) return false
    if (block === node || (block.contains && block.contains(node))) return true
    var next = formulaBlock(node)
    return next === block
  }

  document.addEventListener('mouseover', function (e) {
    var t = e.target
    if (!t || !t.closest) return
    var block = formulaBlock(t)
    if (!block) return
    if (formulaDock && dockTipBlock && dockTipBlock.isConnected) return
    if (formulaTipAnchor === block && formulaTipEl && formulaTipEl.style.display === 'block') return
    clearTimeout(formulaTipTimer)
    formulaTipTimer = setTimeout(function () { showFormulaTip(block) }, 120)
  })
  document.addEventListener('mouseout', function (e) {
    var to = e.relatedTarget
    if (formulaTipAnchor && sameFormula(to, formulaTipAnchor)) return
    if (!formulaTipAnchor && to && formulaBlock(to)) return
    hideFormulaTip()
  })

  var FORMULA_HIT = '.MathJax_Display, .MathJax, .MathJax_SVG, .MathJax_SVG_Display, .mjx-chtml, .MJXc-display, span.mathjax, .katex-display, .katex, mjx-container'
  var anchorCard = null
  var anchorSvg = null
  var anchorFormula = null
  var anchorBusy = false
  var geomHold = false
  var geomRaf = 0

  function formulaSource (node) {
    if (!node) return null
    var span = nearestMathSpan(node)
    if (span) return span
    return node
  }

  function formulaDisplayMode (node) {
    var host = formulaHoverHost(node)
    var probe = host || node
    if (probe.matches && probe.matches('.MathJax_Display, .katex-display')) return 'display'
    if (probe.getAttribute && probe.getAttribute('display') === 'true') return 'display'
    return 'inline'
  }

  function formulaOccurrence (span, key) {
    var root = previewRoot()
    if (!root || !span) return 0
    var nodes = root.querySelectorAll('span.mathjax')
    var n = 0
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] === span) return n
      if (normTex(texOf(nodes[i])) === key) n++
    }
    return n
  }

  function formulaGloss (node) {
    var block = node && node.closest ? node.closest('p, li, blockquote, td') : null
    if (!block) return ''
    var text = plainMathText(block)
    if (text.length > 120) text = text.slice(0, 120)
    return text
  }

  function visibleRatioOf (rect) {
    if (!rect || rect.height <= 0) return 0
    var top = Math.max(0, rect.top)
    var bottom = Math.min(window.innerHeight, rect.bottom)
    return Math.max(0, bottom - top) / rect.height
  }

  function postFormulaGeom (el, active) {
    if (!active || !el || !el.getBoundingClientRect) {
      postToHost({ type: 'menmen-formula-geom', active: false })
      return
    }
    var r = el.getBoundingClientRect()
    postToHost({
      type: 'menmen-formula-geom',
      active: true,
      right: r.right,
      midY: r.top + r.height / 2,
      visibleRatio: visibleRatioOf(r)
    })
  }

  function scheduleGeom () {
    if (geomRaf) return
    geomRaf = requestAnimationFrame(function () {
      geomRaf = 0
      if (anchorCard && anchorFormula) {
        drawAnchorBeziers()
        postFormulaGeom(mathVisualBox(anchorFormula) || anchorFormula, true)
      } else if (formulaDock && dockTipBlock) {
        drawDockBeziers()
      } else if (geomHold && anchorFormula) {
        postFormulaGeom(mathVisualBox(anchorFormula) || anchorFormula, true)
      }
    })
  }

  function ensureAnchorSvg () {
    if (anchorSvg) return anchorSvg
    anchorSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    anchorSvg.setAttribute('class', 'menmen-formula-bezier')
    anchorSvg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:85;overflow:visible;'
    var style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
    style.textContent = '@keyframes menmen-bez{to{stroke-dashoffset:0}}'
    anchorSvg.appendChild(style)
    document.body.appendChild(anchorSvg)
    return anchorSvg
  }

  function clearAnchorBeziers () {
    if (!anchorSvg) return
    var paths = anchorSvg.querySelectorAll('path')
    Array.prototype.forEach.call(paths, function (p) { p.parentNode.removeChild(p) })
  }

  function drawAnchorBeziers () {
    if (!anchorFormula || !anchorCard) {
      clearAnchorBeziers()
      return
    }
    var svg = ensureAnchorSvg()
    clearAnchorBeziers()
    var anchorBox = mathVisualBox(anchorFormula) || anchorFormula
    var a = anchorBox.getBoundingClientRect()
    var c = anchorCard.getBoundingClientRect()
    var x0 = a.right
    var y0 = a.top + a.height / 2
    var x1 = c.left
    var fade = visibleRatioOf(a) < 0.6 ? Math.max(0, visibleRatioOf(a) / 0.6) : 1
    var offsets = [-8, -3, 3, 8]
    var opacities = [0.70, 0.58, 0.46, 0.35]
    for (var i = 0; i < offsets.length; i++) {
      var y1 = c.top + c.height * 0.42 + offsets[i]
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      var c1x = x0 + (x1 - x0) * 0.45
      var c2x = x0 + (x1 - x0) * 0.55
      path.setAttribute('d', 'M ' + x0 + ' ' + y0 + ' C ' + c1x + ' ' + y0 + ', ' + c2x + ' ' + y1 + ', ' + x1 + ' ' + y1)
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', '#38bdf8')
      path.setAttribute('stroke-width', '1.2')
      path.setAttribute('stroke-linecap', 'round')
      path.setAttribute('stroke-dasharray', '2.5 3.5')
      path.setAttribute('stroke-dashoffset', '24')
      path.style.opacity = String(opacities[i] * fade)
      path.style.animation = 'menmen-bez 1.6s linear infinite'
      svg.appendChild(path)
    }
  }

  function drawDockBeziers () {
    if (!formulaDock || !dockTipBlock || !dockTipBlock.isConnected) return
    var glyph = mathVisualBox(dockTipBlock) || formulaGlyph(dockTipBlock) || dockTipBlock
    var glyphRect = glyph.getBoundingClientRect()
    var bubble = glyphRect
    if (hoverFrame && hoverFrame.style.display === 'block') {
      var frameRect = hoverFrame.getBoundingClientRect()
      var midY = glyphRect.top + glyphRect.height / 2
      if (midY >= frameRect.top && midY <= frameRect.bottom) bubble = frameRect
    }
    var dockBox = formulaDock.getBoundingClientRect()
    var math = formulaDock.querySelector('.menmen-formula-dock-math')
    var target = math && math.getBoundingClientRect().height > 8 ? math.getBoundingClientRect() : dockBox
    if (bubble.width < 2 || dockBox.width < 2) return
    var svg = ensureAnchorSvg()
    clearAnchorBeziers()
    var x0 = bubble.right
    var y0 = bubble.top + bubble.height / 2
    var x1 = dockBox.left
    var fade = visibleRatioOf(bubble) < 0.6 ? Math.max(0, visibleRatioOf(bubble) / 0.6) : 1
    var offsets = [-8, -3, 3, 8]
    var opacities = [0.70, 0.58, 0.46, 0.35]
    for (var i = 0; i < offsets.length; i++) {
      var y1 = target.top + target.height / 2 + offsets[i]
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      var c1x = x0 + (x1 - x0) * 0.45
      var c2x = x0 + (x1 - x0) * 0.55
      path.setAttribute('d', 'M ' + x0 + ' ' + y0 + ' C ' + c1x + ' ' + y0 + ', ' + c2x + ' ' + y1 + ', ' + x1 + ' ' + y1)
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', '#38bdf8')
      path.setAttribute('stroke-width', '1.2')
      path.setAttribute('stroke-linecap', 'round')
      path.setAttribute('stroke-dasharray', '2.5 3.5')
      path.setAttribute('stroke-dashoffset', '24')
      path.style.opacity = String(opacities[i] * fade)
      path.style.animation = 'menmen-bez 1.6s linear infinite'
      svg.appendChild(path)
    }
  }

  function hideAnchorCard (keepGeom) {
    anchorBusy = false
    if (anchorCard && anchorCard.parentNode) anchorCard.parentNode.removeChild(anchorCard)
    anchorCard = null
    clearAnchorBeziers()
    if (anchorSvg && anchorSvg.parentNode) anchorSvg.parentNode.removeChild(anchorSvg)
    anchorSvg = null
    if (!keepGeom) {
      geomHold = false
      anchorFormula = null
      postFormulaGeom(null, false)
    }
  }

  function showAnchorCard (hit, clientX, clientY) {
    hideFormulaTip()
    hideAnchorCard(false)
    var span = formulaSource(hit)
    var raw = formulaLatex(span)
    if (!raw) return
    var key = normTex(raw)
    var occ = formulaOccurrence(span, key)
    var mode = formulaDisplayMode(hit)
    var gloss = formulaGloss(span)
    anchorFormula = formulaHoverHost(hit) || hit
    geomHold = false
    var card = document.createElement('div')
    card.className = 'menmen-formula-anchor-card'
    card.style.cssText = 'position:fixed;z-index:90;width:280px;max-width:calc(100vw - 16px);padding:12px;border-radius:12px;background:rgba(255,255,255,0.78);color:#0f172a;border:1px solid rgba(255,255,255,0.55);box-shadow:0 10px 30px rgba(15,23,42,0.16);backdrop-filter:blur(12px);font-size:13px;line-height:1.4;'
    var meta = document.createElement('div')
    meta.style.cssText = 'font-size:12px;color:#475569;margin-bottom:6px;'
    meta.textContent = '第 ' + (occ + 1) + ' 次 · ' + (mode === 'display' ? '整行' : '行内')
    var pre = document.createElement('pre')
    pre.style.cssText = 'margin:0 0 10px;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace;font-size:12px;'
    pre.textContent = key
    var apply = document.createElement('button')
    apply.type = 'button'
    apply.textContent = '申请加入公式数据库'
    apply.style.cssText = 'display:block;width:100%;margin-bottom:6px;padding:6px 8px;border:0;border-radius:8px;background:#0f172a;color:#fff;cursor:pointer;'
    var open = document.createElement('button')
    open.type = 'button'
    open.textContent = '打开实证抽屉'
    open.style.cssText = 'display:block;width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;background:transparent;color:#0f172a;cursor:pointer;'
    var status = document.createElement('div')
    status.style.cssText = 'min-height:16px;margin-top:6px;font-size:12px;color:#0369a1;'
    apply.addEventListener('click', function (ev) {
      ev.preventDefault()
      ev.stopPropagation()
      if (anchorBusy) return
      anchorBusy = true
      status.textContent = '正在写入…'
      postToHost({
        type: 'menmen-formula-anchor-request',
        latexRaw: raw,
        displayMode: mode,
        contextGloss: gloss,
        occurrenceIndex: occ
      })
    })
    open.addEventListener('click', function (ev) {
      ev.preventDefault()
      ev.stopPropagation()
      geomHold = true
      var eq = anchorFormula && anchorFormula.getAttribute ? (anchorFormula.getAttribute('data-menmen-eq') || '') : ''
      postFormulaGeom(anchorFormula, true)
      postToHost({ type: 'menmen-formula-badge-click', equationId: eq })
      hideAnchorCard(true)
    })
    card.appendChild(meta)
    card.appendChild(pre)
    card.appendChild(apply)
    card.appendChild(open)
    card.appendChild(status)
    document.body.appendChild(card)
    var left = Math.max(8, Math.min(clientX + 12, window.innerWidth - 296))
    var top = Math.max(8, Math.min(clientY + 8, window.innerHeight - 180))
    card.style.left = left + 'px'
    card.style.top = top + 'px'
    anchorCard = card
    card._menmenStatus = status
    card._menmenApply = apply
    scheduleGeom()
  }

  function setAnchorStatus (text, ok) {
    if (!anchorCard || !anchorCard._menmenStatus) return
    anchorCard._menmenStatus.textContent = text
    anchorCard._menmenStatus.style.color = ok ? '#15803d' : '#b91c1c'
    anchorBusy = false
  }

  function ensureDockStyle () {
    if (document.getElementById('menmen-formula-dock-style')) return
    var style = document.createElement('style')
    style.id = 'menmen-formula-dock-style'
    style.textContent = [
      'body.menmen-formula-dock-open .ui-view-area{padding-right:var(--menmen-dock,38%);box-sizing:border-box;}',
      'body.menmen-formula-dock-open .ui-view-area .markdown-body{margin-left:auto!important;margin-right:auto!important;max-width:min(758px,100%)!important;}',
      'body.menmen-formula-dock-open.menmen-preview-wide .ui-view-area .markdown-body{max-width:100%!important;width:100%;}',
      '.menmen-formula-dock{position:fixed;top:0;right:0;bottom:0;width:var(--menmen-dock,38%);z-index:10100;display:flex!important;flex-direction:column!important;background:#fff;color:#0f172a;border-left:1px solid #e2e8f0;box-shadow:-8px 0 24px rgba(15,23,42,0.06);font-size:13px;line-height:1.45;}',
      '.night .menmen-formula-dock,body.night .menmen-formula-dock{background:#1f1f1f;color:#ededed;border-left-color:#3a3a3a;}',
      '.menmen-formula-dock-split{position:absolute;left:0;top:0;bottom:0;width:0.45rem;margin-left:-0.2rem;cursor:col-resize;z-index:2;}',
      '.menmen-formula-dock-split:hover{background:rgba(56,189,248,0.35);}',
      '.menmen-formula-dock-head,.menmen-formula-dock-foot{display:flex;align-items:center;gap:0.5rem;padding:0.7rem 0.9rem;border-bottom:1px solid #e2e8f0;flex:0 0 auto;flex-shrink:0;}',
      '.night .menmen-formula-dock-head,.night .menmen-formula-dock-foot,body.night .menmen-formula-dock-head,body.night .menmen-formula-dock-foot{border-color:#3a3a3a;}',
      '.menmen-formula-dock-foot{border-bottom:0;border-top:1px solid #e2e8f0;margin-top:auto;flex:0 0 auto!important;flex-shrink:0!important;background:inherit;}',
      '.menmen-formula-dock-title{font-weight:650;font-size:15px;flex:1;}',
      '.menmen-formula-dock-x{flex:none;border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:8px;padding:0.2rem 0.7rem;font-size:13px;line-height:1.4;cursor:pointer;}',
      '.night .menmen-formula-dock-x,body.night .menmen-formula-dock-x{background:#2a2a2a;color:#ededed;border-color:#475569;}',
      '.menmen-formula-dock-body{overflow-y:auto!important;padding:0.4rem 0.65rem 0.55rem;flex:1 1 auto!important;min-height:0!important;}',
      '.menmen-formula-dock-cover{display:inline-block;margin:0.2rem 0 0.6rem;padding:0.15rem 0.5rem;border-radius:999px;background:#f1f5f9;font-size:12px;}',
      '.night .menmen-formula-dock-cover,body.night .menmen-formula-dock-cover{background:#2a2a2a;}',
      '.menmen-formula-dock-math{text-align:center;padding:0.2rem 0 0.35rem;line-height:normal;overflow:visible;}',
      '.menmen-formula-dock-math span.mathjax{display:block;text-align:center;line-height:normal;overflow:visible;}',
      '.menmen-formula-dock-math .MathJax_Display{display:block;width:100%;margin:0.35em 0;text-align:center;line-height:normal;}',
      '.menmen-formula-dock-math .MathJax{line-height:0;}',
      '.menmen-formula-dock-sec{border-top:1px solid #e2e8f0;padding-top:0.28rem;margin-top:0.28rem;}',
      '.night .menmen-formula-dock-sec,body.night .menmen-formula-dock-sec{border-color:#3a3a3a;}',
      '.menmen-formula-dock-sec > button{width:100%;text-align:left;border:0;background:transparent;color:inherit;font-weight:650;cursor:pointer;padding:0.25rem 0;}',
      '.menmen-formula-dock-row{display:flex;gap:0.5rem;margin:0.3rem 0;align-items:center;}',
      '.menmen-formula-dock-k{width:5.5rem!important;flex:none!important;white-space:nowrap!important;color:#64748b;}',
      '.menmen-formula-dock-v{flex:1;min-width:0;padding:0.25rem 0.45rem;border-radius:6px;background:#f8fafc;word-break:break-word;}',
      '.night .menmen-formula-dock-v,body.night .menmen-formula-dock-v{background:#2a2a2a;}',
      '.menmen-formula-dock table{width:100%;border-collapse:collapse;font-size:12px;margin-top:0.35rem;}',
      '.menmen-formula-dock th,.menmen-formula-dock td{border-bottom:1px solid #e2e8f0;padding:0.3rem 0.25rem;text-align:left;vertical-align:top;}',
      '.night .menmen-formula-dock th,.night .menmen-formula-dock td,body.night .menmen-formula-dock th,body.night .menmen-formula-dock td{border-color:#3a3a3a;}',
      '.menmen-formula-dock-real{box-sizing:border-box;display:flex;flex-direction:column;border:1px solid #e2e8f0;border-radius:8px;padding:0.25rem 0.5rem;margin-top:0.35rem;max-height:5.6rem;overflow:hidden;}',
      '.menmen-formula-dock-real-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.5rem;height:1.5rem;}',
      '.menmen-formula-dock-real-status{font-weight:650;}',
      '.menmen-formula-dock-real.is-verified .menmen-formula-dock-real-status{color:#047857;}',
      '.menmen-formula-dock-real.is-counter .menmen-formula-dock-real-status{color:#b45309;}',
      '.menmen-formula-dock-real.is-open .menmen-formula-dock-real-status{color:#0369a1;}',
      '.menmen-formula-dock-real-head{display:flex;align-items:center;justify-content:space-between;gap:0.4rem;height:1.5rem;}',
      '.menmen-formula-dock-real-head .menmen-formula-dock-real-line{flex:1;min-width:0;}',
      '.menmen-formula-dock-real-locate{flex:none;border:0;background:transparent;cursor:pointer;color:#0369a1;padding:0;font-size:12px;white-space:nowrap;}',
      '.menmen-formula-dock-real.is-stencil .menmen-formula-dock-real-status{color:#2563eb;}',
      '.night .menmen-formula-dock-real,body.night .menmen-formula-dock-real{border-color:#3a3a3a;}',
      '.night .menmen-formula-dock-real.is-stencil .menmen-formula-dock-real-status,body.night .menmen-formula-dock-real.is-stencil .menmen-formula-dock-real-status{color:#60a5fa;}',
      '.night .menmen-formula-dock-real-locate,body.night .menmen-formula-dock-real-locate{color:#38bdf8;}',
      '.menmen-formula-dock-primary,.menmen-formula-dock-ghost{border-radius:8px;padding:0.35rem 0.7rem;cursor:pointer;flex:none;white-space:nowrap;}',
      '.menmen-formula-dock-row>button,.menmen-formula-dock-row button,.menmen-formula-dock-copy{flex:none!important;width:auto;min-width:max-content;white-space:nowrap!important;}',
      '.menmen-formula-dock-primary{border:0;background:#0f172a;color:#fff;}',
      '.menmen-formula-dock-ghost{border:1px solid #cbd5e1;background:transparent;color:inherit;}',
      '.menmen-formula-dock-ready{margin-left:auto;color:#64748b;font-size:12px;}',
      '.menmen-formula-dock-input,.menmen-formula-dock-cell-input,.menmen-formula-dock-select{width:100%;min-width:0!important;box-sizing:border-box;border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:6px;padding:0.28rem 0.45rem;font:inherit;}',
      '.menmen-formula-dock-row>.menmen-formula-dock-input{flex:1 1 0;width:auto;min-width:0!important;}',
      '.menmen-formula-dock-input:focus,.menmen-formula-dock-cell-input:focus,.menmen-formula-dock-select:focus{outline:none;border-color:#38bdf8;}',
      '.menmen-formula-dock-select{width:auto;border-radius:999px;padding:0.15rem 0.45rem;}',
      '.menmen-formula-dock-select.menmen-io-in{color:#0369a1;background:#e0f2fe;border-color:#bae6fd;}',
      '.menmen-formula-dock-select.menmen-io-out{color:#7e22ce;background:#f3e8ff;border-color:#e9d5ff;}',
      '.menmen-formula-dock-del{border:0;background:transparent;cursor:pointer;color:#64748b;font-size:16px;line-height:1;}',
      '.menmen-formula-dock-add{margin-top:0.45rem;border:1px dashed #cbd5e1;background:transparent;border-radius:8px;padding:0.3rem 0.6rem;cursor:pointer;color:inherit;}',
      '.night .menmen-formula-dock-input,.night .menmen-formula-dock-cell-input,.night .menmen-formula-dock-select,body.night .menmen-formula-dock-input,body.night .menmen-formula-dock-cell-input,body.night .menmen-formula-dock-select{background:#262626;border-color:#404040;color:#ededed;}',
      '.night .menmen-formula-dock-select.menmen-io-in,body.night .menmen-formula-dock-select.menmen-io-in{background:#0c4a6e;color:#e0f2fe;border-color:#075985;}',
      '.night .menmen-formula-dock-select.menmen-io-out,body.night .menmen-formula-dock-select.menmen-io-out{background:#3b0764;color:#f3e8ff;border-color:#6b21a8;}',
      '.menmen-ast{position:relative;margin-top:0.35rem;}',
      '.menmen-ast-bar{position:absolute;top:8px;right:8px;z-index:1;display:flex;gap:0.35rem;}',
      '.menmen-ast-tool{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:8px;padding:0.15rem 0.5rem;cursor:pointer;font-size:12px;white-space:nowrap;}',
      '.night .menmen-ast-tool,body.night .menmen-ast-tool{background:#262626;color:#ededed;border-color:#404040;}',
      '.menmen-ast-hold{height:240px;display:flex;align-items:center;justify-content:center;border:1px dashed #cbd5e1;border-radius:10px;color:#64748b;background:#f8fafc;}',
      '.menmen-ast-hold[hidden]{display:none;}',
      '.night .menmen-ast-hold,body.night .menmen-ast-hold{background:#171717;border-color:#404040;color:#cbd5e1;}',
      '.menmen-ast-modal{position:fixed;inset:0;z-index:10150;background:rgba(15,23,42,.45);}',
      '.menmen-ast-modal-card{position:fixed;left:3vw;top:4vh;width:min(960px,94vw);height:min(860px,92vh);min-width:min(420px,94vw);min-height:min(280px,80vh);display:flex;flex-direction:column;background:#fff;color:#0f172a;border-radius:12px;box-shadow:0 24px 60px rgba(15,23,42,.28);overflow:hidden;}',
      '.menmen-ast-modal-card.is-full{left:0!important;top:0!important;width:100vw!important;height:100vh!important;border-radius:0;}',
      '.night .menmen-ast-modal-card,body.night .menmen-ast-modal-card{background:#1f1f1f;color:#ededed;}',
      '.menmen-ast-modal-head{display:flex;align-items:center;gap:0.5rem;padding:0.7rem 0.9rem;border-bottom:1px solid #e2e8f0;flex:none;cursor:move;user-select:none;touch-action:none;}',
      '.menmen-ast-modal-head .menmen-ast-tool{cursor:pointer;touch-action:auto;}',
      '.night .menmen-ast-modal-head,body.night .menmen-ast-modal-head{border-color:#3a3a3a;}',
      '.menmen-ast-modal-title{flex:1;font-weight:650;}',
      '.menmen-ast-modal-stage{flex:1;min-height:0;display:flex;flex-direction:column;padding:0.4rem 0.8rem 0.2rem;}',
      '.menmen-ast-modal-stage .menmen-ast-svg{flex:1 1 auto;width:100%;height:100%;min-height:0;background:transparent;border:0;}',
      '.menmen-ast-modal-card>.menmen-ast-edit{flex:none;margin:0 0.8rem;}',
      '.menmen-ast-modal-card>.menmen-ast-flow{flex:none;margin:0.35rem 0.8rem 0.75rem;max-height:5.2rem;overflow:auto;}',
      '.menmen-ast-resize{position:absolute;z-index:3;touch-action:none;}',
      '.menmen-ast-resize.e{top:36px;right:0;width:8px;bottom:14px;cursor:ew-resize;}',
      '.menmen-ast-resize.s{left:12px;right:14px;bottom:0;height:8px;cursor:ns-resize;}',
      '.menmen-ast-resize.se{right:0;bottom:0;width:16px;height:16px;cursor:nwse-resize;background:linear-gradient(135deg,transparent 50%,#94a3b8 50%,#94a3b8 62%,transparent 62%);}',
      '.menmen-ast-modal-card.is-full .menmen-ast-resize{display:none;}',
      '.night .menmen-ast-modal-stage .menmen-ast-svg,body.night .menmen-ast-modal-stage .menmen-ast-svg{background:transparent;}',
      '.menmen-ast-svg{width:100%;height:240px;display:block;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;touch-action:none;user-select:none;}',
      '.night .menmen-ast-svg,body.night .menmen-ast-svg{background:#171717;border-color:#404040;}',
      '.menmen-ast-svg.is-reset .menmen-ast-node{transition:transform .25s ease;}',
      '.menmen-ast-edge{fill:none;stroke:#94a3b8;stroke-width:1.5;opacity:.85;}',
      '.menmen-ast-edge-then{stroke:#16a34a;}',
      '.menmen-ast-edge-else{stroke:#94a3b8;}',
      '.menmen-ast-edgelabel{font-size:9px;font-weight:650;pointer-events:none;}',
      '.menmen-ast-edgelabel.then{fill:#15803d;}',
      '.menmen-ast-edgelabel.else{fill:#64748b;}',
      '.menmen-ast-loopback{fill:none;stroke:#9333ea;stroke-width:1.6;stroke-dasharray:4 3;animation:menmen-dash .7s linear infinite;}',
      '@keyframes menmen-dash{to{stroke-dashoffset:-14;}}',
      '.menmen-ast-flag{border:0;border-radius:999px;padding:0.15rem 0.5rem;font-size:11px;font-weight:650;background:#f3e8ff;color:#6b21a8;white-space:nowrap;}',
      '.menmen-ast-flag.is-branch{background:#fef3c7;color:#92400e;}',
      '.menmen-ast-node{cursor:grab;}',
      '.menmen-ast-op circle,.menmen-ast-op rect{fill:#e0f2fe;stroke:#0284c7;stroke-width:1.5;}',
      '.menmen-ast-leaf circle,.menmen-ast-leaf rect{fill:#f1f5f9;stroke:#64748b;stroke-width:1.5;}',
      '.menmen-ast-out circle,.menmen-ast-out rect{fill:#f3e8ff;stroke:#7e22ce;stroke-width:1.5;}',
      '.menmen-ast-conditional polygon{fill:#fef3c7;stroke:#d97706;stroke-width:2;}',
      '.menmen-ast-conditional text{fill:#78350f;}',
      '.night .menmen-ast-conditional polygon,body.night .menmen-ast-conditional polygon{fill:#78350f;stroke:#f59e0b;}',
      '.night .menmen-ast-conditional text,body.night .menmen-ast-conditional text{fill:#fef3c7;}',
      '.menmen-ast-tool.is-branch{border-color:#d97706;background:#fffbeb;color:#92400e;}',
      '.night .menmen-ast-tool.is-branch,body.night .menmen-ast-tool.is-branch{background:#451a03;color:#fef3c7;border-color:#d97706;}',
      '.menmen-ast-loop circle,.menmen-ast-loop rect{fill:#f3e8ff;stroke:#9333ea;stroke-width:1.6;}',
      '.menmen-ast-join circle,.menmen-ast-join rect{fill:#fff;stroke:#d97706;stroke-width:1.5;}',
      '.menmen-ast-loop text{font-size:9px;}',
      '.menmen-ast-node text{font-size:11px;font-weight:700;text-anchor:middle;dominant-baseline:central;}',
      '.menmen-ast-op text{fill:#0369a1;}',
      '.menmen-ast-leaf text{fill:#334155;font-weight:600;}',
      '.menmen-ast-out text{fill:#6b21a8;}',
      '.night .menmen-ast-op circle,.night .menmen-ast-op rect,body.night .menmen-ast-op circle,body.night .menmen-ast-op rect{fill:#0c4a6e;stroke:#38bdf8;}',
      '.night .menmen-ast-leaf circle,.night .menmen-ast-leaf rect,body.night .menmen-ast-leaf circle,body.night .menmen-ast-leaf rect{fill:#262626;stroke:#94a3b8;}',
      '.night .menmen-ast-out circle,.night .menmen-ast-out rect,body.night .menmen-ast-out circle,body.night .menmen-ast-out rect{fill:#3b0764;stroke:#c084fc;}',
      '.night .menmen-ast-op text,body.night .menmen-ast-op text{fill:#e0f2fe;}',
      '.night .menmen-ast-leaf text,body.night .menmen-ast-leaf text{fill:#ededed;}',
      '.night .menmen-ast-out text,body.night .menmen-ast-out text{fill:#f3e8ff;}',
      '.menmen-ast-node.is-selected circle,.menmen-ast-node.is-selected polygon,.menmen-ast-node.is-selected rect{stroke:#f59e0b;stroke-width:2.5;}',
      '.menmen-ast-edit{display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center;margin-top:0.45rem;}',
      '.menmen-ast-edit[hidden]{display:none;}',
      '.menmen-ast-edit input,.menmen-ast-edit select{width:auto;min-width:4.5rem;max-width:10rem;border:1px solid #cbd5e1;border-radius:6px;padding:0.2rem 0.4rem;background:#fff;color:#0f172a;font:inherit;}',
      '.menmen-ast-edit button{flex:none;white-space:nowrap;}',
      '.menmen-ast-impl,.menmen-ast-opform textarea{flex:1 1 100%;min-width:0;min-height:2.4rem;border:1px solid #cbd5e1;border-radius:6px;padding:0.3rem 0.45rem;font:inherit;resize:vertical;background:#fff;color:#0f172a;}',
      '.menmen-ast-opform{display:flex;flex-wrap:wrap;gap:0.35rem;width:100%;align-items:center;}',
      '.menmen-ast-opform[hidden],.menmen-ast-impl[hidden]{display:none;}',
      '.menmen-ast-warn{margin:0 0.9rem 0.55rem;padding:0.4rem 0.65rem;border-radius:8px;background:#fff7ed;color:#9a3412;font-size:12px;line-height:1.45;}',
      '.menmen-ast-warn[hidden]{display:none;}',
      '.night .menmen-ast-edit input,.night .menmen-ast-edit select,.night .menmen-ast-impl,.night .menmen-ast-opform textarea,body.night .menmen-ast-edit input,body.night .menmen-ast-edit select,body.night .menmen-ast-impl,body.night .menmen-ast-opform textarea{background:#262626;border-color:#404040;color:#ededed;}',
      '.night .menmen-ast-warn,body.night .menmen-ast-warn{background:#431407;color:#fdba74;}',
      '.menmen-ast-perm{margin-top:0.35rem;color:#b45309;font-size:12px;}',
      '.menmen-ast-perm[hidden]{display:none;}',
      '.night .menmen-ast-perm,body.night .menmen-ast-perm{color:#fdba74;}',
      '.menmen-ast-opcard{display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center;padding:0.35rem 0.55rem;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;}',
      '.menmen-ast-opcard.is-missing{background:#fff7ed;border-color:#fdba74;color:#9a3412;}',
      '.menmen-ast-spec{flex:none;white-space:nowrap;border:1px solid #fdba74;background:#fff;color:#9a3412;border-radius:999px;padding:0.1rem 0.55rem;cursor:pointer;font-size:12px;}',
      '.menmen-ast-spec:disabled{opacity:.6;cursor:default;}',
      '.night .menmen-ast-opcard,body.night .menmen-ast-opcard{background:#262626;border-color:#404040;}',
      '.menmen-ast-flow{padding:0.45rem 0.55rem;border-radius:8px;background:#f0f9ff;color:#0c4a6e;line-height:1.55;word-break:break-word;}',
      '.night .menmen-ast-flow,body.night .menmen-ast-flow{background:#0c4a6e;color:#e0f2fe;}',
      '@media (max-width:720px){body.menmen-formula-dock-open .ui-view-area{padding-right:0;}.menmen-formula-dock{width:100%;}}'
    ].join('')
    document.head.appendChild(style)
  }

  function closeFormulaDock () {
    var astModal = document.getElementById('menmen-ast-modal')
    if (astModal && astModal.parentNode) astModal.parentNode.removeChild(astModal)
    dockTipBlock = null
    clearAnchorBeziers()
    hideFormulaTip(true)
    document.body.classList.remove('menmen-formula-dock-open')
    if (formulaDock && formulaDock.parentNode) formulaDock.parentNode.removeChild(formulaDock)
    formulaDock = null
    dockRequest = null
    refreshOpenAst = null
    postToHost({ type: 'menmen-formula-dock-close' })
  }

  function dockEl (tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }

  function looksLikeLatex (text) {
    var s = String(text || '').trim()
    if (!s || s === '—' || s === '{ }') return true
    if (/\\[A-Za-z]/.test(s)) return true
    if (s.indexOf('=') !== -1 && (/\\/.test(s) || /sin|cdot/.test(s) || s.length > 40)) return true
    return false
  }

  function nearbyHeading (node) {
    if (!node) return ''
    var root = previewRoot() || document.body
    if (!root) return ''
    var heads = root.querySelectorAll('h1, h2, h3, h4')
    var best = ''
    for (var i = 0; i < heads.length; i++) {
      var head = heads[i]
      if (head.contains && head.contains(node)) continue
      var pos = head.compareDocumentPosition(node)
      if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) continue
      var text = plainMathText(head)
      if (!text || looksLikeLatex(text)) continue
      best = text
    }
    return best.slice(0, 80)
  }

  function suggestFnModelName (node) {
    var root = previewRoot() || (typeof document !== 'undefined' ? document.body : null)
    var text = root ? (root.innerText || root.textContent || '') : ''
    var named = /计算图核名称\s*[：:]\s*`([^`]+)`/.exec(text)
    if (named && named[1]) return named[1].trim()
    var model = /"schema"\s*:\s*"fn-model"[\s\S]{0,240}?"name"\s*:\s*"([^"]+)"/.exec(text)
    if (model && model[1]) return model[1].trim()
    return ''
  }

  var GREEK_CHAR = {
    'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'ϵ': 'epsilon',
    'θ': 'theta', 'ϑ': 'theta', 'λ': 'lambda', 'μ': 'mu', 'π': 'pi', 'σ': 'sigma', 'τ': 'tau',
    'φ': 'phi', 'ϕ': 'phi', 'ω': 'omega',
    'Δ': 'delta', 'Σ': 'sigma', 'Π': 'pi', 'Φ': 'phi', 'Ω': 'omega', 'Θ': 'theta'
  }

  function symbolKey (symbol) {
    var raw = String(symbol || '').trim()
    if (GREEK_CHAR[raw]) return GREEK_CHAR[raw]
    var name = raw.replace(/^\\+/, '')
    if (GREEK_CHAR[name]) return GREEK_CHAR[name]
    var greek = {
      alpha: 'alpha', beta: 'beta', gamma: 'gamma', delta: 'delta', epsilon: 'epsilon',
      theta: 'theta', lambda: 'lambda', mu: 'mu', pi: 'pi', sigma: 'sigma', tau: 'tau',
      phi: 'phi', varphi: 'phi', omega: 'omega'
    }
    if (greek[name]) return greek[name]
    var key = name.replace(/[^A-Za-z0-9_]/g, '').toLowerCase()
    if (key) return key
    if (raw) return 'g' + raw.charCodeAt(0).toString(16)
    return ''
  }

  function parseLatexSymbols (latex) {
    var src = String(latex || '')
      .replace(/^\$\$?|^\\\[|^\\\(/, '')
      .replace(/\$\$?$|\\\]$|\\\)$/, '')
      .trim()
    var eq = src.indexOf('=')
    var lhs = eq === -1 ? '' : src.slice(0, eq)
    var rhs = eq === -1 ? src : src.slice(eq + 1)
    var skip = { sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, log: 1, ln: 1, exp: 1, lim: 1, cdot: 1, times: 1, left: 1, right: 1, frac: 1, sqrt: 1, sum: 1, int: 1, prod: 1, text: 1, mathrm: 1, mathbf: 1 }
    var tokenRe = /\\[A-Za-z]+|sin|cos|tan|cot|sec|csc|log|ln|exp|lim|[A-Za-z]|[\u0370-\u03FF]/g
    function idents (text) {
      var found = []
      var seenToken = {}
      var match
      tokenRe.lastIndex = 0
      while ((match = tokenRe.exec(text))) {
        var token = match[0]
        var plain = token.replace(/^\\/, '')
        if (skip[plain] || skip[token]) continue
        if (seenToken[token]) continue
        seenToken[token] = 1
        found.push(token)
      }
      return found
    }
    var call = lhs.match(/(\\[A-Za-z]+|[A-Za-z]|[\u0370-\u03FF])(?=\s*\()/)
    var bare = lhs.match(/(\\[A-Za-z]+|[A-Za-z]|[\u0370-\u03FF])/)
    var outToken = call ? call[1] : (bare ? bare[1] : '')
    var rows = []
    var seen = {}
    function push (direction, token) {
      var key = symbolKey(token)
      if (!token || !key || seen[key]) return
      seen[key] = 1
      rows.push({ direction: direction, mathSymbol: token, paramName: key, meaning: '' })
    }
    if (outToken && !skip[outToken.replace(/^\\/, '')]) push('OUT', outToken)
    idents(rhs).forEach(function (token) { push('IN', token) })
    return rows
  }

  var AST_FUNCS = {
    sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, log: 1, ln: 1, exp: 1, sqrt: 1, abs: 1,
    laplacian: 1, gradient: 1, divergence: 1, curl: 1, partial_derivative: 1, d_dt: 1,
    set_union: 1, set_intersect: 1, set_diff: 1, power_set: 1
  }
  var ELEMENTARY_OPS = { sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, log: 1, ln: 1, exp: 1, sqrt: 1, abs: 1 }
  var ADVANCED_OPS = {
    laplacian: 1, gradient: 1, divergence: 1, curl: 1, partial_derivative: 1, d_dt: 1,
    set_union: 1, set_intersect: 1, set_diff: 1, power_set: 1
  }
  var AST_META = {
    sin: { glyph: '∿', title: '三角核 (sin)' },
    cos: { glyph: '∿', title: '三角核 (cos)' },
    tan: { glyph: '∿', title: '三角核 (tan)' },
    cot: { glyph: '∿', title: '三角核 (cot)' },
    exp: { glyph: 'exp', title: '指数 (exp)' },
    ln: { glyph: 'ln', title: '自然对数 (ln)' },
    log: { glyph: 'log', title: '对数 (log)' },
    sqrt: { glyph: '√', title: '开方 (sqrt)' },
    abs: { glyph: '|x|', title: '绝对值 (abs)' },
    '*': { glyph: '✖', title: '乘法 (*)' },
    '/': { glyph: '÷', title: '除法 (/)' },
    '+': { glyph: '✚', title: '加法 (+)' },
    '-': { glyph: '−', title: '减法 (-)' },
    neg: { glyph: '−', title: '取负 (-)' },
    laplacian: { glyph: '∇²', title: '拉普拉斯 (∇²)' },
    gradient: { glyph: '∇', title: '梯度 (∇)' },
    divergence: { glyph: '∇·', title: '散度 (∇·)' },
    curl: { glyph: '∇×', title: '旋度 (∇×)' },
    partial_derivative: { glyph: '∂', title: '偏导数 (∂)' },
    d_dt: { glyph: '∂/∂t', title: '时间导数 (∂/∂t)' },
    set_union: { glyph: '∪', title: '集合并 (∪)' },
    set_intersect: { glyph: '∩', title: '集合交 (∩)' },
    set_diff: { glyph: '∖', title: '集合差 (∖)' },
    power_set: { glyph: 'P', title: '幂集' },
    eq: { glyph: '=', title: '等式' },
    sum: { glyph: 'Σ', title: '求和循环 (Σ)' },
    prod: { glyph: 'Π', title: '连乘循环 (Π)' },
    branch: { glyph: '⑂', title: '条件分支' },
    pow: { glyph: '^', title: '乘方' }
  }
  var REL_GLYPH = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '!=': '≠', '==': '=', '~=': '≈', 'in': '∈', 'notin': '∉' }
  var operatorImpl = {}
  var refreshOpenAst = null
  function isBuiltinOp (op) {
    return op === '+' || op === '-' || op === '*' || op === '/' || op === 'neg' || op === 'eq' || op === '='
  }
  function isStructuralOp (op) {
    return op === 'sum' || op === 'prod' || op === 'branch' || op === 'cases' || op === 'and' || op === 'phi' || op === 'pow' || isRelOp(op)
  }
  function isRelOp (op) {
    return op === '>=' || op === '<=' || op === '>' || op === '<' || op === '!=' || op === '==' || op === '~=' || op === 'in' || op === 'notin'
  }
  function serverOpCode (op) {
    if (op === '+') return 'add'
    if (op === '-') return 'sub'
    if (op === '*') return 'mul'
    if (op === '/') return 'div'
    if (op === 'neg') return 'neg'
    return op || ''
  }
  function rememberOperatorImpl (list) {
    if (!Array.isArray(list)) return
    var alias = { mul: '*', add: '+', sub: '-', div: '/', neg: 'neg' }
    list.forEach(function (item) {
      if (!item || typeof item !== 'object' || !item.op) return
      var key = String(item.op)
      var treeOp = alias[key] || key
      var elementary = item.category === 'ELEMENTARY' || ELEMENTARY_OPS[treeOp]
      if (!elementary && (item.builtin === 1 || item.builtin === true || item.builtin === '1' || item.status === 'BUILTIN')) {
        operatorImpl['builtin:' + treeOp] = '1'
      }
      if (item.status) operatorImpl['status:' + treeOp] = String(item.status)
      if (item.specArticleId != null && item.specArticleId !== '') operatorImpl['spec:' + treeOp] = String(item.specArticleId)
      if (typeof item.impl === 'string' && item.impl.trim()) operatorImpl[treeOp] = item.impl.trim()
    })
  }
  function implText (op) {
    return operatorImpl[op] || ''
  }
  function opNeedsImpl (op) {
    if (!op || isStructuralOp(op)) return false
    if (isBuiltinOp(op)) return false
    var status = operatorImpl['status:' + op]
    if (status === 'IMPLEMENTED') return false
    if (ELEMENTARY_OPS[op]) return !implText(op)
    if (status === 'BUILTIN' || operatorImpl['builtin:' + op]) return false
    if (status === 'UNIMPLEMENTED' || ADVANCED_OPS[op]) return true
    return !implText(op)
  }

  function unquoteMathText (s) {
    var t = String(s || '')
    if (t.length >= 2 && t.charAt(0) === "'" && t.charAt(t.length - 1) === "'") return t.slice(1, -1)
    return t
  }

  /** 线性名字里的 _ / ^ 只表示 TeX 脚本。算子本名（partial_derivative 等）不拆。 */
  function scriptParts (label) {
    var raw = unquoteMathText(label)
    if (!raw || AST_FUNCS[raw] || (raw.indexOf('_') < 0 && raw.indexOf('^') < 0)) return null
    var i = 0
    var base = ''
    while (i < raw.length && raw.charAt(i) !== '_' && raw.charAt(i) !== '^') base += raw.charAt(i++)
    if (!base || i >= raw.length || !/^\\?[A-Za-z][A-Za-z0-9]*$/.test(base)) return null
    var sub = ''
    var sup = ''
    while (i < raw.length) {
      var mark = raw.charAt(i)
      if (mark !== '_' && mark !== '^') return null
      i++
      var body = ''
      if (raw.charAt(i) === '{') {
        var depth = 1
        i++
        while (i < raw.length && depth) {
          var ch = raw.charAt(i++)
          if (ch === '{') depth++
          else if (ch === '}') depth--
          if (depth) body += ch
        }
      } else {
        while (i < raw.length && raw.charAt(i) !== '_' && raw.charAt(i) !== '^') body += raw.charAt(i++)
      }
      body = unquoteMathText(body)
      if (!body) return null
      if (mark === '_') sub = body
      else sup = body
    }
    if (!sub && !sup) return null
    return { base: base, sub: sub, sup: sup }
  }

  function paintScriptLabel (textEl, label) {
    if (!textEl) return
    while (textEl.firstChild) textEl.removeChild(textEl.firstChild)
    var parts = scriptParts(label)
    if (!parts) {
      textEl.textContent = label == null ? '' : String(label)
      return
    }
    function tspan (cls, value, dy) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', 'tspan')
      if (cls) {
        el.setAttribute('class', cls)
        el.setAttribute('font-size', '8')
      }
      if (dy) el.setAttribute('dy', dy)
      el.textContent = value
      return el
    }
    textEl.appendChild(tspan('', parts.base, parts.sub && !parts.sup ? '-0.35em' : parts.sup && !parts.sub ? '0.25em' : '0'))
    if (parts.sub) textEl.appendChild(tspan('menmen-ast-sub', parts.sub, '0.7em'))
    if (parts.sup) textEl.appendChild(tspan('menmen-ast-sup', parts.sup, parts.sub ? '-1.15em' : '-0.85em'))
  }

  function astDisplay (token) {
    var raw = String(token || '').replace(/^\u0001/, '')
    var named = {
      '\\omega': 'ω', '\\phi': 'ϕ', '\\varphi': 'ϕ', '\\theta': 'θ', '\\alpha': 'α', '\\beta': 'β',
      '\\gamma': 'γ', '\\delta': 'δ', '\\lambda': 'λ', '\\mu': 'μ', '\\pi': 'π', '\\sigma': 'σ', '\\tau': 'τ'
    }
    if (named[raw]) return named[raw]
    if (GREEK_CHAR[raw]) return raw
    var name = raw.replace(/^\\/, '')
    if (named['\\' + name]) return named['\\' + name]
    var glyph = {
      alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', epsilonSymbol: 'ε', varepsilon: 'ε',
      zeta: 'ζ', eta: 'η', theta: 'θ', thetaSymbol: 'ϑ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
      lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', Pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
      phi: 'φ', phiSymbol: 'ϕ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
      Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
      ExponentialE: 'e', ImaginaryUnit: 'i', Infinity: '∞', PositiveInfinity: '∞', NegativeInfinity: '−∞'
    }
    if (glyph[name]) return glyph[name]
    if (glyph[raw]) return glyph[raw]
    return name || '?'
  }

  function rewriteCalculus (src) {
    return String(src)
      .replace(/\\frac\{\s*\\partial\s+([^{}]+)\}\{\s*\\partial\s*([^{}]+)\s*\}/g, function (_, num, den) {
        var axis = String(den).replace(/\\/g, '').trim()
        var op = axis === 't' ? 'd_dt' : 'partial_derivative'
        return ' \u0001' + op + '(' + String(num).trim() + ') '
      })
      .replace(/\\partial_\{t\}|\\partial_t/g, ' \u0001d_dt ')
      .replace(/\\partial/g, ' \u0001partial_derivative ')
      .replace(/\\nabla\s*\^\s*\{?\s*2\s*\}?/g, ' \u0001laplacian ')
      .replace(/\\nabla\s*\\cdot/g, ' \u0001divergence ')
      .replace(/\\nabla\s*\\times/g, ' \u0001curl ')
      .replace(/\\nabla/g, ' \u0001gradient ')
      .replace(/\\triangle/g, ' \u0001laplacian ')
  }

  function stripTexDelimiters (latex) {
    return String(latex || '')
      .replace(/^\$\$?|^\\\[|^\\\(/, '')
      .replace(/\$\$?$|\\\]$|\\\)$/, '')
  }

  function stripTexNoise (src) {
    return String(src || '')
      .replace(/\\left|\\right/g, '')
      .replace(/\\[,;!]/g, ' ')
      .replace(/\\cdot|\\times|·|⋅/g, '*')
  }

  function rewriteFrac (src) {
    var s = String(src || '')
    var guard = 0
    while (guard++ < 12) {
      var next = s.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))')
      if (next === s) break
      s = next
    }
    return s
  }

  function rewriteRelations (src) {
    return String(src)
      .replace(/≥/g, ' >= ')
      .replace(/≤/g, ' <= ')
      .replace(/≠/g, ' != ')
      .replace(/\\geq|\\geqslant|\\ge(?![A-Za-z])/g, ' >= ')
      .replace(/\\leq|\\leqslant|\\le(?![A-Za-z])/g, ' <= ')
      .replace(/\\neq|\\ne(?![A-Za-z])/g, ' != ')
      .replace(/\\approx/g, ' ~= ')
      .replace(/\\notin/g, ' \u0002notin ')
      .replace(/\\in(?![A-Za-z])/g, ' \u0002in ')
      .replace(/\\gt(?![A-Za-z])/g, ' > ')
      .replace(/\\lt(?![A-Za-z])/g, ' < ')
  }

  function rewriteSums (src) {
    return String(src).replace(/\\(sum|prod)\s*(?:_\s*\{([^{}]*)\}|_\s*([A-Za-z]))?\s*(?:\^\s*\{([^{}]*)\}|\^\s*([A-Za-z0-9]+))?/g, function (_, kind, subBr, subBare, supBr, supBare) {
      var sub = String(subBr || subBare || '').replace(/\s+/g, '')
      var hi = String(supBr || supBare || 'n').replace(/\s+/g, '')
      var v = 'i'
      var lo = '1'
      var bound = /^([A-Za-z])=(.+)$/.exec(sub)
      if (bound) {
        v = bound[1]
        lo = bound[2]
      } else if (sub) v = sub
      return ' ' + (kind === 'prod' ? 'prod' : 'sum') + 'loop[' + v + ',' + lo + ',' + hi + '] '
    })
  }

  function protectDots (src) {
    return String(src).replace(/\\dot\s*\{([A-Za-z])\}/g, ' \u0001dot($1) ')
  }

  function prepAstSource (latex) {
    return protectDots(rewriteRelations(rewriteSums(rewriteCalculus(rewriteFrac(stripTexNoise(stripTexDelimiters(latex)))))))
  }

  function readAstBrace (s, i) {
    if (s.charAt(i) !== '{') return null
    var depth = 0
    var body = ''
    for (var k = i; k < s.length; k++) {
      var ch = s.charAt(k)
      if (ch === '{') {
        if (depth > 0) body += ch
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0) return { body: body, end: k + 1 }
        body += ch
      } else if (depth > 0) body += ch
    }
    return null
  }

  function flattenAtomText (body) {
    var s = String(body || '')
    var guard = 0
    while (guard++ < 6) {
      var next = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1')
      if (next === s) break
      s = next
    }
    return s.replace(/\\([A-Za-z]+)/g, '$1').replace(/[^\p{L}\p{N}_+\-]/gu, '')
  }

  function skipAstSpace (s, i) {
    while (i < s.length && /\s/.test(s.charAt(i))) i++
    return i
  }

  function readAstSubscript (s, i) {
    i = skipAstSpace(s, i)
    if (s.charAt(i) !== '_') return null
    var j = skipAstSpace(s, i + 1)
    if (s.charAt(j) === '{') {
      var grp = readAstBrace(s, j)
      if (!grp) return null
      return { text: flattenAtomText(grp.body), end: grp.end }
    }
    if (/[A-Za-z0-9]/.test(s.charAt(j))) return { text: s.charAt(j), end: j + 1 }
    return null
  }

  function tokenizeAst (src) {
    var s = String(src || '')
    var out = []
    var i = 0
    var ROMAN = /^\\(text|mathrm|mathbf|mathit|operatorname)/
    function pushIdent (name, asFunc) {
      if (!name) return
      out.push(asFunc ? '\u0001' + name : name)
    }
    while (i < s.length) {
      var c = s.charAt(i)
      if (/\s/.test(c)) { i++; continue }
      var rest = s.slice(i)
      if (c === '\u0001' || c === '\u0002') {
        var marked = /^[\u0001\u0002][A-Za-z_][A-Za-z0-9_]*/.exec(rest)
        if (marked) {
          out.push(c === '\u0001' ? marked[0] : marked[0].slice(1))
          i += marked[0].length
          continue
        }
      }
      var frozen = /^(?:CASES\d+|(?:sum|prod)loop\[[^\]]+\])/.exec(rest)
      if (frozen) { out.push(frozen[0]); i += frozen[0].length; continue }
      var rel = /^(?:>=|<=|!=|==|~=)/.exec(rest)
      if (rel) { out.push(rel[0]); i += rel[0].length; continue }
      var num = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest)
      if (num) { out.push(num[0]); i += num[0].length; continue }
      var roman = ROMAN.exec(rest)
      if (roman) {
        var at = skipAstSpace(s, i + roman[0].length)
        var grp = readAstBrace(s, at)
        if (grp) {
          var name = flattenAtomText(grp.body)
          var sub = readAstSubscript(s, grp.end)
          if (sub) name += '_' + sub.text
          var base = name.split('_')[0]
          pushIdent(name, roman[1] === 'operatorname' || !!AST_FUNCS[base])
          i = sub ? sub.end : grp.end
          continue
        }
      }
      if (c === '\\' && s.charAt(i + 1) === '\\') { out.push('\\\\'); i += 2; continue }
      if (c === '\\') {
        var mac = /^\\([A-Za-z]+)/.exec(rest)
        if (mac) {
          var subMac = readAstSubscript(s, i + mac[0].length)
          var macName = subMac ? mac[1] + '_' + subMac.text : mac[1]
          if (subMac || AST_FUNCS[mac[1]]) pushIdent(macName, !!AST_FUNCS[mac[1]])
          else out.push('\\' + mac[1])
          i = subMac ? subMac.end : i + mac[0].length
          continue
        }
      }
      if (/[A-Za-z]/.test(c)) {
        var subLetter = readAstSubscript(s, i + 1)
        if (subLetter) {
          pushIdent(c + '_' + subLetter.text, !!AST_FUNCS[c])
          i = subLetter.end
          continue
        }
        out.push(c)
        i++
        continue
      }
      if ('{}[]|&^\\+-*/()=<>,_'.indexOf(c) >= 0) { out.push(c); i++; continue }
      out.push('UNK:' + c)
      i++
    }
    return out
  }

  function isLoopTok (t) {
    return !!t && /^(?:sum|prod)loop\[/.test(t)
  }

  function isCaseTok (t) {
    return !!t && /^CASES\d+$/.test(t)
  }

  function insertImplicit (toks, equationLhs) {
    var out = []
    function plainName (t) { return String(t || '').replace(/^\u0001/, '').replace(/^\\/, '') }
    function isFunc (t) {
      if (!t) return false
      if (String(t).charAt(0) === '\u0001') return true
      var name = plainName(t)
      return !!(AST_FUNCS[name] || AST_FUNCS[name.split('_')[0]])
    }
    function parenEnd (open) {
      var depth = 0
      var comma = false
      for (var j = open; j < toks.length; j++) {
        if (toks[j] === '(') depth++
        else if (toks[j] === ')') {
          depth--
          if (depth === 0) return { comma: comma, end: j }
        } else if (toks[j] === ',' && depth === 1) comma = true
      }
      return { comma: false, end: -1 }
    }
    function isCallee (prev, i) {
      if (toks[i] !== '(' || !prev || !/^[A-Za-z_]/.test(plainName(prev))) return false
      if (isFunc(prev)) return true
      var meta = parenEnd(i)
      if (meta.comma) return true
      if (meta.end >= 0 && toks[meta.end + 1] === '=' && out.length === 1 && out.indexOf('=') < 0) return true
      if (equationLhs && out.length === 1 && out.indexOf('=') < 0) return true
      return false
    }
    function canLeft (t) {
      return t && t !== '+' && t !== '-' && t !== '*' && t !== '/' && t !== '(' && t !== '{' && t !== '^' && t !== ',' && t !== '|' && t !== '=' && !isRelOp(t) && !isFunc(t) && !isLoopTok(t) && !isCaseTok(t)
    }
    function canRight (t) {
      return t && t !== '+' && t !== '-' && t !== '*' && t !== '/' && t !== ')' && t !== '}' && t !== ']' && t !== ',' && t !== '^' && t !== '|' && t !== '=' && !isRelOp(t)
    }
    for (var i = 0; i < toks.length; i++) {
      var prevTok = out.length ? out[out.length - 1] : ''
      if (!(toks[i] === '(' && isCallee(prevTok, i)) && out.length && canLeft(prevTok) && canRight(toks[i])) out.push('*')
      out.push(toks[i])
    }
    return out
  }

  function astLeaf (token) {
    var raw = String(token || '').replace(/^\u0001/, '')
    return { kind: 'leaf', op: '', label: astDisplay(raw), token: raw, children: [] }
  }

  function astOp (op, children, label) {
    return { kind: 'op', op: op, label: label || astDisplay(op), children: children }
  }

  function makeConditional (cond, thenNode, elseNode) {
    var node = {
      kind: 'conditional',
      op: 'branch',
      label: 'IF (' + infixAst(cond) + ')',
      badge: 'COND',
      conditionNode: cond,
      thenBranch: thenNode,
      elseBranch: elseNode,
      children: [cond, thenNode, elseNode]
    }
    return node
  }

  function makeLoop (meta, body) {
    var bounds = (meta.lo || '1') + '..' + (meta.hi || 'n')
    var mark = meta.op === 'prod' ? 'Π' : 'Σ'
    return {
      kind: 'loop',
      op: meta.op === 'prod' ? 'prod' : 'sum',
      label: '⟳ ' + mark + '(' + (meta.v || 'i') + '=' + bounds + ')',
      badge: 'LOOP',
      loopVar: meta.v || 'i',
      loopBounds: bounds,
      children: [body || astLeaf('?')]
    }
  }

  function parseLoopMeta (tok) {
    var m = /^(sum|prod)loop\[([^,\]]*),([^,\]]*),([^\]]*)\]$/.exec(tok)
    if (!m) return { op: 'sum', v: 'i', lo: '1', hi: 'n' }
    return { op: m[1] === 'prod' ? 'prod' : 'sum', v: m[2] || 'i', lo: m[3] || '1', hi: m[4] || 'n' }
  }

  function parseAstTokens (tokens, caseNodes) {
    var i = 0
    function peek () { return tokens[i] }
    function eat () { return tokens[i++] }
    function parseRel () {
      var node = parseExpr()
      if (!node) return null
      var chain = []
      while (isRelOp(peek()) || peek() === '=') {
        var op = eat()
        var right = parseExpr()
        if (!right) return null
        chain.push(astOp(op === '=' ? 'eq' : op, [node, right], REL_GLYPH[op] || '='))
        node = right
      }
      if (!chain.length) return node
      if (chain.length === 1) return chain[0]
      return astOp('and', chain, '∧')
    }
    function parseExpr () {
      var node = parseTerm()
      if (!node) return null
      while (peek() === '+' || peek() === '-') {
        var op = eat()
        var right = parseTerm()
        if (!right) return null
        node = astOp(op, [node, right], op)
      }
      return node
    }
    function parseTerm () {
      var node = parseFactor()
      if (!node) return null
      while (peek() === '*' || peek() === '/') {
        var op = eat()
        var right = parseFactor()
        if (!right) return null
        node = astOp(op, [node, right], op)
      }
      return node
    }
    function parseFactor () {
      var node = parseAtom()
      if (!node) return null
      if (peek() === '^') {
        eat()
        var exp = peek() === '{' ? parseAtom() : parseFactor()
        if (!exp) exp = astLeaf('?')
        return astOp('pow', [node, exp], '^')
      }
      return node
    }
    function parseAtom () {
      var tok = peek()
      if (tok == null) return null
      if (tok === '+' || tok === '-') {
        var sign = eat()
        var inner = parseFactor()
        if (!inner) return null
        if (sign === '+') return inner
        return astOp('neg', [inner], '-')
      }
      if (tok === '(' || tok === '{') {
        var close = tok === '(' ? ')' : '}'
        eat()
        var grouped = parseRel()
        if (peek() === close) eat()
        return grouped
      }
      if (tok === '|') {
        eat()
        var absBody = parseRel()
        if (peek() === '|') eat()
        var absNode = astOp('abs', [absBody || astLeaf('?')], 'abs')
        absNode.call = true
        return absNode
      }
      if (isCaseTok(tok)) {
        eat()
        var idx = Number(String(tok).replace('CASES', ''))
        return (caseNodes && caseNodes[idx]) || astLeaf('?')
      }
      if (isLoopTok(tok)) {
        eat()
        var body = parseTerm()
        return makeLoop(parseLoopMeta(tok), body || astLeaf('?'))
      }
      var rawTok = String(tok)
      var plain = rawTok.replace(/^\u0001/, '').replace(/^\\/, '')
      if (rawTok.indexOf('UNK:') === 0) {
        eat()
        var unknown = astLeaf(rawTok.slice(4))
        unknown.unknown = true
        return unknown
      }
      var baseName = plain.split('_')[0]
      var funcTok = rawTok.charAt(0) === '\u0001' || !!AST_FUNCS[plain] || !!AST_FUNCS[baseName]
      var nextTok = tokens[i + 1]
      var juxtaposed = funcTok && nextTok && nextTok !== '(' && nextTok !== '*' && nextTok !== '/' && nextTok !== '+' && nextTok !== '-' && nextTok !== '=' && nextTok !== '^' && nextTok !== ',' && nextTok !== ')' && !isRelOp(nextTok)
      var callee = /^[A-Za-z_]/.test(plain) && (nextTok === '(' || juxtaposed)
      if (callee) {
        eat()
        var args = []
        if (peek() === '(') {
          eat()
          if (peek() !== ')') {
            args.push(parseRel() || astLeaf('?'))
            while (peek() === ',') {
              eat()
              args.push(parseRel() || astLeaf('?'))
            }
          }
          if (peek() === ')') eat()
        } else if (funcTok) {
          args.push(parseFactor() || astLeaf('?'))
        }
        if (!args.length) args.push(astLeaf('?'))
        var call = astOp(plain, args, plain)
        call.call = true
        return call
      }
      eat()
      if (tok === ')' || tok === '*' || tok === '/' || tok === '=' || tok === '^' || tok === ',' || isRelOp(tok)) return null
      return astLeaf(tok)
    }
    var node = parseRel()
    if (!node || i < tokens.length) return null
    return node
  }

  function fallbackExpr (latex) {
    var rows = parseLatexSymbols(latex).filter(function (row) { return row.direction !== 'OUT' })
    if (!rows.length) return astLeaf('?')
    var node = astLeaf(rows[0].mathSymbol)
    for (var i = 1; i < rows.length; i++) node = astOp('*', [node, astLeaf(rows[i].mathSymbol)], '*')
    return node
  }

  function walkAst (node, fn, seen) {
    if (!node) return
    if (!seen) seen = []
    if (seen.indexOf(node) >= 0) return
    seen.push(node)
    fn(node)
    ;(node.children || []).forEach(function (child) { walkAst(child, fn, seen) })
  }

  function labelExtent (label) {
    var parts = scriptParts(label)
    var base = parts ? parts.base : String(label == null ? '' : label)
    var sub = parts ? parts.sub : ''
    var sup = parts ? parts.sup : ''
    function widthOf (text, size) {
      var w = 0
      var s = String(text || '')
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i)
        if (c <= 32) w += size * 0.34
        else if (c > 255) w += size
        else w += size * 0.62
      }
      return w
    }
    return {
      width: widthOf(base, 11) + widthOf(sub, 8) + widthOf(sup, 8),
      height: 12 + (sub ? 8 : 0) + (sup ? 7 : 0)
    }
  }

  function readLabelExtent (label) {
    if (typeof document === 'undefined' || !document.body || typeof document.createElementNS !== 'function') return null
    var probe = null
    try {
      probe = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      probe.setAttribute('aria-hidden', 'true')
      probe.style.cssText = 'position:absolute;left:-9999px;top:0;width:420px;height:80px;overflow:visible;opacity:0;pointer-events:none'
      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      g.setAttribute('class', 'menmen-ast-node')
      var text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
      text.setAttribute('font-size', '11')
      text.setAttribute('font-weight', '700')
      text.setAttribute('text-anchor', 'middle')
      text.setAttribute('dominant-baseline', 'central')
      paintScriptLabel(text, label)
      g.appendChild(text)
      probe.appendChild(g)
      document.body.appendChild(probe)
      if (typeof text.getBBox !== 'function') return null
      var box = text.getBBox()
      if (!box || !(box.width > 0)) return null
      return { width: box.width, height: box.height }
    } catch (err) {
      return null
    } finally {
      if (probe && probe.parentNode) probe.parentNode.removeChild(probe)
    }
  }

  function measureLabelBox (label, minR) {
    var ext = readLabelExtent(label) || labelExtent(label)
    var min = minR || 16
    var text = String(label == null ? '' : label)
    var rad = Math.max(min, Math.ceil(Math.hypot(ext.width / 2, ext.height / 2) + 3))
    if (!/\s/.test(text) && rad <= Math.max(34, min)) return { r: rad, hw: rad }
    return { r: Math.max(15, Math.ceil(ext.height / 2) + 8), hw: Math.ceil(ext.width / 2) + 14 }
  }

  function assignNodeRadii (root) {
    var cache = {}
    walkAst(root, function (node) {
      if (!node) return
      if (node.kind === 'conditional') {
        node.r = 26
        node.hw = Math.max(46, Math.min(100, (String(node.label || '').length * 4.6) + 18))
        return
      }
      var minR = node.kind === 'loop' ? 22 : 16
      var key = minR + '\n' + String(node.label == null ? '' : node.label)
      if (cache[key] == null) cache[key] = measureLabelBox(node.label, minR)
      node.r = cache[key].r
      node.hw = cache[key].hw
    })
  }

  function layoutAst (root) {
    assignNodeRadii(root)
    function halfW (node) {
      if (node.kind === 'conditional') return node.hw || Math.max(46, Math.min(100, (String(node.label || '').length * 4.6) + 18))
      return node.hw || node.r || 16
    }
    function measure (node, depth) {
      node.depth = depth
      var selfW = Math.max(68, halfW(node) * 2 + 16)
      if (!node.children || !node.children.length) {
        node.span = selfW
        return selfW
      }
      var sum = 0
      node.children.forEach(function (child) { sum += measure(child, depth + 1) })
      node.span = Math.max(selfW, sum)
      return node.span
    }
    measure(root, 0)
    var width = Math.max(300, root.span + 40)
    function place (node, x0, x1, y) {
      node.homeX = (x0 + x1) / 2
      node.homeY = y
      node.x = node.homeX
      node.y = node.homeY
      var kids = node.children || []
      if (!kids.length) return
      var maxChildR = 0
      kids.forEach(function (child) {
        var childR = child.kind === 'conditional' ? 26 : (child.r || 16)
        if (childR > maxChildR) maxChildR = childR
      })
      var parentR = node.kind === 'conditional' ? 26 : (node.r || 16)
      var childY = y + parentR + maxChildR + 20
      var cursor = x0
      kids.forEach(function (child) {
        var slice = (x1 - x0) * (child.span / node.span)
        place(child, cursor, cursor + slice, childY)
        cursor += slice
      })
    }
    place(root, 20, width - 20, Math.max(26, (root.r || 16) + 12))
    var height = 48
    walkAst(root, function (node) {
      var bottom = node.y + (node.kind === 'conditional' ? 26 : (node.r || 16)) + 18
      if (bottom > height) height = bottom
    })
    root._width = width
    root._height = height
  }

  function splitEquation (src) {
    var s = String(src || '')
    var depth = 0
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i)
      if (ch === '{') depth++
      else if (ch === '}') depth = Math.max(0, depth - 1)
      else if (ch === '=' && depth === 0) {
        var prev = s.charAt(i - 1)
        var next = s.charAt(i + 1)
        if (prev === '>' || prev === '<' || prev === '!' || prev === '~' || next === '=') continue
        return { lhs: s.slice(0, i), rhs: s.slice(i + 1) }
      }
    }
    return { lhs: '', rhs: s }
  }

  function parsePiece (src) {
    var caseNodes = []
    var stashed = String(src || '').replace(/\\begin\{cases\}[\s\S]*?\\end\{cases\}/g, function (block) {
      var id = caseNodes.length
      caseNodes.push(buildCaseNode(block))
      return ' CASES' + id + ' '
    })
    return parseAstTokens(insertImplicit(tokenizeAst(prepAstSource(stashed))), caseNodes)
  }

  function cleanCaseText (text) {
    return String(text || '')
      .replace(/^(?:if|when|for|otherwise|else)\s+/i, '')
      .replace(/,\s*$/, '')
      .trim()
  }

  function splitCaseRow (row) {
    row = String(row || '').trim()
    if (!row) return null
    if (row.indexOf('&') >= 0) {
      var parts = row.split('&')
      return { expr: cleanCaseText(parts[0]), cond: cleanCaseText(parts.slice(1).join(' ')) }
    }
    var keyed = /^(.*?)(?:\\text\s*\{\s*(?:if|when|for|otherwise)\s*\}|\\qquad|\\quad|\bif\b|\bwhen\b|\bfor\b|\s{2,})\s*(.*)$/i.exec(row)
    if (keyed) {
      var cond = cleanCaseText(keyed[2])
      if (!cond || /^(?:otherwise|else)$/i.test(cond)) return { expr: cleanCaseText(keyed[1]), cond: 'else' }
      return { expr: cleanCaseText(keyed[1]), cond: cond }
    }
    return { expr: cleanCaseText(row), cond: 'else' }
  }

  function caseArms (block) {
    var m = /\\begin\{cases\}([\s\S]*?)\\end\{cases\}/.exec(block)
    var body = m ? m[1] : String(block || '')
    var arms = []
    body.split(/\\\\/).forEach(function (row) {
      var arm = splitCaseRow(row)
      if (arm && (arm.expr || arm.cond)) arms.push(arm)
    })
    return arms
  }

  function buildCaseNode (block) {
    var arms = caseArms(block)
    if (!arms.length) return astLeaf('?')
    function armExpr (arm) { return parsePiece(arm.expr) || astLeaf(arm.expr || '?') }
    function armCond (arm) {
      if (!arm || !arm.cond || arm.cond === 'else') return null
      return parsePiece(arm.cond) || astLeaf(arm.cond)
    }
    if (arms.length === 1 && !armCond(arms[0])) return armExpr(arms[0])
    var branches = arms.map(function (arm) {
      var expr = armExpr(arm)
      var cond = armCond(arm)
      var label = cond ? infixAst(cond) : (arm.cond || 'else')
      return {
        kind: 'op',
        op: 'branch',
        label: label,
        conditionNode: cond,
        children: [expr]
      }
    })
    return {
      kind: 'piecewise',
      op: 'cases',
      label: 'cases',
      branches: arms.map(function (arm, index) {
        return { expr: arm.expr, condition: branches[index].label }
      }),
      children: branches
    }
  }

  function subscriptParts (label) {
    return stateParts(label)
  }

  function stateParts (label) {
    var text = String(label || '')
    var dot = /^dot\(([A-Za-z])\)$/.exec(text)
    if (dot) return { base: dot[1], idx: 'dot' }
    var call = /^([A-Za-z])\(([tkni](?:[+\-]\d+)?)\)$/.exec(text)
    if (call) return { base: call[1], idx: call[2] }
    var braced = /^([A-Za-z]+)_\{([^{}]+)\}$/.exec(text)
    if (braced) return { base: braced[1], idx: braced[2] }
    var plain = /^([A-Za-z])_([A-Za-z0-9+\-]+)$/.exec(text)
    if (plain) return { base: plain[1], idx: plain[2] }
    if (/^[A-Za-z]$/.test(text)) return { base: text, idx: '' }
    return null
  }

  function isEarlierState (current, previous) {
    if (!current || !previous || current.base !== previous.base) return false
    if (current.idx === 'dot') return previous.idx === ''
    if (!current.idx || !previous.idx) return false
    return previous.idx === current.idx + '-1' || current.idx === previous.idx + '+1'
  }

  function markFeedback (root) {
    var nodes = []
    walkAst(root, function (node) { nodes.push(node) })
    var outPart = root && root.kind === 'out' ? stateParts(root.label) : null
    if (!outPart || outPart.idx === '') return
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] === root) continue
      var part = stateParts(nodes[i].label)
      if (!isEarlierState(outPart, part)) continue
      root.feedbackToId = nodes[i].id
      root.badge = 'FEEDBACK'
      return
    }
  }

  function astHasPiecewise (node) {
    var found = false
    walkAst(node, function (n) {
      if (n && (n.kind === 'piecewise' || n.op === 'cases')) found = true
    })
    return found
  }

  function applyControlBackbone (root, flow) {
    if (!root || !Array.isArray(flow) || !flow.length) return root
    var hasLoop = false
    walkAst(root, function (node) {
      if (node.kind === 'loop') hasLoop = true
    })
    var expr = (root.children || [])[0]
    if (!expr) return root
    var loopBadge = null
    flow.forEach(function (item) {
      if (item && item.kind === 'loop' && !loopBadge) loopBadge = item
    })
    if (loopBadge && !hasLoop) {
      expr = makeLoop({ op: 'sum', v: 'i', lo: '1', hi: 'n' }, expr)
      expr.label = loopBadge.label || expr.label
    }
    root.children = [expr]
    return root
  }

  function buildFormulaAst (latex, controlFlow) {
    var split = splitEquation(stripTexDelimiters(latex))
    var lhs = prepAstSource(split.lhs)
    var rhsExpr = parsePiece(split.rhs) || fallbackExpr(latex)
    if (rhsExpr && rhsExpr.kind === 'conditional') {
      rhsExpr = { kind: 'join', op: 'phi', label: 'φ', badge: 'COND', children: [rhsExpr] }
    }
    var lhsExpr = parseAstTokens(insertImplicit(tokenizeAst(lhs), true))
    var outName = lhsExpr ? infixAst(lhsExpr) : 'y'
    if (!outName || outName === '(' || outName === '?') outName = 'y'
    var lhsIsDefn = lhsExpr && lhsExpr.kind === 'op' && lhsExpr.op !== '*' && lhsExpr.op !== '/' && lhsExpr.op !== 'pow' && lhsExpr.op !== '+' && lhsExpr.op !== '-' && lhsExpr.op !== 'neg'
    var expr = lhsIsDefn ? astOp('eq', [lhsExpr, rhsExpr], '=') : rhsExpr
    var root = { kind: 'out', op: 'out', label: outName, token: outName, children: [expr] }
    applyControlBackbone(root, controlFlow)
    var seq = 0
    walkAst(root, function (node) { node.id = 'n' + (seq++) })
    markFeedback(root)
    layoutAst(root)
    if (root.feedbackToId) root._width = (root._width || 320) + 88
    return root
  }

  function predicateFromLabel (label) {
    var text = String(label || '').trim()
    var wrapped = /^IF\s*[（(]\s*([\s\S]*?)\s*[）)]\s*$/i.exec(text)
    if (wrapped && wrapped[1].trim()) return wrapped[1].trim()
    return text.replace(/^IF\s*/i, '').trim()
  }

  function opPrecedence (op) {
    if (op === '+' || op === '-') return 1
    if (op === '*' || op === '/') return 2
    if (op === 'pow' || op === '^') return 3
    return 4
  }

  function wrapByPrec (text, childOp, parentOp) {
    if (opPrecedence(childOp) < opPrecedence(parentOp)) return '(' + text + ')'
    return text
  }

  function relGlyph (node) {
    if (!node) return ''
    if (REL_GLYPH[node.op]) return REL_GLYPH[node.op]
    if (/^[<>≤≥≠≈]$/.test(node.op || '')) return node.op
    return ''
  }

  function tightAtom (text) {
    return !!text && !/[\s+\-*/^=<>≤≥≠≈∧∨]/.test(text)
  }

  function chainRel (node) {
    var kids = (node && node.children) || []
    if (!node || node.op !== 'and' || kids.length < 2) return ''
    var bits = []
    for (var i = 0; i < kids.length; i++) {
      var glyph = relGlyph(kids[i])
      var pair = kids[i].children || []
      if (!glyph || pair.length < 2) return ''
      var left = infixAst(pair[0])
      var right = infixAst(pair[1])
      if (!left || !right) return ''
      if (i === 0) bits.push(left)
      else if (bits[bits.length - 1] !== left) return ''
      bits.push(glyph, right)
    }
    return bits.join(' ')
  }

  function infixAst (node) {
    if (!node || node.kind === 'leaf') return node ? node.label : '?'
    if (node.kind === 'out') return infixAst((node.children || [])[0])
    if (node.kind === 'piecewise') {
      return (node.children || []).map(function (branch) {
        var body = infixAst((branch.children || [])[0])
        var cond = branch.label && branch.label !== 'else' ? branch.label : ''
        return cond ? body + ' if ' + cond : body
      }).join('; ')
    }
    if (node.kind === 'conditional') {
      return 'cond ? (' + infixAst(node.thenBranch || (node.children || [])[1]) + ') : (' + infixAst(node.elseBranch || (node.children || [])[2]) + ')'
    }
    if (node.kind === 'loop') return (node.op === 'prod' ? 'Π' : 'Σ') + '(' + infixAst((node.children || [])[0]) + ')'
    if (node.kind === 'join') return infixAst((node.children || [])[0])
    if (node.op === 'pow') {
      var base = infixAst(node.children[0])
      var exp = infixAst(node.children[1])
      if (exp === '2') return base + '²'
      if (exp === '3') return base + '³'
      return base + '^' + exp
    }
    if (node.op === 'eq' || node.op === '=') return infixAst(node.children[0]) + ' = ' + infixAst(node.children[1])
    if (relGlyph(node) && node.children && node.children.length >= 2) return infixAst(node.children[0]) + ' ' + relGlyph(node) + ' ' + infixAst(node.children[1])
    if (node.op === '*' || node.op === '/') return (node.children || []).map(function (child) {
      return wrapByPrec(infixAst(child), child && child.op, node.op)
    }).join(node.op === '*' ? '·' : '/')
    if (node.op === '+' || node.op === '-') {
      var text = infixAst(node.children[0])
      for (var i = 1; i < node.children.length; i++) text += ' ' + node.op + ' ' + infixAst(node.children[i])
      return text
    }
    if (node.op === 'neg') return '-' + infixAst(node.children[0])
    if (node.op === 'abs' && node.children && node.children[0]) return '|' + infixAst(node.children[0]) + '|'
    if (node.op === 'sqrt' && node.children && node.children[0]) {
      var inner = infixAst(node.children[0])
      return tightAtom(inner) ? '√' + inner : '√(' + inner + ')'
    }
    if (node.op === 'and' || node.op === 'or') {
      var chained = node.op === 'and' ? chainRel(node) : ''
      if (chained) return chained
      var glue = node.op === 'and' ? ' ∧ ' : ' ∨ '
      return (node.children || []).map(function (child) { return infixAst(child) }).join(glue)
    }
    if (node.children && node.children.length) return node.label + '(' + node.children.map(infixAst).join(', ') + ')'
    return node.label || '?'
  }

  function conditionText (node) {
    var label = String(node && node.label || '').trim()
    if (/^IF\s*[（(]/i.test(label)) {
      var pred = predicateFromLabel(label)
      if (pred) return pred
    }
    return infixAst(node && (node.conditionNode || (node.children || [])[0]))
  }

  function deriveAstFlow (root) {
    var ops = []
    var used = {}
    function temp (base) {
      used[base] = (used[base] || 0) + 1
      return used[base] === 1 ? base : base + used[base]
    }
    function fnBase (op) {
      if (op === 'sin') return 's'
      if (op === 'cos') return 'c'
      if (op === 'tan') return 'tn'
      if (op === 'ln') return 'ln'
      if (op === 'log') return 'lg'
      if (op === 'exp') return 'e'
      if (op === 'sqrt') return 'r'
      return 'f'
    }
    function note (op, sample) {
      var hit = null
      for (var i = 0; i < ops.length; i++) if (ops[i].op === op) hit = ops[i]
      if (!hit) {
        var meta = AST_META[op] || { glyph: '·', title: op }
        hit = { op: op, glyph: meta.glyph, title: meta.title, count: 0, samples: [], impl: implText(op), missing: opNeedsImpl(op) }
        ops.push(hit)
      }
      hit.count += 1
      if (sample) hit.samples.push(sample)
    }
    function side (node) {
      if (!node) return '?'
      if (node.kind === 'leaf') return node.label
      if (AST_FUNCS[node.op]) return node.label
      return infixAst(node)
    }
    function sampleOf (node) {
      if (node.op === '*' && node.children && node.children.length > 1) return side(node.children[0]) + ' · ' + side(node.children[1])
      if (node.op === '/' && node.children && node.children.length > 1) return side(node.children[0]) + ' / ' + side(node.children[1])
      if ((node.op === '+' || node.op === '-') && node.children && node.children[1]) return node.op + ' ' + side(node.children[1])
      return ''
    }
    function lower (node) {
      if (!node || node.kind === 'leaf') return { expr: node ? node.label : '?', steps: [] }
      if (node.kind === 'out') {
        var inner = lower(node.children[0])
        if (node.children[0] && node.children[0].op === 'eq') {
          if (node.feedbackToId && inner.steps.length) inner.steps[inner.steps.length - 1] += ' (时序反馈环路)'
          return inner
        }
        var line = node.label + ' = ' + inner.expr
        if (node.feedbackToId) line += ' (时序反馈环路)'
        return { expr: node.label, steps: inner.steps.concat([line]) }
      }
      if (node.op === 'eq' && node.children && node.children[0] && node.children[0].call) {
        var defined = lower(node.children[1])
        var lhsText = infixAst(node.children[0])
        return { expr: lhsText + ' = ' + defined.expr, steps: defined.steps.concat([lhsText + ' = ' + defined.expr]) }
      }
      if (node.kind === 'piecewise') {
        var pwSteps = []
        ;(node.children || []).forEach(function (branch) {
          var body = lower((branch.children || [])[0])
          pwSteps = pwSteps.concat(body.steps)
          pwSteps.push('case ' + (branch.label || 'else') + ': ' + body.expr)
        })
        return { expr: infixAst(node), steps: pwSteps }
      }
      var kids = (node.children || []).map(lower)
      if (node.kind === 'join') return kids[0] || { expr: 'φ', steps: [] }
      if (node.kind === 'conditional') {
        var condLabel = conditionText(node)
        note('branch', condLabel)
        var csteps = []
        kids.forEach(function (kid) { csteps = csteps.concat(kid.steps) })
        var condName = temp('cond')
        csteps.push(condName + ' = (' + condLabel + ')')
        return {
          expr: condName + ' ? (' + infixAst(node.thenBranch || node.children[1]) + ') : (' + infixAst(node.elseBranch || node.children[2]) + ')',
          steps: csteps
        }
      }
      if (node.kind === 'loop') {
        note(node.op, (node.loopVar || 'i') + '=' + (node.loopBounds || '1..n'))
        var body = kids[0] || { expr: 'term', steps: [] }
        var acc = temp('acc')
        var loopSteps = [acc + ' = ' + (node.op === 'prod' ? '1' : '0')].concat(body.steps)
        loopSteps.push('for ' + (node.loopVar || 'i') + ' in ' + (node.loopBounds || '1..n') + ': ' + acc + (node.op === 'prod' ? ' *=' : ' +=') + ' ' + body.expr)
        return { expr: acc, steps: loopSteps }
      }
      if (node.op === 'pow' || isRelOp(node.op)) {
        var folded = []
        kids.forEach(function (kid) { folded = folded.concat(kid.steps) })
        return { expr: infixAst(node), steps: folded }
      }
      if (node.op === 'eq') {
        var lhsNode = node.children && node.children[0]
        var rhsNode = node.children && node.children[1]
        var lhsCall = lhsNode && lhsNode.call
        var eqSteps = []
        if (lhsCall) {
          var onlyRhs = lower(rhsNode)
          eqSteps = onlyRhs.steps.concat([infixAst(lhsNode) + ' = ' + onlyRhs.expr])
          return { expr: infixAst(lhsNode) + ' = ' + onlyRhs.expr, steps: eqSteps }
        }
        kids.forEach(function (kid) { eqSteps = eqSteps.concat(kid.steps) })
        var left = infixAst(node.children[0])
        var right = infixAst(node.children[1])
        eqSteps.push(left + ' = ' + right)
        return { expr: left + ' = ' + right, steps: eqSteps }
      }
      if (node.call && !AST_FUNCS[node.op]) {
        var callSteps = []
        kids.forEach(function (kid) { callSteps = callSteps.concat(kid.steps) })
        return { expr: node.label + '(' + kids.map(function (kid) { return kid.expr }).join(', ') + ')', steps: callSteps }
      }
      if (AST_FUNCS[node.op]) {
        note(node.op, null)
        var arg = kids[0] || { expr: '?', steps: [] }
        var steps = arg.steps.slice()
        var argExpr = arg.expr
        var child = node.children[0]
        if (child && child.kind !== 'leaf' && /[·+\-]/.test(arg.expr)) {
          var theta = temp('θ')
          steps.push(theta + ' = ' + arg.expr)
          argExpr = theta
        }
        var name = temp(fnBase(node.op))
        steps.push(name + ' = ' + node.label + '(' + argExpr + ')')
        return { expr: name, steps: steps }
      }
      note(node.op, sampleOf(node))
      var steps2 = []
      kids.forEach(function (kid) { steps2 = steps2.concat(kid.steps) })
      var astKids = node.children || []
      var expr = kids.length ? kids[0].expr : node.label
      if (node.op === '*' || node.op === '/') {
        expr = kids.map(function (kid, index) {
          return wrapByPrec(kid.expr, astKids[index] && astKids[index].op, node.op)
        }).join(node.op === '*' ? '·' : '/')
      }
      else if (node.op === '+' || node.op === '-') {
        expr = kids[0].expr
        for (var i = 1; i < kids.length; i++) expr += ' ' + node.op + ' ' + kids[i].expr
      } else if (node.op === 'neg') expr = '-' + (kids[0] ? kids[0].expr : '?')
      return { expr: expr, steps: steps2 }
    }
    var lowered = lower(root)
    var rank = { sin: 0, cos: 1, tan: 2, '*': 10, '/': 11, '+': 12, '-': 13, neg: 14 }
    ops.sort(function (a, b) {
      return (rank[a.op] == null ? 30 : rank[a.op]) - (rank[b.op] == null ? 30 : rank[b.op])
    })
    return { steps: lowered.steps, ops: ops, flowLine: lowered.steps.join('  ──➔  ') }
  }

  function formulaCanEdit () {
    try {
      if (new URLSearchParams(window.location.search).get('canEdit') === '1') return true
    } catch (err) { /* ignore */ }
    var html = document.documentElement
    if (html && html.classList.contains('menmen-can-edit') && !html.classList.contains('menmen-readonly')) return true
    if (document.body && document.body.classList.contains('menmen-can-edit') && !document.body.classList.contains('menmen-readonly')) return true
    return false
  }

  function serializeAst (node, seen) {
    if (!node) return null
    if (!seen) seen = []
    if (seen.indexOf(node) >= 0) return { id: node.id, kind: 'leaf', label: '…', children: [] }
    seen.push(node)
    return {
      id: node.id,
      kind: node.kind,
      op: node.op || '',
      label: node.label,
      badge: node.badge || '',
      loopVar: node.loopVar || '',
      loopBounds: node.loopBounds || '',
      feedbackToId: node.feedbackToId || '',
      x: node.x,
      y: node.y,
      homeX: node.homeX,
      homeY: node.homeY,
      impl: node.kind === 'op' ? (node.impl || implText(node.op) || '') : '',
      children: (node.children || []).map(function (child) { return serializeAst(child, seen) })
    }
  }

  function hydrateAst (data) {
    var node = {
      id: data.id,
      kind: data.kind || 'leaf',
      op: data.op || '',
      label: data.label || '?',
      token: data.label || '?',
      x: typeof data.x === 'number' ? data.x : 40,
      y: typeof data.y === 'number' ? data.y : 40,
      homeX: typeof data.homeX === 'number' ? data.homeX : (typeof data.x === 'number' ? data.x : 40),
      homeY: typeof data.homeY === 'number' ? data.homeY : (typeof data.y === 'number' ? data.y : 40),
      impl: typeof data.impl === 'string' ? data.impl : '',
      badge: data.badge || '',
      loopVar: data.loopVar || '',
      loopBounds: data.loopBounds || '',
      feedbackToId: data.feedbackToId || '',
      children: Array.isArray(data.children) ? data.children.map(hydrateAst) : []
    }
    if (node.kind === 'conditional') {
      node.conditionNode = node.children[0] || null
      node.thenBranch = node.children[1] || null
      node.elseBranch = node.children[2] || null
    }
    if (node.kind === 'op' && node.op && node.impl.trim()) operatorImpl[node.op] = node.impl.trim()
    return node
  }

  function measureAstBox (root) {
    var maxX = 320
    var maxY = 240
    var byId = {}
    walkAst(root, function (node) {
      if (node.id) byId[node.id] = node
      var reachX = node.x + (node.kind === 'conditional' ? 120 : 48)
      var reachY = node.y + (node.kind === 'conditional' ? 120 : 48)
      if (reachX > maxX) maxX = reachX
      if (reachY > maxY) maxY = reachY
    })
    walkAst(root, function (node) {
      if (!node.feedbackToId) return
      var target = byId[node.feedbackToId]
      var reach = Math.max(node.x, target ? target.x : 0) + 70
      if (reach + 32 > maxX) maxX = reach + 32
    })
    root._width = maxX
    root._height = maxY
  }

  function mathJsonToAst (expr) {
    function head (node) { return node && Object.prototype.toString.call(node) === '[object Array]' ? node[0] : null }
    function unwrap (node) {
      if (head(node) === 'Delimiter') return unwrap(node[1])
      if (head(node) === 'Sequence') {
        var rest = node.slice(1).filter(function (part) { return part !== ',' })
        if (rest.length === 1) return unwrap(rest[0])
      }
      return node
    }
    var fn = { Sin: 'sin', Cos: 'cos', Tan: 'tan', Cot: 'cot', Ln: 'ln', Log: 'log', Exp: 'exp', Sqrt: 'sqrt', Abs: 'abs' }
    function scriptExpr (node) {
      if (typeof node === 'number') return String(node)
      if (typeof node === 'string') {
        var bare = unquoteMathText(node)
        return fn[bare] || bare
      }
      if (!node || !node.slice) return ''
      var op = head(node)
      var xs = []
      for (var i = 1; i < node.length; i++) if (node[i] !== ',') xs.push(node[i])
      if (op === 'Delimiter') return scriptExpr(unwrap(node[1]))
      if (op === 'Sequence') return xs.length === 1 ? scriptExpr(xs[0]) : xs.map(scriptExpr).filter(Boolean).join(',')
      if (op === 'Add') return xs.map(scriptExpr).filter(Boolean).join('+')
      if (op === 'Subtract' && xs.length >= 2) return scriptExpr(xs[0]) + '-' + scriptExpr(xs[1])
      if (op === 'Negate') return '-' + scriptExpr(xs[0])
      if (op === 'Multiply' || op === 'InvisibleOperator') return xs.map(scriptExpr).filter(Boolean).join('')
      if (op === 'Divide' && xs.length >= 2) return scriptExpr(xs[0]) + '/' + scriptExpr(xs[1])
      if (op === 'Power' && xs.length >= 2) return scriptExpr(xs[0]) + '^' + scriptExpr(xs[1])
      if (op === 'Subscript' && xs.length >= 2) {
        var base = scriptExpr(xs[0])
        var sub = scriptExpr(xs[1])
        return sub ? base + '_' + sub : base
      }
      return ''
    }
    function symbolName (node) {
      return scriptExpr(node)
    }
    function fold (op, nodes) {
      return nodes.reduce(function (acc, node) {
        return acc ? astOp(op, [acc, node], op) : node
      })
    }
    function convert (node) {
      var json = unwrap(node)
      if (typeof json === 'number') return astLeaf(String(json))
      if (typeof json === 'string') return astLeaf(symbolName(json))
      if (!json || !json.slice) return null
      var op = json[0]
      var xs = json.slice(1).map(unwrap)
      if (op === 'Number') return astLeaf(String(xs[0]).replace(/'/g, ''))
      if (op === 'Negate') return astOp('neg', [convert(xs[0])], '-')
      if (op === 'Add') return fold('+', xs.map(convert).filter(Boolean))
      if (op === 'Subtract') return astOp('-', [convert(xs[0]), convert(xs[1])].filter(Boolean), '-')
      if (op === 'Multiply' || op === 'InvisibleOperator') return fold('*', xs.map(convert).filter(Boolean))
      if (op === 'Divide') return astOp('/', [convert(xs[0]), convert(xs[1])].filter(Boolean), '/')
      if (op === 'Power') return astOp('pow', [convert(xs[0]), convert(xs[1])].filter(Boolean), '^')
      if (op === 'Abs') {
        var absNode = astOp('abs', [convert(xs[0])], 'abs')
        absNode.call = true
        return absNode
      }
      if (op === 'And' || op === 'Or') return astOp(op === 'And' ? 'and' : 'or', xs.map(convert).filter(Boolean), op === 'And' ? '∧' : '∨')
      if (op === 'Less' || op === 'LessEqual' || op === 'Greater' || op === 'GreaterEqual') {
        var rel = { Less: ['<', '<'], LessEqual: ['<=', '≤'], Greater: ['>', '>'], GreaterEqual: ['>=', '≥'] }[op]
        var parts = xs.map(convert).filter(Boolean)
        if (parts.length < 2) return parts[0] || null
        var chain = []
        for (var i = 0; i < parts.length - 1; i++) chain.push(astOp(rel[0], [parts[i], parts[i + 1]], rel[1]))
        return chain.length === 1 ? chain[0] : astOp('and', chain, '∧')
      }
      if (op === 'Equal' || op === 'Assign') {
        return astOp('eq', [convert(xs[0]), convert(xs[1])].filter(Boolean), '=')
      }
      if (op === 'Which' || op === 'Piecewise') {
        var branches = []
        var valueFirst = op === 'Piecewise'
        for (var b = 1; b < json.length; b += 2) {
          var left = convert(unwrap(json[b]))
          var right = convert(unwrap(json[b + 1]))
          var cond = valueFirst ? right : left
          var body = valueFirst ? left : right
          if (!body) continue
          branches.push({
            kind: 'op',
            op: 'branch',
            label: cond ? infixAst(cond) : 'else',
            children: [body],
            conditionNode: cond
          })
        }
        return { kind: 'piecewise', op: 'cases', label: 'cases', children: branches }
      }
      var name = op === 'Subscript' ? symbolName(json) : (op === 'Apply' ? symbolName(json[1]) : (fn[op] || symbolName(json)))
      var argExprs = op === 'Apply' ? json.slice(2) : (op === 'Subscript' ? [] : json.slice(1))
      if (name && argExprs.length) {
        var call = astOp(name, argExprs.map(convert).filter(Boolean), name)
        call.call = true
        return call
      }
      if (name) return astLeaf(name)
      return null
    }
    var json = unwrap(expr)
    if (head(json) === 'Equal' || head(json) === 'Assign') {
      var lhs = convert(json[1])
      var rhs = convert(json[json.length - 1])
      if (lhs) lhs.call = true
      return astOp('eq', [lhs, rhs].filter(Boolean), '=')
    }
    return convert(json)
  }

  function finishImportedAst (expr) {
    if (!expr) return null
    var root = { kind: 'out', op: 'out', label: 'y', token: 'y', children: [expr] }
    if (expr.op === 'eq' && expr.children && expr.children[0]) root.label = infixAst(expr.children[0]) || expr.children[0].label || 'y'
    var seq = 0
    walkAst(root, function (node) { node.id = 'n' + (seq++) })
    layoutAst(root)
    return root
  }

  function upgradeAstFromComputeEngine (latex, apply) {
    var base = ''
    try { base = serverBase() } catch (err) { base = '' }
    import(base + '/js/menmen-latex-adapter.mjs').then(function (mod) {
      var json = mod.parseLatexJson(stripTexDelimiters(latex))
      if (!json) return
      var tree = mathJsonToAst(json)
      var root = finishImportedAst(tree)
      if (root) apply(root)
    }).catch(function (err) {
      console.warn('compute-engine load failed', err)
    })
  }

  function mountFormulaAst (pane, latex, saved, controlFlow) {
    var savedLayout = saved && saved.tree ? null : (saved && Array.isArray(saved.layout) ? saved.layout : (Array.isArray(saved) ? saved : null))
    var root = null
    var latexHasCases = /\\begin\{cases\}/.test(String(latex || ''))
    if (saved && saved.tree && saved.tree.kind && !(latexHasCases && !astHasPiecewise(saved.tree))) {
      try {
        root = hydrateAst(saved.tree)
        measureAstBox(root)
      } catch (err) { root = null }
    }
    if (!root) root = buildFormulaAst(latex, controlFlow)
    if (!saved || !saved.tree || (latexHasCases && !astHasPiecewise(saved.tree))) {
      upgradeAstFromComputeEngine(latex, function (next) {
        if (!next || !wrap.isConnected) return
        if (latexHasCases && astHasPiecewise(root) && !astHasPiecewise(next)) return
        root = next
        derived = deriveAstFlow(root)
        rebuildGraphics()
      })
    }
    if (savedLayout) {
      var byId = {}
      savedLayout.forEach(function (point) { if (point && point.id) byId[point.id] = point })
      walkAst(root, function (node) {
        var point = byId[node.id]
        if (!point || typeof point.x !== 'number' || typeof point.y !== 'number') return
        node.x = point.x
        node.y = point.y
      })
    }
    var derived = deriveAstFlow(root)
    var wrap = dockEl('div', 'menmen-ast')
    var bar = dockEl('div', 'menmen-ast-bar')
    var zoom = document.createElement('button')
    zoom.type = 'button'
    zoom.className = 'menmen-ast-tool'
    zoom.textContent = '放大'
    var reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'menmen-ast-tool'
    reset.textContent = '重置布局'
    var flowFlags = { loop: false, branch: false }
    walkAst(root, function (node) {
      if (node.kind === 'loop' || node.feedbackToId || node.badge === 'FEEDBACK') flowFlags.loop = true
      if (node.kind === 'conditional' || node.kind === 'piecewise' || node.badge === 'COND') flowFlags.branch = true
    })
    ;(controlFlow || []).forEach(function (item) {
      if (!item || !item.fnModelBoxId) return
      if (item.kind === 'loop') flowFlags.loop = true
      if (item.kind === 'conditional') flowFlags.branch = true
    })
    if (flowFlags.loop) bar.appendChild(dockEl('span', 'menmen-ast-flag', '⟳ 包含循环迭代'))
    if (flowFlags.branch) bar.appendChild(dockEl('span', 'menmen-ast-flag is-branch', '⑂ 包含分支判断'))
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.id = 'dock-ast'
    svg.setAttribute('class', 'menmen-ast-svg')
    svg.setAttribute('viewBox', '0 0 ' + root._width + ' ' + root._height)
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
    svg._flowLine = derived.flowLine
    svg._operators = derived.ops
    function svgEl (name) { return document.createElementNS('http://www.w3.org/2000/svg', name) }
    function diamondPoints (label) {
      var hw = Math.max(46, Math.min(100, (String(label || '').length * 4.6) + 18))
      return '0,-26 ' + hw + ',0 0,26 ' + (-hw) + ',0'
    }
    function edgeReach (node) {
      if (!node) return 16
      if (node.kind === 'conditional') return 26
      return node.r || (node.kind === 'loop' ? 22 : 16)
    }
    function ensureNodeBox (node, minR) {
      var box = measureLabelBox(node.label, minR)
      node.r = box.r
      node.hw = box.hw
    }
    function nodeShape (node) {
      if ((node.hw || 0) > (node.r || 16) + 1) {
        var rect = svgEl('rect')
        rect.setAttribute('x', String(-node.hw))
        rect.setAttribute('y', String(-node.r))
        rect.setAttribute('width', String(node.hw * 2))
        rect.setAttribute('height', String(node.r * 2))
        rect.setAttribute('rx', String(Math.min(node.r, 14)))
        return rect
      }
      var circle = svgEl('circle')
      circle.setAttribute('r', String(node.r || 16))
      return circle
    }
    function edgePath (from, to, role) {
      var y1 = from.y + edgeReach(from)
      var y2 = to.y - edgeReach(to)
      var mid = (y1 + y2) / 2
      var bend = role === 'then' ? -16 : role === 'else' ? 16 : 0
      return 'M ' + from.x + ' ' + y1 + ' C ' + (from.x + bend) + ' ' + mid + ', ' + to.x + ' ' + mid + ', ' + to.x + ' ' + y2
    }
    function loopPath (from, to) {
      var side = Math.max(from.x, to.x) + 70
      return 'M ' + (from.x + (from.hw || edgeReach(from))) + ' ' + from.y + ' C ' + side + ' ' + from.y + ', ' + side + ' ' + to.y + ', ' + (to.x + (to.hw || edgeReach(to))) + ' ' + to.y
    }
    var edgeEls = []
    var edgeLabels = []
    var loopEls = []
    var nodeEls = []
    var defs = svgEl('defs')
    var marker = svgEl('marker')
    marker.setAttribute('id', 'menmen-loop-arrow')
    marker.setAttribute('markerWidth', '8')
    marker.setAttribute('markerHeight', '8')
    marker.setAttribute('refX', '6')
    marker.setAttribute('refY', '3')
    marker.setAttribute('orient', 'auto')
    var arrow = svgEl('path')
    arrow.setAttribute('d', 'M0,0 L6,3 L0,6 Z')
    arrow.setAttribute('fill', '#9333ea')
    marker.appendChild(arrow)
    defs.appendChild(marker)
    svg.appendChild(defs)
    function sync () {
      nodeEls.forEach(function (el) {
        var node = el._node
        el.setAttribute('transform', 'translate(' + node.x + ' ' + node.y + ')')
      })
      edgeEls.forEach(function (path) {
        path.setAttribute('d', edgePath(path._from, path._to, path._role))
      })
      edgeLabels.forEach(function (text) {
        var x = (text._from.x + text._to.x) / 2 + (text._role === 'then' ? -10 : 10)
        var y = (text._from.y + text._to.y) / 2
        text.setAttribute('x', x)
        text.setAttribute('y', y)
      })
      var byId = {}
      walkAst(root, function (node) { if (node.id) byId[node.id] = node })
      var maxLoopX = 0
      loopEls.forEach(function (path) {
        var target = byId[path._from.feedbackToId]
        if (!target) return
        path.setAttribute('d', loopPath(path._from, target))
        var reach = Math.max(path._from.x, target.x) + 70
        if (reach > maxLoopX) maxLoopX = reach
      })
      var boxW = root._width
      var boxH = root._height
      walkAst(root, function (node) {
        var hw = (node.kind === 'conditional' ? (node.hw || 46) : (node.hw || edgeReach(node))) + 20
        var hh = node.kind === 'conditional' ? 48 : edgeReach(node) + 16
        if (node.x + hw > boxW) boxW = node.x + hw
        if (node.y + hh > boxH) boxH = node.y + hh
      })
      if (maxLoopX + 24 > boxW) boxW = maxLoopX + 32
      if (boxW !== root._width || boxH !== root._height) {
        root._width = boxW
        root._height = boxH
        svg.setAttribute('viewBox', '0 0 ' + root._width + ' ' + root._height)
      }
      var layout = []
      walkAst(root, function (node) { layout.push({ id: node.id, x: node.x, y: node.y }) })
      svg._layout = layout
      svg._astTree = serializeAst(root)
    }
    function svgPoint (ev) {
      var rect = svg.getBoundingClientRect()
      var box = String(svg.getAttribute('viewBox') || '').split(/[\s,]+/)
      var width = Number(box[2]) || root._width
      var height = Number(box[3]) || root._height
      var viewW = rect.width || width
      var viewH = rect.height || height
      return {
        x: ((ev.clientX - rect.left) / viewW) * width,
        y: ((ev.clientY - rect.top) / viewH) * height
      }
    }
    function bindDrag (g, node) {
      g.addEventListener('pointerdown', function (ev) {
        if (ev.button != null && ev.button !== 0) return
        ev.preventDefault()
        ev.stopPropagation()
        svg.classList.remove('is-reset')
        try { g.setPointerCapture(ev.pointerId) } catch (err) { /* ignore */ }
        var origin = svgPoint(ev)
        var ox = node.x
        var oy = node.y
        var boxW = root._width
        var moved = false
        function move (e) {
          var point = svgPoint(e)
          if (Math.abs(point.x - origin.x) > 3 || Math.abs(point.y - origin.y) > 3) {
            moved = true
            svg._suppressDbl = '1'
            svg.dataset.dirty = '1'
          }
          if (!moved) return
          var minX = node.hw || edgeReach(node)
          var minY = edgeReach(node)
          if (node.kind === 'conditional') {
            minX = Math.max(46, Math.min(100, (String(node.label || '').length * 4.6) + 18))
            minY = 26
          }
          node.x = Math.max(minX, ox + (point.x - origin.x))
          node.y = Math.max(minY, oy + (point.y - origin.y))
          sync()
          if (root._width !== boxW) {
            origin = svgPoint(e)
            ox = node.x
            oy = node.y
            boxW = root._width
          }
        }
        function up () {
          g.removeEventListener('pointermove', move)
          g.removeEventListener('pointerup', up)
          g.removeEventListener('pointercancel', up)
          if (!moved) selectNode(node)
        }
        g.addEventListener('pointermove', move)
        g.addEventListener('pointerup', up)
        g.addEventListener('pointercancel', up)
      })
    }
    var edgeG = svgEl('g')
    var nodeG = svgEl('g')
    function paintEdges (node, seen) {
      if (!node) return
      if (!seen) seen = []
      if (seen.indexOf(node) >= 0) return
      seen.push(node)
      ;(node.children || []).forEach(function (child, index) {
        var role = ''
        if (node.kind === 'conditional') {
          if (child === node.elseBranch) role = 'else'
          else if (child === node.thenBranch) role = 'then'
          else if (child === node.conditionNode || index === 0) role = 'cond'
          else if (index === 2) role = 'else'
          else if (index === 1) role = 'then'
          else role = 'cond'
        }
        var path = svgEl('path')
        path.setAttribute('class', 'menmen-ast-edge' + (role === 'then' ? ' menmen-ast-edge-then' : role === 'else' ? ' menmen-ast-edge-else' : ''))
        path._from = node
        path._to = child
        path._role = role
        edgeG.appendChild(path)
        edgeEls.push(path)
        if (role === 'then' || role === 'else') {
          var label = svgEl('text')
          label.setAttribute('class', 'menmen-ast-edgelabel ' + role)
          label.textContent = role === 'then' ? '[True / Then]' : '[False / Else]'
          label._from = node
          label._to = child
          label._role = role
          edgeG.appendChild(label)
          edgeLabels.push(label)
        }
        paintEdges(child, seen)
      })
      if (node.feedbackToId) {
        var arc = svgEl('path')
        arc.setAttribute('class', 'menmen-ast-loopback')
        arc.setAttribute('marker-end', 'url(#menmen-loop-arrow)')
        arc._from = node
        edgeG.appendChild(arc)
        loopEls.push(arc)
      }
    }
    function paintNodes (node, seen) {
      if (!node) return
      if (!seen) seen = []
      if (seen.indexOf(node) >= 0) return
      seen.push(node)
      var kind = node.kind === 'out' ? 'out' : node.kind === 'leaf' ? 'leaf' : node.kind === 'conditional' ? 'conditional' : node.kind === 'piecewise' ? 'op' : node.kind === 'loop' ? 'loop' : node.kind === 'join' ? 'join' : 'op'
      var g = svgEl('g')
      g.setAttribute('class', 'menmen-ast-node menmen-ast-' + kind)
      if (kind === 'conditional') {
        var poly = svgEl('polygon')
        poly.setAttribute('points', diamondPoints(node.label))
        g.appendChild(poly)
      } else {
        ensureNodeBox(node, kind === 'loop' ? 22 : 16)
        g.appendChild(nodeShape(node))
      }
      var text = svgEl('text')
      paintScriptLabel(text, node.label)
      g.appendChild(text)
      g._node = node
      bindDrag(g, node)
      nodeG.appendChild(g)
      nodeEls.push(g)
      ;(node.children || []).forEach(function (child) { paintNodes(child, seen) })
    }
    paintEdges(root)
    paintNodes(root)
    svg.appendChild(edgeG)
    svg.appendChild(nodeG)
    sync()
    function resetTree () {
      walkAst(root, function (node) {
        node.x = node.homeX
        node.y = node.homeY
      })
      svg.dataset.dirty = ''
      svg.classList.add('is-reset')
      sync()
    }
    reset.addEventListener('click', function (ev) {
      ev.stopPropagation()
      resetTree()
    })
    var selected = null
    var modalFlow = null
    var modalWarn = null
    var editBar = dockEl('div', 'menmen-ast-edit')
    editBar.hidden = true
    var labelInput = document.createElement('input')
    labelInput.type = 'text'
    labelInput.placeholder = '节点'
    labelInput.setAttribute('aria-label', '节点名称')
    var roleSelect = document.createElement('select')
    roleSelect.setAttribute('aria-label', '节点类型')
    ;[
      ['out', '输出'],
      ['leaf', '变量'],
      ['conditional', '◇ 条件判断 (IF/ELSE)'],
      ['+', '加法 +'],
      ['-', '减法 -'],
      ['*', '乘法 *'],
      ['/', '除法 /'],
      ['sin', 'sin'],
      ['cos', 'cos'],
      ['tan', 'tan'],
      ['ln', 'ln'],
      ['exp', 'exp'],
      ['sqrt', 'sqrt']
    ].forEach(function (item) {
      var opt = document.createElement('option')
      opt.value = item[0]
      opt.textContent = item[1]
      roleSelect.appendChild(opt)
    })
    var leafBtn = document.createElement('button')
    leafBtn.type = 'button'
    leafBtn.className = 'menmen-ast-tool'
    leafBtn.textContent = '添加叶子'
    var opBtn = document.createElement('button')
    opBtn.type = 'button'
    opBtn.className = 'menmen-ast-tool'
    opBtn.textContent = '添加算子'
    var branchBtn = document.createElement('button')
    branchBtn.type = 'button'
    branchBtn.className = 'menmen-ast-tool is-branch'
    branchBtn.textContent = '◇ 添加判断'
    var delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'menmen-ast-tool'
    delBtn.textContent = '删除'
    var implInput = document.createElement('textarea')
    implInput.className = 'menmen-ast-impl'
    implInput.rows = 2
    implInput.placeholder = '写出这个算子的算法实现'
    implInput.hidden = true
    var opForm = dockEl('div', 'menmen-ast-opform')
    opForm.hidden = true
    var opName = document.createElement('input')
    opName.type = 'text'
    opName.placeholder = '算子，如 / 或 sin'
    opName.setAttribute('aria-label', '算子名称')
    var opArity = document.createElement('select')
    opArity.setAttribute('aria-label', '算子元数')
    ;[['2', '二元'], ['1', '一元']].forEach(function (item) {
      var opt = document.createElement('option')
      opt.value = item[0]
      opt.textContent = item[1]
      opArity.appendChild(opt)
    })
    var opImpl = document.createElement('textarea')
    opImpl.rows = 2
    opImpl.placeholder = '+ - * / 以外的算子，写出算法实现'
    var opOk = document.createElement('button')
    opOk.type = 'button'
    opOk.className = 'menmen-ast-tool'
    opOk.textContent = '放入树'
    opForm.appendChild(opName)
    opForm.appendChild(opArity)
    opForm.appendChild(opImpl)
    opForm.appendChild(opOk)
    editBar.appendChild(labelInput)
    editBar.appendChild(roleSelect)
    editBar.appendChild(leafBtn)
    editBar.appendChild(opBtn)
    editBar.appendChild(branchBtn)
    editBar.appendChild(delBtn)
    editBar.appendChild(implInput)
    editBar.appendChild(opForm)
    function roleOf (node) {
      if (!node || node.kind === 'out') return 'out'
      if (node.kind === 'conditional') return 'conditional'
      if (node.kind === 'leaf') return 'leaf'
      if (node.op === 'neg') return '-'
      return node.op || 'leaf'
    }
    var issuedId = 0
    function nextId () {
      var max = issuedId
      walkAst(root, function (node) {
        var match = /^n(\d+)$/.exec(node.id || '')
        if (match) max = Math.max(max, Number(match[1]))
      })
      issuedId = max + 1
      return 'n' + issuedId
    }
    function makeLeaf (label, parent) {
      var node = astLeaf(label)
      node.id = nextId()
      var index = parent && parent.children ? parent.children.length : 0
      node.x = (parent ? parent.x : 80) + (index - 0.5) * 56
      node.y = (parent ? parent.y : 40) + 52
      node.homeX = node.x
      node.homeY = node.y
      return node
    }
    function paintNodeFace (node) {
      for (var i = 0; i < nodeEls.length; i++) {
        if (nodeEls[i]._node !== node) continue
        var text = nodeEls[i].querySelector('text')
        if (text) paintScriptLabel(text, node.label)
        if (node.kind !== 'conditional') {
          ensureNodeBox(node, node.kind === 'loop' ? 22 : 16)
          var shape = nodeEls[i].querySelector('circle, rect')
          var next = nodeShape(node)
          if (shape) nodeEls[i].replaceChild(next, shape)
          else nodeEls[i].insertBefore(next, text || null)
        }
        var poly = nodeEls[i].querySelector('polygon')
        if (poly && node.kind === 'conditional') poly.setAttribute('points', diamondPoints(node.label))
        sync()
      }
    }
    function clearBranchLinks (node) {
      node.conditionNode = null
      node.thenBranch = null
      node.elseBranch = null
      if (node.badge === 'COND') node.badge = ''
    }
    function placeBranchArms (node) {
      ;(node.children || []).slice(0, 3).forEach(function (child, index) {
        if (!child || (child.children && child.children.length)) return
        child.x = node.x + (index - 1) * 84
        child.y = node.y + 88
        child.homeX = child.x
        child.homeY = child.y
      })
    }
    function ensureConditionalArms (node) {
      if (!node.children) node.children = []
      var pads = ['x ≥ 0', 'then_val', 'else_val']
      while (node.children.length < 3) node.children.push(makeLeaf(pads[node.children.length], node))
      node.conditionNode = node.children[0]
      node.thenBranch = node.children[1]
      node.elseBranch = node.children[2]
      placeBranchArms(node)
    }
    function spawnConditional (anchor) {
      var node = {
        id: nextId(),
        kind: 'conditional',
        op: 'branch',
        label: 'IF (x ≥ 0)',
        badge: 'COND',
        token: 'branch',
        x: anchor.x,
        y: anchor.y + 56,
        homeX: anchor.x,
        homeY: anchor.y + 56,
        children: []
      }
      ensureConditionalArms(node)
      return node
    }
    function findParent (node, target, parent) {
      if (node === target) return parent || null
      var kids = node.children || []
      for (var i = 0; i < kids.length; i++) {
        var found = findParent(kids[i], target, node)
        if (found) return found
      }
      return null
    }
    function markSelected () {
      for (var i = 0; i < nodeEls.length; i++) {
        nodeEls[i].classList.toggle('is-selected', !!selected && nodeEls[i]._node === selected)
      }
    }
    function rebuildGraphics () {
      while (edgeG.firstChild) edgeG.removeChild(edgeG.firstChild)
      while (nodeG.firstChild) nodeG.removeChild(nodeG.firstChild)
      edgeEls.length = 0
      edgeLabels.length = 0
      loopEls.length = 0
      nodeEls.length = 0
      paintEdges(root)
      paintNodes(root)
      markSelected()
      sync()
    }
    function warnText (ops) {
      var lines = []
      var seen = {}
      ;(ops || []).forEach(function (op) {
        if (!op || !op.missing || seen[op.op]) return
        seen[op.op] = 1
        lines.push('算子 ' + (op.title || op.op) + ' 的算法没有实现')
      })
      return lines.join('；')
    }
    function refreshDerived () {
      paintAstFlags()
      var next = deriveAstFlow(root)
      svg._flowLine = next.flowLine
      svg._operators = next.ops
      svg._astTree = serializeAst(root)
      var missing = warnText(next.ops)
      if (modalWarn) {
        modalWarn.hidden = !missing
        modalWarn.textContent = missing
      }
      if (!pipe) return
      pipe.textContent = ''
      next.ops.forEach(function (op) {
        var card = dockEl('div', 'menmen-ast-opcard' + (op.missing ? ' is-missing' : ''))
        var label = (op.missing ? '⚠ ' : '✔ ') + op.glyph + ' ' + op.title
        var kindLabel = op.missing
          ? ' (未实现算法)'
          : (ELEMENTARY_OPS[op.op] ? ' (初等内置)' : (isBuiltinOp(op.op) ? ' (内置)' : ' (已实现)'))
        label += kindLabel
        label += ' · ' + op.count + ' 次'
        if (op.samples.length) label += ' [' + op.samples.join(', ') + ']'
        card.appendChild(dockEl('span', '', label))
        var code = serverOpCode(op.op)
        var spec = operatorImpl['spec:' + op.op] || operatorImpl['spec:' + code]
        if (op.missing || spec) {
          var btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'menmen-ast-spec'
          btn.textContent = spec ? '查看规范文档 ↗' : '+ 新建实现文档'
          btn.addEventListener('click', function () {
            if (spec) {
              postToHost({ type: 'menmen-operator-spec-open', op: code, articleId: spec })
              return
            }
            btn.disabled = true
            postToHost({
              type: 'menmen-operator-spec-request',
              op: code,
              title: op.title || code,
              glyph: op.glyph || ''
            })
          })
          card.appendChild(btn)
        }
        pipe.appendChild(card)
      })
      if (missing) pipe.appendChild(dockEl('div', 'menmen-ast-warn', missing))
      pipe.appendChild(dockEl('div', 'menmen-ast-flow', next.flowLine || '表达式'))
      if (modalFlow) modalFlow.textContent = next.flowLine || '表达式'
      refreshOpenAst = refreshDerived
    }
    function paintAstFlags () {
      var old = bar.querySelectorAll('.menmen-ast-flag')
      for (var i = old.length - 1; i >= 0; i--) old[i].parentNode.removeChild(old[i])
      var flags = { loop: false, branch: false }
      walkAst(root, function (node) {
        if (node.kind === 'loop' || node.feedbackToId || node.badge === 'FEEDBACK') flags.loop = true
        if (node.kind === 'conditional' || node.kind === 'piecewise' || node.badge === 'COND') flags.branch = true
      })
      ;(controlFlow || []).forEach(function (item) {
        if (!item) return
        if (item.kind === 'loop') flags.loop = true
        if (item.kind === 'conditional') flags.branch = true
      })
      var anchor = bar.firstChild
      var marks = []
      if (flags.loop) marks.push(dockEl('span', 'menmen-ast-flag', '⟳ 包含循环迭代'))
      if (flags.branch) marks.push(dockEl('span', 'menmen-ast-flag is-branch', '⑂ 包含分支判断'))
      marks.forEach(function (el) { bar.insertBefore(el, anchor) })
      var header = []
      if (flags.loop) header.push({ kind: 'loop' })
      if (flags.branch) header.push({ kind: 'conditional' })
      paintHeaderFlowFlags(header)
    }
    function showImplField (node) {
      var show = !!(node && node.kind === 'op' && !isBuiltinOp(node.op))
      if (show && ELEMENTARY_OPS[node.op]) implInput.placeholder = '写出函数实现，保存后写入算子核表'
      else if (show && ADVANCED_OPS[node.op]) implInput.placeholder = '写出离散核，保存后写入算子核表'
      implInput.hidden = !show
      implInput.value = show ? (node.impl || implText(node.op) || '') : ''
    }
    function syncRoleChoice (node) {
      var role = roleOf(node)
      var old = roleSelect.querySelector('option[data-custom="1"]')
      if (old) roleSelect.removeChild(old)
      var known = false
      for (var i = 0; i < roleSelect.options.length; i++) {
        if (roleSelect.options[i].value === role) known = true
      }
      if (!known && node && node.kind === 'op') {
        var opt = document.createElement('option')
        opt.value = role
        opt.dataset.custom = '1'
        opt.textContent = role
        roleSelect.appendChild(opt)
        known = true
      }
      roleSelect.value = known ? role : 'leaf'
    }
    function selectNode (node) {
      if (!formulaCanEdit() || !node) return
      selected = node
      editBar.hidden = false
      labelInput.value = node.label || ''
      labelInput.placeholder = node.kind === 'conditional' ? '条件，如 IF (x ≥ 0)' : '节点'
      labelInput.style.maxWidth = node.kind === 'conditional' ? '16rem' : ''
      syncRoleChoice(node)
      showImplField(node)
      opForm.hidden = true
      if (node.kind === 'conditional') implInput.hidden = true
      var locked = node.kind === 'out'
      roleSelect.disabled = locked
      leafBtn.disabled = locked
      opBtn.disabled = locked
      branchBtn.disabled = false
      delBtn.disabled = locked
      markSelected()
    }
    labelInput.addEventListener('input', function () {
      if (!formulaCanEdit() || !selected) return
      selected.label = labelInput.value || '?'
      if (selected.kind === 'leaf') selected.token = selected.label
      if (selected.kind === 'conditional') {
        var pred = predicateFromLabel(selected.label)
        if (pred) {
          var leaf = selected.conditionNode || (selected.children || [])[0]
          if (!leaf || leaf.kind !== 'leaf') {
            leaf = makeLeaf(pred, selected)
            if (!selected.children) selected.children = []
            selected.children[0] = leaf
            selected.conditionNode = leaf
            leaf.x = selected.x - 84
            leaf.y = selected.y + 88
            leaf.homeX = leaf.x
            leaf.homeY = leaf.y
            rebuildGraphics()
          } else {
            leaf.label = pred
            leaf.token = pred
            paintNodeFace(leaf)
          }
        }
      }
      if (selected.kind === 'leaf') {
        var parent = findParent(root, selected, null)
        if (parent && parent.kind === 'conditional' && (parent.conditionNode === selected || (parent.children || [])[0] === selected)) {
          parent.label = 'IF (' + selected.label + ')'
          paintNodeFace(parent)
        }
      }
      svg.dataset.dirty = '1'
      paintNodeFace(selected)
      refreshDerived()
    })
    roleSelect.addEventListener('change', function () {
      if (!formulaCanEdit() || !selected || selected.kind === 'out') return
      var role = roleSelect.value
      if (role === 'leaf') {
        clearBranchLinks(selected)
        selected.kind = 'leaf'
        selected.op = ''
        selected.impl = ''
        selected.children = []
        if (!selected.label || selected.label === '+' || selected.label === '*' || selected.label === '-' || selected.label === '/' || AST_FUNCS[selected.label] || /^IF\s*\(/i.test(selected.label)) selected.label = '?'
      } else if (role === 'conditional') {
        selected.kind = 'conditional'
        selected.op = 'branch'
        selected.badge = 'COND'
        selected.impl = ''
        if (!/^IF\s*\(/i.test(selected.label || '')) selected.label = 'IF (x ≥ 0)'
        ensureConditionalArms(selected)
      } else {
        clearBranchLinks(selected)
        selected.kind = 'op'
        selected.op = role
        selected.label = role
        selected.impl = implText(role)
        if (!selected.children) selected.children = []
        var need = role === '+' || role === '*' || role === '-' || role === '/' ? 2 : 1
        while (selected.children.length < need) selected.children.push(makeLeaf('?', selected))
      }
      svg.dataset.dirty = '1'
      rebuildGraphics()
      refreshDerived()
      selectNode(selected)
    })
    function placeBeside (node) {
      if (!selected || selected.kind === 'out') return false
      if (selected.kind === 'op') {
        if (!selected.children) selected.children = []
        node.x = selected.x + selected.children.length * 48
        node.y = selected.y + 52
        node.homeX = node.x
        node.homeY = node.y
        selected.children.push(node)
        return true
      }
      var parent = findParent(root, selected, null)
      if (!parent) return false
      if (parent.kind === 'out' && node.kind === 'leaf') {
        var join = astOp('*', [selected, node], '*')
        join.id = nextId()
        join.x = selected.x
        join.y = Math.max(24, selected.y - 52)
        join.homeX = join.x
        join.homeY = join.y
        node.x = selected.x + 64
        node.y = selected.y
        node.homeX = node.x
        node.homeY = node.y
        parent.children = [join]
        return true
      }
      if (parent.kind === 'out' && node.kind === 'op') {
        var old = selected
        var extras = (node.children || []).slice(1)
        node.children = [old].concat(extras)
        node.x = old.x
        node.y = Math.max(24, old.y - 52)
        node.homeX = node.x
        node.homeY = node.y
        parent.children = [node]
        return true
      }
      var idx = parent.children.indexOf(selected)
      node.x = selected.x + 64
      node.y = selected.y
      node.homeX = node.x
      node.homeY = node.y
      parent.children.splice(Math.max(0, idx) + 1, 0, node)
      return true
    }
    function normalizeOpName (raw) {
      var name = String(raw || '').trim()
      if (name === 'add' || name === '＋') return '+'
      if (name === 'mul' || name === '×' || name === '·' || name === '⋅') return '*'
      if (name === 'sub' || name === '−') return '-'
      if (name === 'div' || name === '÷') return '/'
      if (/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) return name.toLowerCase()
      return name
    }
    function syncOpForm () {
      var op = normalizeOpName(opName.value)
      var basic = isBuiltinOp(op)
      opImpl.hidden = basic
      if (!basic && ELEMENTARY_OPS[op]) opImpl.placeholder = '写出函数实现，保存后写入算子核表'
      else if (!basic && ADVANCED_OPS[op]) opImpl.placeholder = '写出离散核，保存后写入算子核表'
      opArity.hidden = basic || !!AST_FUNCS[op]
    }
    opName.addEventListener('input', syncOpForm)
    implInput.addEventListener('input', function () {
      if (!formulaCanEdit() || !selected || selected.kind !== 'op') return
      selected.impl = implInput.value.trim()
      if (selected.impl) operatorImpl[selected.op] = selected.impl
      else delete operatorImpl[selected.op]
      svg.dataset.dirty = '1'
      refreshDerived()
    })
    leafBtn.addEventListener('click', function () {
      if (!formulaCanEdit() || !selected || selected.kind === 'out') return
      var leaf = makeLeaf('?', selected.kind === 'op' ? selected : null)
      if (!placeBeside(leaf)) return
      svg.dataset.dirty = '1'
      rebuildGraphics()
      refreshDerived()
      selectNode(leaf)
    })
    opBtn.addEventListener('click', function () {
      if (!formulaCanEdit() || !selected || selected.kind === 'out') return
      opForm.hidden = !opForm.hidden
      if (!opForm.hidden) {
        syncOpForm()
        opName.focus()
      }
    })
    opOk.addEventListener('click', function () {
      if (!formulaCanEdit() || !selected || selected.kind === 'out') return
      var op = normalizeOpName(opName.value)
      if (!op || op === '?' || op === '=') return
      var basic = isBuiltinOp(op)
      var arity = basic ? 2 : (AST_FUNCS[op] ? 1 : (opArity.value === '1' ? 1 : 2))
      var impl = basic ? '' : opImpl.value.trim()
      if (impl) operatorImpl[op] = impl
      var node = astOp(op, [], op)
      node.id = nextId()
      node.impl = impl
      node.x = selected.x
      node.y = selected.y + 52
      for (var i = 0; i < arity; i++) node.children.push(makeLeaf('?', node))
      if (!placeBeside(node)) return
      opForm.hidden = true
      opName.value = ''
      opImpl.value = ''
      svg.dataset.dirty = '1'
      rebuildGraphics()
      refreshDerived()
      selectNode(node)
    })
    branchBtn.addEventListener('click', function () {
      if (!formulaCanEdit() || !selected) return
      var cond = spawnConditional(selected)
      if (selected.kind === 'out') {
        selected.children = [cond]
      } else {
        var parent = findParent(root, selected, null)
        if (!parent) return
        var at = (parent.children || []).indexOf(selected)
        if (at < 0) return
        parent.children.splice(at, 1, cond)
        if (parent.kind === 'conditional') {
          if (parent.conditionNode === selected) parent.conditionNode = cond
          if (parent.thenBranch === selected) parent.thenBranch = cond
          if (parent.elseBranch === selected) parent.elseBranch = cond
        }
      }
      svg.dataset.dirty = '1'
      rebuildGraphics()
      refreshDerived()
      selectNode(cond)
      labelInput.focus()
      if (labelInput.select) labelInput.select()
    })
    delBtn.addEventListener('click', function () {
      if (!formulaCanEdit() || !selected || selected.kind === 'out') return
      var parent = findParent(root, selected, null)
      if (!parent) return
      var at = (parent.children || []).indexOf(selected)
      if (at < 0) return
      var replacement = null
      if (selected.kind === 'conditional') replacement = selected.thenBranch || (selected.children || [])[1] || null
      if (parent.kind === 'conditional') {
        if (!replacement) {
          replacement = makeLeaf('?', parent)
          replacement.x = selected.x
          replacement.y = selected.y
          replacement.homeX = replacement.x
          replacement.homeY = replacement.y
        }
        parent.children[at] = replacement
        if (at === 0) parent.conditionNode = replacement
        else if (at === 1) parent.thenBranch = replacement
        else if (at === 2) parent.elseBranch = replacement
      } else if (replacement) parent.children.splice(at, 1, replacement)
      else parent.children.splice(at, 1)
      if (parent.kind === 'op' && parent.children.length === 0) {
        parent.kind = 'leaf'
        parent.op = ''
        if (!parent.label || parent.label === '+' || parent.label === '*' || parent.label === '-') parent.label = '?'
      }
      selected = null
      editBar.hidden = true
      svg.dataset.dirty = '1'
      rebuildGraphics()
      refreshDerived()
    })
    var hold = dockEl('div', 'menmen-ast-hold', '表达式树正在弹窗中显示')
    hold.hidden = true
    var modal = null
    function closeAstModal () {
      if (!modal) return
      wrap.insertBefore(svg, hold)
      if (editBar && pipe && pipe.parentNode) pipe.parentNode.insertBefore(editBar, pipe)
      hold.hidden = true
      modalFlow = null
      modalWarn = null
      if (modal.parentNode) modal.parentNode.removeChild(modal)
      modal = null
    }
    function openAstModal () {
      if (modal) return
      modal = dockEl('div', 'menmen-ast-modal')
      modal.id = 'menmen-ast-modal'
      modal._close = closeAstModal
      var card = dockEl('div', 'menmen-ast-modal-card')
      card.addEventListener('pointerdown', function (ev) { ev.stopPropagation() })
      var head = dockEl('div', 'menmen-ast-modal-head')
      head.appendChild(dockEl('div', 'menmen-ast-modal-title', '表达式树'))
      var reset2 = document.createElement('button')
      reset2.type = 'button'
      reset2.className = 'menmen-ast-tool'
      reset2.textContent = '重置布局'
      reset2.addEventListener('click', resetTree)
      var fullBtn = document.createElement('button')
      fullBtn.type = 'button'
      fullBtn.className = 'menmen-ast-tool'
      fullBtn.textContent = '全屏'
      var closeBtn = document.createElement('button')
      closeBtn.type = 'button'
      closeBtn.className = 'menmen-ast-tool'
      closeBtn.textContent = '关闭'
      closeBtn.addEventListener('click', closeAstModal)
      head.appendChild(reset2)
      head.appendChild(fullBtn)
      head.appendChild(closeBtn)
      var stage = dockEl('div', 'menmen-ast-modal-stage')
      stage.appendChild(svg)
      card.appendChild(head)
      card.appendChild(stage)
      card.appendChild(editBar)
      modalWarn = dockEl('div', 'menmen-ast-warn', '')
      modalWarn.hidden = true
      card.appendChild(modalWarn)
      modalFlow = dockEl('div', 'menmen-ast-flow', svg._flowLine || derived.flowLine || '表达式')
      card.appendChild(modalFlow)
      var savedFrame = null
      function readFrame () {
        var rect = card.getBoundingClientRect()
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      }
      function applyFrame (frame) {
        card.style.left = Math.round(frame.left) + 'px'
        card.style.top = Math.round(frame.top) + 'px'
        card.style.width = Math.round(frame.width) + 'px'
        card.style.height = Math.round(frame.height) + 'px'
      }
      function defaultFrame () {
        var w = Math.min(960, Math.round(window.innerWidth * 0.94))
        var h = Math.min(860, Math.round(window.innerHeight * 0.9))
        w = Math.max(Math.min(420, window.innerWidth - 16), w)
        h = Math.max(Math.min(280, window.innerHeight - 16), h)
        return {
          left: Math.max(8, Math.round((window.innerWidth - w) / 2)),
          top: Math.max(8, Math.round((window.innerHeight - h) / 2)),
          width: w,
          height: h
        }
      }
      function clampMove (left, top, width, height) {
        var minLeft = Math.min(8, window.innerWidth - width - 8)
        var maxLeft = Math.max(minLeft, window.innerWidth - Math.min(160, width))
        var minTop = Math.min(8, window.innerHeight - height - 8)
        var maxTop = Math.max(minTop, window.innerHeight - 48)
        return {
          left: Math.max(minLeft, Math.min(maxLeft, left)),
          top: Math.max(minTop, Math.min(maxTop, top))
        }
      }
      function trackPointer (ev, move) {
        ev.preventDefault()
        function onMove (e) { move(e) }
        function onUp () {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        window.addEventListener('pointercancel', onUp)
      }
      fullBtn.addEventListener('click', function (ev) {
        ev.stopPropagation()
        var on = !card.classList.contains('is-full')
        if (on) savedFrame = readFrame()
        card.classList.toggle('is-full', on)
        fullBtn.textContent = on ? '还原' : '全屏'
        if (!on && savedFrame) applyFrame(savedFrame)
      })
      head.addEventListener('pointerdown', function (ev) {
        if (ev.button != null && ev.button !== 0) return
        if (ev.target.closest && ev.target.closest('button')) return
        if (card.classList.contains('is-full')) return
        var origin = readFrame()
        var sx = ev.clientX
        var sy = ev.clientY
        trackPointer(ev, function (e) {
          var next = clampMove(origin.left + (e.clientX - sx), origin.top + (e.clientY - sy), origin.width, origin.height)
          card.style.left = Math.round(next.left) + 'px'
          card.style.top = Math.round(next.top) + 'px'
        })
      })
      function bindResize (el, axis) {
        el.addEventListener('pointerdown', function (ev) {
          if (ev.button != null && ev.button !== 0) return
          if (card.classList.contains('is-full')) return
          ev.stopPropagation()
          var origin = readFrame()
          var sx = ev.clientX
          var sy = ev.clientY
          trackPointer(ev, function (e) {
            var w = origin.width
            var h = origin.height
            if (axis.indexOf('e') >= 0) w = origin.width + (e.clientX - sx)
            if (axis.indexOf('s') >= 0) h = origin.height + (e.clientY - sy)
            var minW = Math.min(420, window.innerWidth - 16)
            var minH = Math.min(280, window.innerHeight - 16)
            w = Math.max(minW, Math.min(w, window.innerWidth - origin.left - 8))
            h = Math.max(minH, Math.min(h, window.innerHeight - origin.top - 8))
            card.style.width = Math.round(w) + 'px'
            card.style.height = Math.round(h) + 'px'
          })
        })
      }
      ;[['e', '向右拖动加宽'], ['s', '向下拖动加高'], ['se', '拖动调整大小']].forEach(function (item) {
        var grip = dockEl('div', 'menmen-ast-resize ' + item[0])
        grip.title = item[1]
        bindResize(grip, item[0])
        card.appendChild(grip)
      })
      modal.appendChild(card)
      modal.addEventListener('pointerdown', function (ev) {
        if (ev.target === modal) closeAstModal()
      })
      document.body.appendChild(modal)
      applyFrame(defaultFrame())
      hold.hidden = false
      refreshDerived()
    }
    zoom.addEventListener('click', function (ev) {
      ev.stopPropagation()
      openAstModal()
    })
    svg.addEventListener('dblclick', function (ev) {
      ev.preventDefault()
      ev.stopPropagation()
      if (svg._suppressDbl) {
        svg._suppressDbl = ''
        return
      }
      openAstModal()
    })
    bar.appendChild(zoom)
    bar.appendChild(reset)
    wrap.appendChild(bar)
    wrap.appendChild(svg)
    wrap.appendChild(hold)
    pane.appendChild(wrap)
    var permNote = dockEl('div', 'menmen-ast-perm', '只读：没有这篇文档的编辑权限')
    var pipe = dockEl('div', 'menmen-ast-pipe')
    pane.appendChild(editBar)
    pane.appendChild(permNote)
    pane.appendChild(pipe)
    function applyPerm () {
      if (!permNote.isConnected && !(modal && document.body.contains(modal))) return
      var ok = formulaCanEdit()
      permNote.hidden = ok
      if (!ok) {
        selected = null
        editBar.hidden = true
        markSelected()
      }
    }
    var permObs = new MutationObserver(function () {
      if (!permNote.isConnected && !(modal && document.body.contains(modal))) {
        permObs.disconnect()
        return
      }
      applyPerm()
    })
    permObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    if (document.body) permObs.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    if (permNote.isConnected) applyPerm()
    else setTimeout(applyPerm, 0)
    refreshDerived()
  }

  function dockInput (className, value) {
    var input = document.createElement('input')
    input.type = 'text'
    input.className = className
    input.value = value || ''
    input.autocomplete = 'off'
    input.addEventListener('input', function () { input.dataset.dirty = '1' })
    return input
  }

  function showDockToast (text) {
    var tip = document.getElementById('menmen-formula-dock-toast')
    if (!tip) {
      tip = document.createElement('div')
      tip.id = 'menmen-formula-dock-toast'
      tip.style.cssText = 'position:fixed;right:1.2rem;bottom:1.2rem;z-index:10120;padding:8px 12px;border-radius:8px;background:#0f172a;color:#fff;font-size:12px;pointer-events:none;box-shadow:0 6px 16px rgba(15,23,42,0.2);'
      document.body.appendChild(tip)
    }
    tip.textContent = text
    tip.style.display = 'block'
    clearTimeout(tip._menmenTimer)
    tip._menmenTimer = setTimeout(function () { tip.style.display = 'none' }, 1600)
  }

  function readDirty (id) {
    var el = formulaDock && formulaDock.querySelector('#' + id)
    if (el && el.dataset.dirty === '1') return el.value
    return null
  }

  function realizationStatus (real) {
    var depth = String(real && (real.verificationDepth || real.reason || real.method) || '').toLowerCase()
    if (depth.indexOf('stencil') >= 0) return 'stencil'
    var raw = String(real && (real.status || real.statusText) || '').toLowerCase()
    if (raw.indexOf('not_isomorphic') >= 0) return 'not_isomorphic'
    if (raw.indexOf('counter') >= 0 || raw.indexOf('反例') >= 0) return 'counterexample'
    if (raw.indexOf('inconclusive') >= 0 || raw.indexOf('不确定') >= 0) return 'inconclusive'
    if (raw.indexOf('stencil') >= 0) return 'stencil'
    if (raw.indexOf('verified') >= 0 || raw.indexOf('已实证') >= 0) return 'verified'
    return 'inconclusive'
  }

  function realizationLevel (real) {
    var level = real && real.level != null ? String(real.level) : ''
    var depth = String(real && real.verificationDepth || '')
    if (level === '3' || level === '4') return level
    if (/^(?:l)?3$|canonical|e-?graph|lite_algebraic/i.test(depth)) return '3'
    if (/^(?:l)?4$|\bsmt\b/i.test(depth)) return '4'
    return ''
  }

  function realizationReason (real) {
    var reason = real && (real.reason || real.failureReason) || ''
    return String(reason || '').trim()
  }

  function realizationLabel (real) {
    var status = realizationStatus(real)
    var reason = realizationReason(real)
    if (status === 'counterexample') return 'counterexample' + (reason ? ' · ' + reason : '')
    if (status === 'stencil') return 'stencil_grounded · L1 算子模板'
    if (status === 'inconclusive' || status === 'not_isomorphic') return status + (reason ? ' · ' + reason : '')
    var level = realizationLevel(real)
    if (level === '3') return 'verified · L3 E-Graph 等价合流'
    if (level === '4') return 'verified · L4 SMT'
    return 'verified'
  }

  function clipDockText (text, max) {
    var s = String(text || '')
    return s.length > max ? s.slice(0, max - 3) + '...' : s
  }

  function realizationPath (real) {
    if (real && real.path) return String(real.path)
    if (real && real.filePath) {
      var line = real.startLine != null && real.startLine !== '' ? ':' + real.startLine : ''
      return String(real.filePath) + line
    }
    return '—'
  }

  function realizationLocate (real) {
    if (real && real.locateUrl) return String(real.locateUrl)
    var file = real && (real.filePath || '')
    if (!file) return ''
    var q = 'file=' + encodeURIComponent(file)
    if (real.startLine != null && real.startLine !== '') q += '&startLine=' + encodeURIComponent(real.startLine)
    if (real.endLine != null && real.endLine !== '') q += '&endLine=' + encodeURIComponent(real.endLine)
    return 'mcode://locate?' + q
  }

  function witnessBrief (witness) {
    if (!witness || typeof witness !== 'object') return ''
    var keys = Object.keys(witness)
    if (!keys.length) return ''
    var shown = keys.slice(0, 3).map(function (key) { return key + '=' + witness[key] })
    return '{ ' + shown.join(', ') + (keys.length > 3 ? ', ...' : '') + ' }'
  }

  function dockSourceLatex (data) {
    var raw = stripTexDelimiters(String(data && data.latexRaw || ''))
    var norm = stripTexDelimiters(String(data && data.latexNorm || ''))
    return raw || norm
  }

  function fillFormulaDock (data) {
    if (!formulaDock) return
    var src = dockSourceLatex(data)
    var seeded = previewControlFlow(src)
    var boxId = data && (data.fnModelBoxId || data.fnModelRef) || ''
    if (boxId) {
      var extra = data && Array.isArray(data.controlFlow) ? data.controlFlow : []
      extra.forEach(function (item) {
        if (!item || seeded.some(function (have) { return have.kind === item.kind })) return
        seeded.push(Object.assign({}, item, { fnModelBoxId: boxId }))
      })
    }
    if (data) data.controlFlow = seeded
    paintHeaderFlowFlags(seeded)
    var body = formulaDock.querySelector('.menmen-formula-dock-body')
    if (!body) return
    var astEl = document.getElementById('dock-ast')
    var keptAst = astEl && astEl.dataset.dirty === '1' ? { layout: astEl._layout, tree: astEl._astTree } : null
    var kept = {
      algo: readDirty('dock-algo-label'),
      fn: readDirty('dock-fn-label'),
      knowledge: readDirty('dock-knowledge-type')
    }
    body.textContent = ''
    var covered = Number(data.covered || 0)
    var total = Number(data.total || 0)
    body.appendChild(dockEl('div', 'menmen-formula-dock-cover', '覆盖 ' + covered + '/' + total + ' 条公式'))
    var math = dockEl('div', 'menmen-formula-dock-math')
    var span = document.createElement('span')
    span.className = 'mathjax'
    span.style.display = 'block'
    span.style.textAlign = 'center'
    span.style.lineHeight = 'normal'
    var tex = document.createElement('script')
    tex.type = 'math/tex; mode=display'
    tex.text = src
    span.appendChild(tex)
    math.appendChild(span)
    body.appendChild(math)
    var hub = isRealHub(realHub) ? realHub : (window.MathJax && window.MathJax.Hub)
    if (hub && typeof hub.Queue === 'function') {
      hub.Queue(['Typeset', isRealHub(realHub) ? realHub : hub, math], function () {
        liftBlockMath(math)
        liftBlockMath(span)
        drawDockBeziers()
      })
    }

    function section (title, build) {
      var sec = dockEl('section', 'menmen-formula-dock-sec')
      var btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = '▼ ' + title
      var pane = dockEl('div', '')
      btn.addEventListener('click', function () {
        var open = pane.style.display !== 'none'
        pane.style.display = open ? 'none' : ''
        btn.textContent = (open ? '▶ ' : '▼ ') + title
      })
      sec.appendChild(btn)
      sec.appendChild(pane)
      body.appendChild(sec)
      build(pane)
    }

    section('1. 提取源与核心函数 (Source & Core Function)', function (pane) {
      var algoText = kept.algo
      if (algoText == null) {
        var incoming = data.algorithmLabel && !looksLikeLatex(data.algorithmLabel) ? data.algorithmLabel : ''
        algoText = incoming || nearbyHeading(dockTipBlock)
      }
      var algoRow = dockEl('div', 'menmen-formula-dock-row')
      algoRow.appendChild(dockEl('div', 'menmen-formula-dock-k', '算法归属'))
      var algo = dockInput('menmen-formula-dock-input', algoText)
      algo.id = 'dock-algo-label'
      if (kept.algo != null) algo.dataset.dirty = '1'
      algoRow.appendChild(algo)
      pane.appendChild(algoRow)

      var fnText = kept.fn
      if (fnText == null) fnText = data.functionLabel && !looksLikeLatex(data.functionLabel) ? data.functionLabel : ''
      if (!fnText) fnText = suggestFnModelName(dockTipBlock)
      var fnRow = dockEl('div', 'menmen-formula-dock-row')
      fnRow.appendChild(dockEl('div', 'menmen-formula-dock-k', '函数标识'))
      var fn = dockInput('menmen-formula-dock-input', fnText)
      fn.id = 'dock-fn-label'
      fn.placeholder = '例如: theory_sine_kernel'
      if (kept.fn != null) fn.dataset.dirty = '1'
      fn.addEventListener('blur', function () {
        if (!fn.value) return
        fn.value = fn.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
      })
      fnRow.appendChild(fn)
      var copy = document.createElement('button')
      copy.type = 'button'
      copy.className = 'menmen-formula-dock-copy'
      copy.textContent = '复制'
      copy.style.cssText = 'border:0;background:transparent;cursor:pointer;color:inherit;'
      copy.addEventListener('click', function () {
        if (navigator.clipboard) navigator.clipboard.writeText(fn.value || '')
      })
      fnRow.appendChild(copy)
      pane.appendChild(fnRow)

      var ktText = kept.knowledge
      if (ktText == null) ktText = data.knowledgeType || ''
      var ktRow = dockEl('div', 'menmen-formula-dock-row')
      ktRow.appendChild(dockEl('div', 'menmen-formula-dock-k', '类型'))
      var kt = document.createElement('select')
      kt.id = 'dock-knowledge-type'
      kt.className = 'menmen-formula-dock-input'
      ;[
        ['', '未分类（可选）'],
        ['DEFINITION', '定义'],
        ['THEOREM', '定理'],
        ['AXIOM', '公理'],
        ['ENGINEERING', '工程应用']
      ].forEach(function (item) {
        var opt = document.createElement('option')
        opt.value = item[0]
        opt.textContent = item[1]
        kt.appendChild(opt)
      })
      var allowedKt = { DEFINITION: 1, THEOREM: 1, AXIOM: 1, ENGINEERING: 1 }
      kt.value = allowedKt[ktText] ? ktText : ''
      if (kept.knowledge != null) kt.dataset.dirty = '1'
      kt.addEventListener('change', function () { kt.dataset.dirty = '1' })
      ktRow.appendChild(kt)
      pane.appendChild(ktRow)

      var solvers = dockEl('div', 'menmen-solver-list')
      solvers.id = 'dock-solver-list'
      var schemes = ['FDM', 'FEM', 'SPECTRAL', 'PINN', 'DEFAULT']
      function addSolverRow (item) {
        var row = dockEl('div', 'menmen-formula-dock-row menmen-solver-row')
        var scheme = document.createElement('select')
        scheme.className = 'menmen-formula-dock-select'
        scheme.setAttribute('data-field', 'schemeType')
        schemes.forEach(function (name) {
          var opt = document.createElement('option')
          opt.value = name
          opt.textContent = name
          if (item && item.schemeType === name) opt.selected = true
          scheme.appendChild(opt)
        })
        if (!item || !item.schemeType) scheme.value = 'FDM'
        var label = dockInput('menmen-formula-dock-input', item && item.label || '')
        label.setAttribute('data-field', 'label')
        label.placeholder = '求解算法，如五点差分'
        var key = dockInput('menmen-formula-dock-input', item && (item.functionKey || item.functionLabel) || '')
        key.setAttribute('data-field', 'functionKey')
        key.placeholder = '函数标识'
        key.addEventListener('blur', function () {
          if (!key.value) return
          key.value = key.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
        })
        var del = document.createElement('button')
        del.type = 'button'
        del.className = 'menmen-formula-dock-del'
        del.textContent = '×'
        del.addEventListener('click', function () {
          if (row.parentNode) row.parentNode.removeChild(row)
        })
        row.appendChild(scheme)
        row.appendChild(label)
        row.appendChild(key)
        row.appendChild(del)
        solvers.appendChild(row)
      }
      var incomingAlgos = Array.isArray(data.algorithms) ? data.algorithms : []
      incomingAlgos.forEach(function (item) {
        if (!item) return
        var primary = item.primary === true || item.primary === 1 || item.primary === '1'
        if (primary) return
        addSolverRow(item)
      })
      pane.appendChild(solvers)
      var addSolver = document.createElement('button')
      addSolver.type = 'button'
      addSolver.className = 'menmen-formula-dock-add'
      addSolver.textContent = '+ 添加求解算法'
      addSolver.addEventListener('click', function () { addSolverRow(null) })
      pane.appendChild(addSolver)
    })

    section('2. 树状网络与代数复合流 (Composite Chain & Flow)', function (pane) {
      rememberOperatorImpl(data.operators)
      mountFormulaAst(pane, src, keptAst || (data.astTree ? { tree: data.astTree, layout: data.astLayout } : data.astLayout || null), data.controlFlow)
    })

    section('3. 代码实证自动匹配 (Realizations)', function (pane) {
      var reals = Array.isArray(data.realizations) ? data.realizations : []
      if (!reals.length) pane.appendChild(dockEl('div', '', '尚未自动匹配到代码实证'))
      var shownReals = 0
      reals.forEach(function (real) {
        var status = realizationStatus(real)
        var brief = witnessBrief(real && real.witness)
        var hasPlace = !!(real && (real.filePath || real.locateUrl))
        if (status === 'counterexample' && !brief && !hasPlace) return
        var tone = status === 'verified' ? 'is-verified' : (status === 'stencil' ? 'is-stencil' : (status === 'counterexample' ? 'is-counter' : 'is-open'))
        var card = dockEl('div', 'menmen-formula-dock-real ' + tone)
        var head = dockEl('div', 'menmen-formula-dock-real-head')
        head.appendChild(dockEl('div', 'menmen-formula-dock-real-status menmen-formula-dock-real-line', realizationLabel(real)))
        var url = realizationLocate(real)
        if (url) {
          var locate = document.createElement('button')
          locate.type = 'button'
          locate.className = 'menmen-formula-dock-real-locate'
          locate.textContent = '定位代码'
          locate.addEventListener('click', function () {
            postToHost({ type: 'menmen-formula-locate', url: url })
          })
          head.appendChild(locate)
        }
        card.appendChild(head)
        card.appendChild(dockEl('div', 'menmen-formula-dock-real-line', clipDockText(realizationPath(real), 36)))
        var slice = real && (real.slice || real.codeSnippet || '')
        var reason = realizationReason(real)
        var third = ''
        if (brief) third = 'Witness: ' + clipDockText(brief, 54)
        else if (slice) third = '切片: ' + clipDockText(slice, 54)
        else if (reason && status !== 'verified') third = '原因: ' + clipDockText(reason, 54)
        if (third) card.appendChild(dockEl('div', 'menmen-formula-dock-real-line', third))
        pane.appendChild(card)
        shownReals++
      })
      if (reals.length && !shownReals) pane.appendChild(dockEl('div', '', '尚未自动匹配到代码实证'))
    })

    var ready = formulaDock.querySelector('.menmen-formula-dock-ready')
    if (ready) ready.textContent = data.anchored ? 'v2.0.0 · 已入库' : 'v2.0.0 · 已就绪'
  }

  function previewControlFlow (latex) {
    var src = String(latex || '')
    var flow = []
    if (/\\begin\{cases\}/.test(src)) flow.push({ kind: 'conditional', label: '[Branch]' })
    if (/\\sum(?![A-Za-z])|\\prod(?![A-Za-z])/.test(src) || /_\{\s*[A-Za-z]\s*-\s*\d|_[A-Za-z]-\d|\(\s*[tkni]\s*-\s*\d/.test(src)) {
      flow.push({ kind: 'loop', label: '[Loop]' })
    }
    return flow
  }

  function paintHeaderFlowFlags (flow) {
    if (!formulaDock) return
    var head = formulaDock.querySelector('.menmen-formula-dock-head')
    if (!head) return
    var old = head.querySelectorAll('.menmen-ast-flag')
    Array.prototype.forEach.call(old, function (el) { if (el.parentNode) el.parentNode.removeChild(el) })
    var close = head.querySelector('.menmen-formula-dock-x')
    var loop = false
    var branch = false
    ;(flow || []).forEach(function (item) {
      if (!item) return
      if (item.kind === 'loop') loop = true
      if (item.kind === 'conditional') branch = true
    })
    function add (branchFlag) {
      var el = dockEl('span', 'menmen-ast-flag' + (branchFlag ? ' is-branch' : ''), branchFlag ? '⑂ 包含分支判断' : '⟳ 包含循环迭代')
      if (close) head.insertBefore(el, close)
      else head.appendChild(el)
    }
    if (loop) add(false)
    if (branch) add(true)
  }

  function openFormulaDock (hit) {
    hideAnchorCard(false)
    dockTipBlock = formulaBlock(hit) || hit
    showFormulaTip(dockTipBlock)
    ensureDockStyle()
    var span = formulaSource(hit)
    var raw = formulaLatex(span)
    if (!raw) return
    var key = normTex(raw)
    var occ = formulaOccurrence(span, key)
    var mode = formulaDisplayMode(hit)
    var gloss = formulaGloss(span)
    var eq = ''
    var host = formulaHoverHost(hit)
    if (host && host.getAttribute) eq = host.getAttribute('data-menmen-eq') || ''
    dockRequest = {
      latexRaw: raw,
      latexNorm: key,
      displayMode: mode,
      contextGloss: gloss,
      occurrenceIndex: occ,
      equationId: eq,
      controlFlow: previewControlFlow(raw)
    }
    if (formulaDock && formulaDock.parentNode) formulaDock.parentNode.removeChild(formulaDock)
    var dock = dockEl('aside', 'menmen-formula-dock')
    var split = dockEl('div', 'menmen-formula-dock-split')
    split.addEventListener('pointerdown', function (ev) {
      ev.preventDefault()
      function move (e) {
        var ratio = (window.innerWidth - e.clientX) / window.innerWidth
        ratio = Math.max(0.28, Math.min(0.5, ratio))
        document.documentElement.style.setProperty('--menmen-dock', (ratio * 100) + '%')
        placeDockTip()
      }
      function up () {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    })
    var head = dockEl('div', 'menmen-formula-dock-head')
    head.appendChild(dockEl('div', 'menmen-formula-dock-title', '公式与代码实证'))
    var close = document.createElement('button')
    close.type = 'button'
    close.className = 'menmen-formula-dock-x'
    close.textContent = '收起'
    close.setAttribute('aria-label', '收起')
    close.addEventListener('click', closeFormulaDock)
    head.appendChild(close)
    var body = dockEl('div', 'menmen-formula-dock-body')
    var foot = dockEl('div', 'menmen-formula-dock-foot')
    var save = document.createElement('button')
    save.type = 'button'
    save.className = 'menmen-formula-dock-primary'
    save.textContent = '关联并保存'
    save.addEventListener('click', function () {
      if (!dockRequest) return
      var ready = dock.querySelector('.menmen-formula-dock-ready')
      if (ready) ready.textContent = 'v2.0.0 · 正在写入'
      var ast = document.getElementById('dock-ast')
      var form = {
        equationId: dockRequest.equationId || '',
        latexRaw: dockRequest.latexRaw,
        latexNorm: dockRequest.latexNorm,
        displayMode: dockRequest.displayMode,
        occurrenceIndex: dockRequest.occurrenceIndex,
        algorithmLabel: (dock.querySelector('#dock-algo-label') || {}).value || '',
        functionLabel: (dock.querySelector('#dock-fn-label') || {}).value || '',
        algorithms: (function () {
          var list = []
          var primaryLabel = (dock.querySelector('#dock-algo-label') || {}).value || ''
          var primaryFn = (dock.querySelector('#dock-fn-label') || {}).value || ''
          if (String(primaryLabel).trim() || String(primaryFn).trim()) {
            list.push({ label: primaryLabel, functionKey: primaryFn, schemeType: 'DEFAULT', primary: true })
          }
          var rows = dock.querySelectorAll('.menmen-solver-row')
          Array.prototype.forEach.call(rows, function (row) {
            var schemeEl = row.querySelector('[data-field="schemeType"]')
            var labelEl = row.querySelector('[data-field="label"]')
            var keyEl = row.querySelector('[data-field="functionKey"]')
            list.push({
              label: labelEl ? labelEl.value : '',
              functionKey: keyEl ? keyEl.value : '',
              schemeType: schemeEl ? schemeEl.value : 'FDM',
              primary: false
            })
          })
          return list
        })(),
        knowledgeType: (function () {
          var el = dock.querySelector('#dock-knowledge-type')
          var val = el && el.value ? String(el.value) : ''
          return val || null
        })(),
        flowLine: ast && ast._flowLine || '',
        operators: ast && ast._operators || [],
        astLayout: ast && ast._layout || [],
        astTree: ast && ast._astTree || null,
        canEdit: formulaCanEdit()
      }
      console.log('[menmen-formula-save]', form)
      postToHost({ type: 'menmen-formula-save-request', payload: form })
    })
    var reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'menmen-formula-dock-ghost'
    reset.textContent = '取消/重置'
    reset.addEventListener('click', function () {
      var kt = dock.querySelector('#dock-knowledge-type')
      if (kt) {
        kt.value = ''
        delete kt.dataset.dirty
      }
      closeFormulaDock()
    })
    foot.appendChild(save)
    foot.appendChild(reset)
    foot.appendChild(dockEl('div', 'menmen-formula-dock-ready', 'v2.0.0 · 已就绪'))
    dock.appendChild(split)
    dock.appendChild(head)
    dock.appendChild(body)
    dock.appendChild(foot)
    var nav = document.querySelector('.navbar')
    var topPx = nav && nav.getBoundingClientRect ? Math.max(0, Math.round(nav.getBoundingClientRect().bottom)) : 0
    dock.style.top = topPx + 'px'
    dock.style.bottom = 'auto'
    dock.style.height = 'calc(100vh - ' + topPx + 'px)'
    document.body.appendChild(dock)
    document.body.classList.add('menmen-formula-dock-open')
    formulaDock = dock
    paintHeaderFlowFlags(dockRequest.controlFlow)
    placeDockTip()
    requestAnimationFrame(placeDockTip)
    fillFormulaDock(dockRequest)
    postToHost({ type: 'menmen-formula-dock-open', latexRaw: raw, displayMode: mode, contextGloss: gloss, occurrenceIndex: occ, equationId: eq })
  }

  function stripMathJaxMenu () {
    var nodes = document.querySelectorAll('.MathJax, .MathJax_Display, .MathJax_SVG, .MathJax_SVG_Display, .mjx-chtml, .MJXc-display')
    Array.prototype.forEach.call(nodes, function (el) {
      el.oncontextmenu = function (ev) {
        if (ev && ev.preventDefault) ev.preventDefault()
        return false
      }
    })
  }

  function hideMathJaxMenu () {
    var frame = document.getElementById('MathJax_MenuFrame')
    if (frame && frame.parentNode) frame.parentNode.removeChild(frame)
    var menus = document.querySelectorAll('.MathJax_Menu')
    Array.prototype.forEach.call(menus, function (node) {
      if (node.parentNode) node.parentNode.removeChild(node)
    })
  }

  function openLeanMenu (e, hit) {
    var old = document.getElementById('menmen-lean-menu')
    if (old && old.parentNode) old.parentNode.removeChild(old)
    var proof = formulaMarked(hit, 'data-menmen-proof')
    var equationId = formulaMarked(hit, 'data-menmen-eq')
    var sorry = proof === '1'
    var verified = 0
    for (var i = 0; i < formulaBadges.length; i++) {
      if (formulaBadges[i] && equationId && formulaBadges[i].equationId === equationId) {
        verified = Number(formulaBadges[i].verifiedCount || 0)
        break
      }
    }
    var menu = document.createElement('div')
    menu.id = 'menmen-lean-menu'
    menu.style.cssText = 'position:fixed;z-index:80;min-width:280px;max-width:360px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.12);padding:4px 0;font-size:13px;'
    function item (title, subtitle, status, fn) {
      var b = document.createElement('button')
      b.type = 'button'
      b.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:12px;width:100%;text-align:left;border:0;background:transparent;padding:8px 12px;cursor:pointer;'
      var left = document.createElement('span')
      var name = document.createElement('span')
      name.textContent = title
      name.style.cssText = 'display:block;font-size:13px;line-height:1.3;'
      left.appendChild(name)
      if (subtitle) {
        var sub = document.createElement('span')
        sub.textContent = subtitle
        sub.style.cssText = 'display:block;margin-top:2px;color:#6b7280;font-size:11px;line-height:1.3;'
        left.appendChild(sub)
      }
      b.appendChild(left)
      if (status) {
        var right = document.createElement('span')
        right.textContent = status
        right.style.cssText = 'flex:none;color:#4b5563;font-size:12px;line-height:1.3;white-space:nowrap;'
        b.appendChild(right)
      }
      b.addEventListener('click', function (ev) {
        ev.stopPropagation()
        if (menu.parentNode) menu.parentNode.removeChild(menu)
        fn()
      })
      menu.appendChild(b)
    }
    item('⚙ 数学模型与实证', '算法归属 · 算子量纲 · 代码实证', verified > 0 ? ('✔ ' + verified) : '', function () { openFormulaDock(hit) })
    item(sorry ? '◐ 形式化证明 (Lean)' : '⊢ 形式化证明 (Lean)', '原始签名 · 公理审计 · 分层证明树', sorry ? '◐ 含 sorry' : '⊢ 已证', function () {
      postToHost({ type: 'menmen-formula-proof-open', equationId: equationId })
    })
    item('📋 复制 LaTeX 源码', '', '', function () {
      var raw = texOf(hit) || ''
      if (navigator.clipboard) navigator.clipboard.writeText(raw)
    })
    document.body.appendChild(menu)
    var left = Math.max(8, e.clientX)
    var top = Math.max(8, e.clientY)
    var rect = menu.getBoundingClientRect()
    if (left + rect.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - rect.width - 8)
    if (top + rect.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - rect.height - 8)
    menu.style.left = left + 'px'
    menu.style.top = top + 'px'
    setTimeout(function () {
      document.addEventListener('mousedown', function close (ev) {
        if (menu.contains(ev.target)) return
        document.removeEventListener('mousedown', close)
        if (menu.parentNode) menu.parentNode.removeChild(menu)
      })
    }, 0)
  }

  document.addEventListener('toggle', function (e) {
    var node = e.target
    if (!node || node.tagName !== 'DETAILS' || !node.open) return
    if (!node.querySelector) return
    var found = node.querySelectorAll('span.mathjax, mjx-container, .MathJax, .katex')
    if (!found.length) return
    var untypeset = false
    var collapsed = false
    Array.prototype.forEach.call(found, function (el) {
      if (el.matches && el.matches('span.mathjax')) {
        var rendered = el.querySelector && el.querySelector('mjx-container, .MathJax, .katex')
        var sibling = el.nextElementSibling
        var beside = sibling && sibling.matches && sibling.matches('.MathJax_Display, mjx-container, .katex-display, .MathJax')
        if (!rendered && !beside) untypeset = true
      }
      if (el.matches && (el.matches('mjx-container') || el.matches('.MathJax') || el.matches('.katex'))) {
        var rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) collapsed = true
      }
    })
    if (untypeset) typesetPending()
    if (collapsed && isRealHub(realHub)) {
      realHub.Queue(['Rerender', realHub, node], paintFormulaBadges)
      return
    }
    if (!untypeset) paintFormulaBadges()
  }, true)

  window.addEventListener('contextmenu', function (e) {
    var t = e.target
    if (t && t.nodeType === 3) t = t.parentElement
    if (!t || !t.closest) return
    if (anchorCard && anchorCard.contains(t)) return
    if (formulaDock && formulaDock.contains(t)) return
    var hit = t.closest(FORMULA_HIT)
    if (!hit) return
    e.preventDefault()
    e.stopPropagation()
    hideMathJaxMenu()
    setTimeout(hideMathJaxMenu, 0)
    var proof = formulaMarked(hit, 'data-menmen-proof')
    if (proof === '0' || proof === '1') {
      openLeanMenu(e, hit)
      return
    }
    openFormulaDock(hit)
  }, true)
  document.addEventListener('mousedown', function (e) {
    if (!anchorCard) return
    if (e.button !== 0) return
    var t = e.target
    if (t && anchorCard.contains(t)) return
    hideAnchorCard(geomHold)
  })
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return
    var astModal = document.getElementById('menmen-ast-modal')
    if (astModal && astModal._close) {
      astModal._close()
      return
    }
    if (formulaDock) closeFormulaDock()
    else hideAnchorCard(false)
  })
  function onViewScroll () {
    scheduleGeom()
    if (dockTipBlock) {
      if (dockTipRaf) return
      dockTipRaf = requestAnimationFrame(function () {
        dockTipRaf = 0
        placeDockTip()
      })
      return
    }
    hideFormulaTip(true)
  }
  window.addEventListener('scroll', onViewScroll, true)
  window.addEventListener('wheel', function () {
    if (dockTipBlock) {
      placeDockTip()
      return
    }
    hideFormulaTip(true)
  }, { capture: true, passive: true })
  window.addEventListener('resize', function () {
    scheduleGeom()
    schedulePinnedRelayout()
  })

  function watchPreviewLayout () {
    if (window.MutationObserver && document.body) {
      new MutationObserver(schedulePinnedRelayout).observe(document.body, { attributes: true, attributeFilter: ['class'] })
    }
    if (!window.ResizeObserver) return
    var ro = new ResizeObserver(schedulePinnedRelayout)
    var watched = []
    var attach = function () {
      var nodes = [document.querySelector('.ui-view-area'), previewRoot()]
      for (var i = 0; i < nodes.length; i++) {
        if (!nodes[i] || watched.indexOf(nodes[i]) !== -1) continue
        ro.observe(nodes[i])
        watched.push(nodes[i])
      }
    }
    attach()
    document.addEventListener('DOMContentLoaded', attach)
  }
  watchPreviewLayout()

  function scheduleMathPass () {
    var root = previewRoot()
    wrapOrphanLatexInRoot(root)
    if (domHintsMath(root)) {
      window.menmenEnsureMathJax(typesetPending)
    }
  }

  var mathRetryToken = 0
  function scheduleMathPassWithRetries () {
    var token = ++mathRetryToken
    var delays = [0, 120, 350, 700, 1500, 2800]
    delays.forEach(function (delay) {
      setTimeout(function () {
        if (token !== mathRetryToken) return
        scheduleMathPass()
      }, delay)
    })
  }

  window.menmenScheduleMathTypeset = scheduleMathPass
  window.menmenScheduleMathTypesetWithRetries = scheduleMathPassWithRetries

  function flushQueue () {
    queue.forEach(function (fn) { fn() })
    queue = []
  }

  function loadScript (src) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement('script')
      el.src = src
      el.onload = resolve
      el.onerror = reject
      document.head.appendChild(el)
    })
  }

  function mathJaxBundledInPage () {
    return !!(window.__menmenMathJaxBundled || (window.MathJax && window.MathJax.Hub && !window.MathJax.Hub.__menmenStub))
  }

  window.menmenEnsureMathJax = function (cb) {
    if (loaded && isRealHub(realHub)) {
      if (cb) cb()
      return
    }
    if (mathJaxBundledInPage() && !loaded) {
      if (captureRealHub()) {
        flushHubQueue()
        flushQueue()
        if (cb) cb()
        return
      }
      loading = true
      var waitBundled = 0
      var waitTimer = setInterval(function () {
        waitBundled++
        if (captureRealHub()) {
          clearInterval(waitTimer)
          loading = false
          flushHubQueue()
          flushQueue()
        } else if (waitBundled > 80) {
          clearInterval(waitTimer)
          loading = false
        }
      }, 100)
      if (cb) queue.push(cb)
      return
    }
    if (cb) queue.push(cb)
    if (loading) return
    loading = true

    var base = serverBase()
    var configSrc = base + '/js/mathjax-config-extra.js'
    var scripts = [
      base + '/build/MathJax/MathJax.js',
      base + '/build/MathJax/config/TeX-AMS-MML_HTMLorMML.js',
      base + '/build/MathJax/config/Safe.js'
    ]

    loadScript(configSrc).then(function () {
      removeStubHub()
      return scripts.reduce(function (chain, src) {
        return chain.then(function () { return loadScript(src) })
      }, Promise.resolve())
    }).then(function () {
      if (!captureRealHub()) {
        throw new Error('MathJax Hub unavailable after script load')
      }
      flushHubQueue()
      flushQueue()
    }).catch(function (err) {
      loading = false
      loaded = false
      realHub = null
      installHubQueue()
      console.warn('menmen: MathJax load failed', err)
      if (window.viewAjaxCallback) window.viewAjaxCallback()
    })
  }

  function shouldEagerLoadMathJax () {
    return !!(window.__menmenNeedsMathJax || window.__menmenCustomUI)
  }

  function watchPreview () {
    var attached = false
    function attach () {
      var doc = previewRoot()
      if (!doc) {
        setTimeout(attach, 150)
        return
      }
      if (attached) return
      attached = true
      var debounce = null
      function bump () {
        clearTimeout(debounce)
        debounce = setTimeout(scheduleMathPass, 80)
      }
      var obs = new MutationObserver(function () {
        bump()
      })
      obs.observe(doc, { childList: true, subtree: true, characterData: true })
      scheduleMathPass()
    }
    attach()
  }

  document.addEventListener('DOMContentLoaded', function () {
    installHubQueue()
    watchPreview()
    scheduleMathPassWithRetries()
    if (shouldEagerLoadMathJax()) {
      window.menmenEnsureMathJax(typesetPending)
    }
  })

  if (shouldEagerLoadMathJax()) {
    window.menmenEnsureMathJax(function () {})
  }

  function setupHostMathBridge () {
    function handleHostMathMessage (e) {
      var data = e.data
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data)
        } catch (err) {
          return
        }
      }
      if (!data || typeof data.type !== 'string') return
      if (data.type === 'menmen-math-typeset') {
        scheduleMathPassWithRetries()
      }
      if (data.type === 'menmen-formula-badges') {
        formulaBadges = Array.isArray(data.badges) ? data.badges : []
        paintFormulaBadges()
      }
      if (data.type === 'menmen-operator-spec-result') {
        if (data.ok && data.op) {
          operatorImpl['spec:' + data.op] = data.articleId != null ? String(data.articleId) : ''
          if (typeof refreshOpenAst === 'function') refreshOpenAst()
          showDockToast(data.created === false ? '正在打开已有规范文档...' : ('已为' + (data.title || data.op) + '创建算法文档，正在打开...'))
        } else {
          showDockToast(data.message || '创建规范文档失败')
          if (typeof refreshOpenAst === 'function') refreshOpenAst()
        }
      }
      if (data.type === 'menmen-formula-anchor-result') {
        if (data.ok) {
          if (Array.isArray(data.operators)) rememberOperatorImpl(data.operators)
          if (typeof refreshOpenAst === 'function') refreshOpenAst()
          formulaBadges = formulaBadges.concat([{
            equationId: data.equationId || '',
            latexNorm: data.latexNorm || '',
            occurrenceIndex: data.occurrenceIndex,
            verifiedCount: 0,
            counterexampleCount: 0,
            anchored: true
          }])
          paintFormulaBadges()
          if (anchorFormula && data.equationId) {
            anchorFormula.setAttribute('data-menmen-eq', data.equationId)
          }
          setAnchorStatus('已写入公式库', true)
        } else {
          setAnchorStatus(data.message || '入库失败', false)
        }
        if (formulaDock) {
          var ready = formulaDock.querySelector('.menmen-formula-dock-ready')
          if (ready) ready.textContent = data.ok ? 'v2.0.0 · 已入库' : 'v2.0.0 · 写入失败'
          showDockToast(data.ok ? '已入库' : (data.message || '入库失败'))
        }
      }
      if (data.type === 'menmen-formula-dock-data') {
        if (formulaDock) fillFormulaDock(data)
      }
      if (data.type === 'menmen-formula-geom-release') {
        geomHold = false
        if (!anchorCard) {
          anchorFormula = null
          postFormulaGeom(null, false)
        }
      }
    }
    window.addEventListener('message', handleHostMathMessage)
    document.addEventListener('message', handleHostMathMessage)
  }
  setupHostMathBridge()

  if (window.ReactNativeWebView) {
    document.addEventListener('DOMContentLoaded', function () {
      scheduleMathPassWithRetries()
      setTimeout(scheduleMathPassWithRetries, 1200)
      setTimeout(scheduleMathPassWithRetries, 3500)
    })
  }
})()
