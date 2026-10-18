/* menmen: 预览区图片双击放大 + 滚轮缩放 + 拖动平移（footer 独立加载） */
(function () {
  var overlay = null
  var wheelHandler = null
  var panWinMove = null
  var panWinUp = null
  var bound = false
  var ZOOM_MIN = 0.25
  var ZOOM_MAX = 16

  function isZoomable (img) {
    if (!img || img.tagName !== 'IMG') return false
    if (img.closest('.menmen-ink-pad, .menmen-ink-overlay, .menmen-img-lightbox')) return false
    if (img.classList.contains('emoji')) return false
    var canEditDrawio = Boolean(window.__menmenDrawio && typeof window.__menmenDrawio.canEdit === 'function' && window.__menmenDrawio.canEdit())
    if (img.classList.contains('menmen-drawio-editable') && canEditDrawio) return false
    var src = (img.getAttribute('src') || '').trim()
    if (!src || /^data:image\/svg/i.test(src)) return false
    var rect = img.getBoundingClientRect()
    if (rect.width > 0 && rect.width < 20 && rect.height > 0 && rect.height < 20) return false
    return true
  }

  function closeLightbox () {
    if (!overlay) return
    if (wheelHandler) {
      overlay.removeEventListener('wheel', wheelHandler)
      wheelHandler = null
    }
    if (panWinMove) {
      window.removeEventListener('pointermove', panWinMove, true)
      window.removeEventListener('mousemove', panWinMove, true)
      window.removeEventListener('touchmove', panWinMove, true)
      panWinMove = null
    }
    if (panWinUp) {
      window.removeEventListener('pointerup', panWinUp, true)
      window.removeEventListener('pointercancel', panWinUp, true)
      window.removeEventListener('mouseup', panWinUp, true)
      window.removeEventListener('touchend', panWinUp, true)
      window.removeEventListener('touchcancel', panWinUp, true)
      panWinUp = null
    }
    overlay.remove()
    overlay = null
    document.body.classList.remove('menmen-img-lightbox-open')
    document.removeEventListener('keydown', onKeydown)
  }

  function onKeydown (e) {
    if (e.key === 'Escape') closeLightbox()
  }

  function pointFromEvent (e) {
    if (e.touches && e.touches.length) {
      return { x: e.touches[0].clientX, y: e.touches[0].clientY, id: 'touch' }
    }
    if (e.changedTouches && e.changedTouches.length) {
      return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY, id: 'touch' }
    }
    return { x: e.clientX, y: e.clientY, id: e.pointerId != null ? e.pointerId : 'mouse' }
  }

  function touchPairDistance (touches) {
    if (!touches || touches.length < 2) return 0
    var dx = touches[0].clientX - touches[1].clientX
    var dy = touches[0].clientY - touches[1].clientY
    return Math.hypot(dx, dy)
  }

  function touchPairMid (touches) {
    return {
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2
    }
  }

  function attachLightboxPanZoom (stage, panEl, overlayEl, panZoomOpts) {
    panZoomOpts = panZoomOpts || {}
    var scale = typeof panZoomOpts.initialScale === 'number' ? panZoomOpts.initialScale : 1
    var panX = typeof panZoomOpts.initialPanX === 'number' ? panZoomOpts.initialPanX : 0
    var panY = typeof panZoomOpts.initialPanY === 'number' ? panZoomOpts.initialPanY : 0
    var drag = null
    var pinch = null
    var moved = false

    function applyView () {
      panEl.style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + scale + ')'
    }

    function setGrabbing (on) {
      overlayEl.style.cursor = on ? 'grabbing' : 'grab'
      panEl.style.cursor = overlayEl.style.cursor
    }

    function zoomAt (clientX, clientY, nextScale) {
      nextScale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextScale))
      if (nextScale === scale) return
      var stageRect = stage.getBoundingClientRect()
      var cx = stageRect.left + stageRect.width / 2 + panX
      var cy = stageRect.top + stageRect.height / 2 + panY
      var ratio = nextScale / scale
      panX += (clientX - cx) * (1 - ratio)
      panY += (clientY - cy) * (1 - ratio)
      scale = nextScale
      applyView()
    }

    wheelHandler = function (e) {
      e.preventDefault()
      e.stopPropagation()
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0) {
        panX -= e.deltaX
        panY -= e.deltaY
        applyView()
        return
      }
      var step = e.deltaY > 0 ? 0.9 : 1.1
      zoomAt(e.clientX, e.clientY, scale * step)
    }
    overlayEl.addEventListener('wheel', wheelHandler, { passive: false })

    function onPointerDown (e) {
      if (e.target && e.target.closest && e.target.closest('.menmen-img-lightbox-close')) return
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault()
        e.stopPropagation()
        drag = null
        var mid0 = touchPairMid(e.touches)
        pinch = { lastDist: touchPairDistance(e.touches), lastMid: mid0 }
        moved = false
        setGrabbing(true)
        return
      }
      if (e.button != null && e.button !== 0 && !(e.touches && e.touches.length)) return
      e.preventDefault()
      e.stopPropagation()
      pinch = null
      var pt = pointFromEvent(e)
      drag = { id: pt.id, x: pt.x, y: pt.y, panX: panX, panY: panY }
      moved = false
      if (e.pointerId != null) {
        try { stage.setPointerCapture(e.pointerId) } catch (err) { /* noop */ }
      }
      setGrabbing(true)
    }

    function onPointerMove (e) {
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault()
        e.stopPropagation()
        if (!pinch) {
          pinch = {
            lastDist: touchPairDistance(e.touches),
            lastMid: touchPairMid(e.touches)
          }
        }
        var dist = touchPairDistance(e.touches)
        var mid = touchPairMid(e.touches)
        if (pinch.lastDist > 0) {
          zoomAt(mid.x, mid.y, scale * (dist / pinch.lastDist))
        }
        if (pinch.lastMid) {
          panX += mid.x - pinch.lastMid.x
          panY += mid.y - pinch.lastMid.y
          applyView()
        }
        pinch.lastDist = dist
        pinch.lastMid = mid
        moved = true
        return
      }
      if (!drag) return
      var pt = pointFromEvent(e)
      if (pt.id !== 'touch' && drag.id !== 'mouse' && pt.id !== drag.id) return
      e.preventDefault()
      e.stopPropagation()
      var dx = pt.x - drag.x
      var dy = pt.y - drag.y
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true
      panX = drag.panX + dx
      panY = drag.panY + dy
      applyView()
    }

    function endDrag (e) {
      if (e.touches && e.touches.length >= 2) return
      pinch = null
      if (!drag) {
        setGrabbing(false)
        return
      }
      var pt = e ? pointFromEvent(e) : null
      if (pt && pt.id !== 'touch' && drag.id !== 'mouse' && pt.id !== drag.id) return
      drag = null
      setGrabbing(false)
      if (e && e.pointerId != null) {
        try { stage.releasePointerCapture(e.pointerId) } catch (err) { /* noop */ }
      }
      if (moved) {
        window.setTimeout(function () { moved = false }, 0)
      }
    }

    setGrabbing(false)
    applyView()
    var opts = { capture: true, passive: false }
    stage.addEventListener('pointerdown', onPointerDown, opts)
    stage.addEventListener('mousedown', onPointerDown, opts)
    stage.addEventListener('touchstart', onPointerDown, opts)
    panWinMove = onPointerMove
    panWinUp = endDrag
    window.addEventListener('pointermove', panWinMove, opts)
    window.addEventListener('mousemove', panWinMove, opts)
    window.addEventListener('touchmove', panWinMove, opts)
    window.addEventListener('pointerup', panWinUp, opts)
    window.addEventListener('pointercancel', panWinUp, opts)
    window.addEventListener('mouseup', panWinUp, opts)
    window.addEventListener('touchend', panWinUp, opts)
    window.addEventListener('touchcancel', panWinUp, opts)
    overlayEl.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.menmen-img-lightbox-close')) return
      if (!moved) return
      e.preventDefault()
      e.stopPropagation()
      moved = false
    }, true)
  }

  function mountLightbox (fillPanEl, resolvePanZoomOpts) {
    closeLightbox()
    overlay = document.createElement('div')
    overlay.className = 'menmen-img-lightbox'
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    var closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'menmen-img-lightbox-close'
    closeBtn.setAttribute('aria-label', '关闭')
    closeBtn.textContent = '\u00d7'
    var stage = document.createElement('div')
    stage.className = 'menmen-img-lightbox-stage'
    var panEl = document.createElement('div')
    panEl.className = 'menmen-img-lightbox-pan'
    fillPanEl(panEl)
    overlay.appendChild(closeBtn)
    stage.appendChild(panEl)
    overlay.appendChild(stage)
    document.body.appendChild(overlay)
    document.body.classList.add('menmen-img-lightbox-open')

    var panZoomOpts = resolvePanZoomOpts ? resolvePanZoomOpts(panEl, stage) : {}
    if (panZoomOpts && typeof panZoomOpts.then === 'function') {
      panZoomOpts.then(function (opts) {
        attachLightboxPanZoom(stage, panEl, overlay, opts || {})
      }).catch(function () {
        attachLightboxPanZoom(stage, panEl, overlay, {})
      })
    } else {
      attachLightboxPanZoom(stage, panEl, overlay, panZoomOpts || {})
    }

    function dropStrayLightboxes () {
      if (!overlay) return
      var boxes = document.querySelectorAll('.menmen-img-lightbox')
      for (var i = 0; i < boxes.length; i++) {
        if (boxes[i] !== overlay) boxes[i].remove()
      }
      document.body.classList.add('menmen-img-lightbox-open')
    }
    if (typeof queueMicrotask === 'function') queueMicrotask(dropStrayLightboxes)
    setTimeout(dropStrayLightboxes, 0)

    function onClose (e) {
      e.preventDefault()
      e.stopPropagation()
      closeLightbox()
    }
    closeBtn.addEventListener('pointerdown', onClose, true)
    closeBtn.addEventListener('click', onClose, true)
    stage.addEventListener('dblclick', function (e) {
      e.stopPropagation()
      closeLightbox()
    })
    document.addEventListener('keydown', onKeydown)
  }

  function findMermaidPre (el) {
    if (!el || !el.closest) return null
    var pre = el.closest('pre.mermaid')
    if (!pre) return null
    if (pre.querySelector('svg')) return pre
    if (pre.getAttribute('data-menmen-mermaid-source')) return pre
    return null
  }

  function renderMermaidLightboxWrap (code) {
    if (typeof window.renderMenmenMermaidHtml !== 'function') {
      return Promise.reject(new Error('mermaid renderer unavailable'))
    }
    return window.renderMenmenMermaidHtml(code).then(function (res) {
      var wrap = document.createElement('div')
      wrap.className = 'menmen-img-lightbox-svg'
      wrap.setAttribute('data-menmen-mermaid', '1')
      wrap.innerHTML = res.svg
      var svgEl = wrap.querySelector('svg')
      if (svgEl) {
        var vb = svgEl.getAttribute('viewBox')
        if (vb) svgEl.setAttribute('data-menmen-original-vb', vb)
      }
      if (res.bindFunctions) res.bindFunctions(wrap)
      return wrap
    })
  }

  function openLightbox (img) {
    mountLightbox(function (panEl) {
      var big = document.createElement('img')
      big.src = img.currentSrc || img.src
      big.alt = img.alt || ''
      big.draggable = false
      panEl.appendChild(big)
    })
  }

  var MERMAID_LAYOUT_FONT = '"Source Sans Pro", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'

  function numAttr (el, name) {
    return parseFloat(el.getAttribute(name) || '0') || 0
  }

  var MERMAID_NODE_LABEL_PAD_X = 12
  var MERMAID_NODE_LABEL_PAD_Y = 14

  function nodeLabelUsesLineBreaks (inner) {
    if (inner.querySelector('br')) return true
    return /<br[\s/>]/i.test(inner.innerHTML || '')
  }

  function resolveNodeLabelNowrap (inner, nowrap) {
    if (nowrap === false) return false
    return !nodeLabelUsesLineBreaks(inner)
  }

  function applyMermaidNodeLabelLayoutStyles (el, nowrap) {
    el.style.fontFamily = MERMAID_LAYOUT_FONT
    el.style.maxWidth = 'none'
    el.style.width = 'max-content'
    el.style.height = 'auto'
    el.style.minHeight = '0'
    el.style.maxHeight = 'none'
    el.style.margin = '0'
    el.style.padding = '0'
    el.style.boxSizing = 'border-box'
    el.style.whiteSpace = nowrap ? 'nowrap' : 'normal'
    el.style.overflow = 'visible'
    el.style.lineHeight = '1.3'
    el.style.textAlign = 'center'
  }

  function applyMermaidNodeForeignObjectInnerStyles (inner, nowrap) {
    var nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
    inner.style.fontFamily = MERMAID_LAYOUT_FONT
    inner.style.display = 'flex'
    inner.style.flexDirection = 'column'
    inner.style.alignItems = 'center'
    inner.style.justifyContent = 'center'
    inner.style.width = '100%'
    inner.style.height = '100%'
    inner.style.padding = (MERMAID_NODE_LABEL_PAD_Y / 2) + 'px ' + (MERMAID_NODE_LABEL_PAD_X / 2) + 'px'
    inner.style.boxSizing = 'border-box'
    inner.style.overflow = 'visible'
    inner.style.margin = '0'
    inner.style.textAlign = 'center'
    inner.style.lineHeight = '1.3'
    inner.querySelectorAll('.nodeLabel, .nodeLabel span, p').forEach(function (el) {
      el.style.display = 'block'
      el.style.width = 'auto'
      el.style.maxWidth = '100%'
      el.style.margin = '0'
      el.style.padding = '0'
      el.style.textAlign = 'center'
      el.style.whiteSpace = nowrapLabel ? 'nowrap' : 'pre-line'
      el.style.lineHeight = '1.3'
    })
  }

  function readNodeForeignObjectContentWidth (inner) {
    var w = 0
    inner.querySelectorAll('.nodeLabel').forEach(function (lab) {
      w = Math.max(w, lab.scrollWidth, lab.offsetWidth)
    })
    if (w === 0) {
      w = Math.max(inner.scrollWidth, inner.offsetWidth)
    }
    return w
  }

  var NODE_SHAPE_SELECTOR =
    'path.label-container, path.basic, path.node-bkg, rect.basic, rect.label-container, polygon'

  function measureForeignObjectLabel (_fo, inner, nowrap) {
    var nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
    var probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.position = 'fixed'
    probe.style.left = '-12000px'
    probe.style.top = '0'
    probe.style.visibility = 'hidden'
    probe.style.pointerEvents = 'none'
    probe.style.boxSizing = 'border-box'
    probe.style.fontFamily = MERMAID_LAYOUT_FONT
    probe.style.fontSize = '14px'
    probe.style.lineHeight = '1.3'
    probe.style.width = 'max-content'
    probe.style.maxWidth = 'none'
    var clone = inner.cloneNode(true)
    probe.appendChild(clone)
    document.body.appendChild(probe)
    clone.querySelectorAll('p, span, b, i, strong').forEach(function (el) {
      el.style.margin = '0'
      el.style.padding = '0'
    })
    applyMermaidNodeLabelLayoutStyles(clone, nowrapLabel)
    clone.style.display = 'block'
    clone.style.width = 'max-content'
    clone.style.height = 'auto'
    clone.style.padding = '0'
    clone.style.boxSizing = 'border-box'
    clone.querySelectorAll('.nodeLabel, .nodeLabel span').forEach(function (el) {
      el.style.display = 'block'
      el.style.width = 'max-content'
      el.style.maxWidth = 'none'
      el.style.whiteSpace = nowrapLabel ? 'nowrap' : 'pre-line'
    })
    var w = 0
    var h = 0
    var labels = clone.querySelectorAll('.nodeLabel')
    if (labels.length) {
      labels.forEach(function (lab) {
        w = Math.max(w, lab.scrollWidth, lab.offsetWidth)
        h = Math.max(h, lab.scrollHeight, lab.offsetHeight)
      })
    } else {
      w = clone.scrollWidth
      h = clone.scrollHeight
    }
    h = Math.max(h, clone.scrollHeight, clone.offsetHeight)
    probe.remove()
    return { w: Math.min(w, 12000), h: Math.min(h, 8000) }
  }

  function readNodeForeignObjectContentHeight (inner) {
    var h = inner.scrollHeight
    inner.querySelectorAll('.nodeLabel').forEach(function (lab) {
      h = Math.max(h, lab.scrollHeight, lab.offsetHeight)
    })
    return h
  }

  function readNodeHalfPadding (nodeG, fo) {
    var shape = nodeG.querySelector('path.label-container, path.basic, path.node-bkg')
    if (!shape || !fo) return 8
    try {
      var sb = shape.getBBox()
      var fb = fo.getBBox()
      var px = (sb.width - fb.width) / 2
      var py = (sb.height - fb.height) / 2
      if (px >= 2 && py >= 2 && px <= 120 && py <= 120) {
        return Math.round((px + py) / 2)
      }
    } catch (err) { /* skip */ }
    return 8
  }

  function syncMermaidLabelGroupTransform (fo, labelW, labelH) {
    var parent = fo.parentElement
    if (!parent || parent.localName !== 'g') return
    var tr = parent.getAttribute('transform') || ''
    if (!/translate\s*\(/i.test(tr)) return
    parent.setAttribute('transform', 'translate(' + (-labelW / 2) + ', ' + (-labelH / 2) + ')')
  }

  function syncNodeBackgroundShape (nodeG, labelW, labelH, halfPad) {
    var boxW = labelW + halfPad * 2
    var boxH = labelH + halfPad * 2
    nodeG.querySelectorAll('path.label-container, path.basic, path.node-bkg, polygon').forEach(function (shape) {
      var prevTransform = shape.getAttribute('transform')
      var base = getShapeBaseBBox(shape)
      if (!base) return
      var sx = boxW / base.w
      var sy = boxH / base.h
      if (!(sx > 0.012 && sy > 0.012 && sx < 24 && sy < 24)) {
        if (prevTransform) shape.setAttribute('transform', prevTransform)
        return
      }
      shape.setAttribute(
        'transform',
        'translate(' + (-boxW / 2) + ', ' + (-boxH / 2) + ') scale(' + sx + ' ' + sy + ')'
      )
      shape.setAttribute('data-menmen-expanded', '1')
    })
    nodeG.querySelectorAll('rect.basic, rect.label-container').forEach(function (rect) {
      rect.setAttribute('x', String(-boxW / 2))
      rect.setAttribute('y', String(-boxH / 2))
      rect.setAttribute('width', String(boxW))
      rect.setAttribute('height', String(boxH))
      rect.removeAttribute('transform')
    })
  }

  function getShapeBaseBBox (shape) {
    var cached = shape.getAttribute('data-menmen-base-bbox')
    if (cached) {
      var p = cached.split(',').map(parseFloat)
      if (p.length >= 4 && p.every(function (n) { return Number.isFinite(n) })) {
        return { x: p[0], y: p[1], w: p[2], h: p[3] }
      }
    }
    var prevTransform = shape.getAttribute('transform')
    shape.removeAttribute('transform')
    var bb
    try { bb = shape.getBBox() } catch (err) {
      if (prevTransform) shape.setAttribute('transform', prevTransform)
      return null
    }
    if (!(bb.width > 0 && bb.height > 0)) {
      if (prevTransform) shape.setAttribute('transform', prevTransform)
      return null
    }
    shape.setAttribute('data-menmen-base-bbox', bb.x + ',' + bb.y + ',' + bb.width + ',' + bb.height)
    if (prevTransform) shape.setAttribute('transform', prevTransform)
    return { x: bb.x, y: bb.y, w: bb.width, h: bb.height }
  }

  function expandForeignObjectToContent (fo, shapeSelector, nowrap) {
    if (nowrap === undefined) nowrap = true
    var inner = fo.querySelector('div') || fo.querySelector('span')
    if (!inner) return
    var nodeG = shapeSelector ? fo.closest('g.node') : null
    var halfPad = nodeG ? readNodeHalfPadding(nodeG, fo) : 0
    var nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
    applyMermaidNodeLabelLayoutStyles(inner, nowrapLabel)
    var measured = measureForeignObjectLabel(fo, inner, nowrapLabel)
    var needW = Math.ceil(measured.w + MERMAID_NODE_LABEL_PAD_X)
    var needH = Math.ceil(measured.h + MERMAID_NODE_LABEL_PAD_Y)
    if (nodeG && shapeSelector) {
      fo.setAttribute('x', '0')
      fo.setAttribute('y', '0')
      fo.setAttribute('width', String(needW))
      fo.setAttribute('height', String(needH))
      fo.style.overflow = 'visible'
      applyMermaidNodeForeignObjectInnerStyles(inner, nowrapLabel)
      var contentH = readNodeForeignObjectContentHeight(inner)
      if (contentH + MERMAID_NODE_LABEL_PAD_Y > needH) {
        needH = Math.ceil(contentH + MERMAID_NODE_LABEL_PAD_Y)
        fo.setAttribute('height', String(needH))
      }
      var contentW = readNodeForeignObjectContentWidth(inner)
      var tightW = Math.ceil(contentW + MERMAID_NODE_LABEL_PAD_X)
      if (tightW > 0 && tightW < needW) {
        needW = tightW
        fo.setAttribute('width', String(needW))
      }
      syncMermaidLabelGroupTransform(fo, needW, needH)
      syncNodeBackgroundShape(nodeG, needW, needH, halfPad)
      return
    }
    var w = numAttr(fo, 'width')
    var h = numAttr(fo, 'height')
    var x0 = numAttr(fo, 'x')
    var y0 = numAttr(fo, 'y')
    var cx = x0 + w / 2
    var cy = y0 + h / 2
    fo.setAttribute('width', String(needW))
    fo.setAttribute('height', String(needH))
    fo.setAttribute('x', String(cx - needW / 2))
    fo.setAttribute('y', String(cy - needH / 2))
    fo.style.overflow = 'hidden'
  }

  function parseViewBoxString (vb) {
    if (!vb) return null
    var parts = vb.trim().split(/[\s,]+/).map(parseFloat)
    if (parts.length < 4 || parts.some(function (n) { return !Number.isFinite(n) })) return null
    return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
  }

  function padMermaidViewBoxFromOriginal (svg) {
    if (svg.getAttribute('data-menmen-vb-padded') === '1') return
    var orig = parseViewBoxString(svg.getAttribute('data-menmen-original-vb') || svg.getAttribute('viewBox'))
    if (!orig) return
    var pad = 32
    svg.setAttribute('viewBox', (orig.x - pad) + ' ' + (orig.y - pad) + ' ' + (orig.w + pad * 2) + ' ' + (orig.h + pad * 2))
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    svg.setAttribute('data-menmen-vb-padded', '1')
  }

  function getMermaidSvgNaturalSize (svg) {
    padMermaidViewBoxFromOriginal(svg)
    var vb = svg.viewBox && svg.viewBox.baseVal
    if (vb && vb.width > 0 && vb.height > 0) return { w: vb.width, h: vb.height }
    var parsed = parseViewBoxString(svg.getAttribute('data-menmen-original-vb'))
    if (parsed) return { w: parsed.w, h: parsed.h }
    return { w: 0, h: 0 }
  }

  function applyMenmenMermaidPostRender (rootEl) {
    if (!rootEl || !rootEl.querySelector) return
    var svg = rootEl.querySelector('svg')
    if (!svg) return
    if (svg.getAttribute('data-menmen-layout-done') !== '1') {
      svg.querySelectorAll('g.node .nodeLabel, g.node .nodeLabel span').forEach(function (el) {
        applyMermaidNodeLabelLayoutStyles(el, true)
      })
      svg.querySelectorAll('.edgeLabel, .edgeLabel span, .edgeLabel foreignObject div').forEach(function (el) {
        applyMermaidNodeLabelLayoutStyles(el, false)
      })
      svg.querySelectorAll('g.node').forEach(function (nodeG) {
        var fo = nodeG.querySelector('foreignObject')
        if (fo) expandForeignObjectToContent(fo, NODE_SHAPE_SELECTOR)
      })
      svg.querySelectorAll('.edgeLabel foreignObject').forEach(function (fo) {
        expandForeignObjectToContent(fo, null, false)
      })
      svg.querySelectorAll('.cluster-label p, .cluster-label span, .cluster-label .nodeLabel').forEach(function (el) {
        el.style.margin = '0'
        el.style.padding = '0'
        el.style.lineHeight = '1.35'
      })
      svg.setAttribute('data-menmen-layout-done', '1')
    }
    var defs = svg.querySelector('defs')
    if (defs) {
      var endId = null
      defs.querySelectorAll('marker').forEach(function (marker) {
        var id = marker.getAttribute('id') || ''
        if (/flowchart.*pointEnd|pointEnd|arrowhead|arrow-end/i.test(id)) endId = id
      })
      if (!endId) {
        var fallback = defs.querySelector('marker[orient="auto"], marker[markerUnits="userSpaceOnUse"]')
        if (fallback) endId = fallback.getAttribute('id')
      }
      if (endId) {
        var markerUrl = 'url(#' + endId + ')'
        svg.querySelectorAll('path.flowchart-link, g.edgePath path, g.edgePaths path').forEach(function (path) {
          if (!path.getAttribute('marker-end')) path.setAttribute('marker-end', markerUrl)
          if (!path.getAttribute('stroke')) path.setAttribute('stroke', '#333333')
          path.setAttribute('fill', 'none')
        })
      }
    }
    padMermaidViewBoxFromOriginal(svg)
    svg.removeAttribute('style')
    svg.removeAttribute('width')
    svg.removeAttribute('height')
    svg.style.display = 'block'
    svg.style.margin = '0 auto'
    svg.style.width = '100%'
    svg.style.maxWidth = '100%'
    svg.style.height = 'auto'
    svg.style.overflow = 'visible'
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  }

  function applyMenmenMermaidLightboxPostRender (rootEl) {
    if (typeof window.__menmenApplyMermaidLightboxLayout === 'function') {
      window.__menmenApplyMermaidLightboxLayout(rootEl)
      return
    }
    if (!rootEl || !rootEl.querySelector) return
    var svg = rootEl.querySelector('svg')
    if (!svg) return
    applyMenmenMermaidPostRender(rootEl)
  }

  function cloneMermaidSvgForLightbox (sourceSvg) {
    return sourceSvg.cloneNode(true)
  }

  function computeMermaidLightboxFitScale (panEl, stage) {
    if (typeof window.computeMermaidLightboxPanZoomOpts === 'function') {
      return window.computeMermaidLightboxPanZoomOpts(panEl, stage)
    }
    var wrap = panEl.querySelector('.menmen-img-lightbox-svg')
    var svg = wrap && wrap.querySelector('svg')
    if (!wrap || !svg) return {}
    wrap.style.display = 'inline-flex'
    wrap.style.alignItems = 'center'
    wrap.style.justifyContent = 'center'
    var contentW = wrap.offsetWidth || getMermaidSvgNaturalSize(svg).w
    var contentH = wrap.offsetHeight || getMermaidSvgNaturalSize(svg).h
    if (!(contentW > 0 && contentH > 0)) return {}
    var maxW = stage.clientWidth * 0.92
    var maxH = stage.clientHeight * 0.88
    var fit = Math.min(maxW / contentW, maxH / contentH)
    panEl.style.width = Math.ceil(contentW) + 'px'
    panEl.style.height = Math.ceil(contentH) + 'px'
    panEl.style.flexShrink = '0'
    return { initialScale: fit > 0 ? fit : 1, initialPanX: 0, initialPanY: 0 }
  }

  function openMermaidLightbox (pre) {
    var code = pre.getAttribute('data-menmen-mermaid-source')
    if (!code) {
      var svg = pre.querySelector('svg')
      if (!svg) return
      mountLightbox(function (panEl) {
        var wrap = document.createElement('div')
        wrap.className = 'menmen-img-lightbox-svg'
        wrap.appendChild(cloneMermaidSvgForLightbox(svg))
        panEl.appendChild(wrap)
      }, function (panEl, stage) {
        var wrap = panEl.querySelector('.menmen-img-lightbox-svg')
        if (wrap) {
          var layout = window.__menmenApplyMermaidLightboxLayout || applyMenmenMermaidLightboxPostRender
          layout(wrap)
        }
        return computeMermaidLightboxFitScale(panEl, stage)
      })
      return
    }
    mountLightbox(function (panEl) {
      var loading = document.createElement('div')
      loading.className = 'menmen-img-lightbox-svg menmen-mermaid-lightbox-loading'
      loading.textContent = '加载图表…'
      panEl.appendChild(loading)
    }, function (panEl, stage) {
      return renderMermaidLightboxWrap(code).then(function (wrap) {
        var loading = panEl.querySelector('.menmen-mermaid-lightbox-loading')
        if (loading) loading.replaceWith(wrap)
        else panEl.appendChild(wrap)
        var layout = window.__menmenApplyMermaidLightboxLayout || applyMenmenMermaidLightboxPostRender
        layout(wrap)
        return computeMermaidLightboxFitScale(panEl, stage)
      }).catch(function () {
        var loading = panEl.querySelector('.menmen-mermaid-lightbox-loading')
        if (loading) loading.textContent = '图表加载失败，请刷新页面后重试'
        return {}
      })
    })
  }

  function onDblClick (e) {
    if (window.__menmenCustomUI === false) return
    var root = e.target.closest('.ui-view-area, #doc, .markdown-body')
    if (!root) return
    var mermaidPre = findMermaidPre(e.target)
    if (mermaidPre && root.contains(mermaidPre)) {
      e.preventDefault()
      e.stopPropagation()
      openMermaidLightbox(mermaidPre)
      return
    }
    var img = e.target.closest('img')
    if (!img || !root.contains(img) || !isZoomable(img)) return
    e.preventDefault()
    e.stopPropagation()
    openLightbox(img)
  }

  function bind () {
    if (bound) return
    bound = true
    document.addEventListener('dblclick', onDblClick, true)
  }

  function signalReady () {
    try {
      document.dispatchEvent(new CustomEvent('menmen-lightbox-ready'))
    } catch (e) { /* IE */ }
  }

  window.__menmenImageLightbox = { open: openLightbox, openMermaid: openMermaidLightbox, close: closeLightbox }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      bind()
      signalReady()
    })
  } else {
    bind()
    signalReady()
  }
})()
