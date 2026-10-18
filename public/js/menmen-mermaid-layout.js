'use strict'

const MERMAID_LAYOUT_FONT = '"Source Sans Pro", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif'

let renderHostEl = null

function ensureMermaidMeasureFontStyle () {
  if (document.getElementById('menmen-mermaid-measure-font')) return
  const style = document.createElement('style')
  style.id = 'menmen-mermaid-measure-font'
  style.textContent = `
    #menmen-mermaid-render-host, #menmen-mermaid-render-host *,
    .markdown-body pre.mermaid .nodeLabel,
    .markdown-body pre.mermaid .nodeLabel span,
    .markdown-body pre.mermaid .edgeLabel span {
      font-family: ${MERMAID_LAYOUT_FONT} !important;
    }
  `
  document.head.appendChild(style)
}

export function getMenmenMermaidRenderHost (containerEl) {
  ensureMermaidMeasureFontStyle()
  if (!renderHostEl) {
    renderHostEl = document.createElement('div')
    renderHostEl.id = 'menmen-mermaid-render-host'
    renderHostEl.setAttribute('aria-hidden', 'true')
    Object.assign(renderHostEl.style, {
      position: 'fixed',
      left: '-12000px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      overflow: 'visible',
      fontFamily: MERMAID_LAYOUT_FONT,
      fontSize: '14px',
      lineHeight: '1.45'
    })
    document.body.appendChild(renderHostEl)
  }
  const hostW = getMenmenMermaidRenderHostWidth(containerEl)
  renderHostEl.style.width = `${hostW}px`
  renderHostEl.style.maxWidth = `${hostW}px`
  return renderHostEl
}

/** Mermaid 按容器宽度排版；过宽会把 TD 图撑满巨大画布，预览再 width:100% 显得特别大 */
function getMenmenMermaidRenderHostWidth (containerEl) {
  const clamp = (w) => Math.min(1600, Math.max(280, Math.round(w)))
  if (containerEl && containerEl.clientWidth > 80) {
    return clamp(containerEl.clientWidth)
  }
  if (typeof document !== 'undefined') {
    const preview =
      document.querySelector('.ui-view-area .markdown-body')
      || document.querySelector('.ui-view-area')
    if (preview && preview.clientWidth > 80) {
      return clamp(preview.clientWidth)
    }
  }
  if (typeof window !== 'undefined') {
    const vw = window.innerWidth || 1280
    return clamp(Math.min(vw * 0.92, 960))
  }
  return 720
}

function numAttr (el, name) {
  return parseFloat(el.getAttribute(name) || '0') || 0
}

const MERMAID_NODE_LABEL_PAD_X = 12
const MERMAID_NODE_LABEL_PAD_Y = 14
function applyMermaidNodeLabelLayoutStyles (el, { nowrap = true } = {}) {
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

function nodeLabelUsesLineBreaks (inner) {
  if (inner.querySelector('br')) return true
  return /<br[\s/>]/i.test(inner.innerHTML || '')
}

function resolveNodeLabelNowrap (inner, nowrap) {
  if (nowrap === false) return false
  return !nodeLabelUsesLineBreaks(inner)
}

function applyMermaidNodeForeignObjectInnerStyles (inner, { nowrap = true } = {}) {
  const nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
  inner.style.fontFamily = MERMAID_LAYOUT_FONT
  inner.style.display = 'flex'
  inner.style.flexDirection = 'column'
  inner.style.alignItems = 'center'
  inner.style.justifyContent = 'center'
  inner.style.width = '100%'
  inner.style.height = '100%'
  inner.style.padding = `${MERMAID_NODE_LABEL_PAD_Y / 2}px ${MERMAID_NODE_LABEL_PAD_X / 2}px`
  inner.style.boxSizing = 'border-box'
  inner.style.overflow = 'visible'
  inner.style.margin = '0'
  inner.style.textAlign = 'center'
  inner.style.lineHeight = '1.3'
  inner.querySelectorAll('.nodeLabel, .nodeLabel span, p').forEach((el) => {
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
  let w = 0
  inner.querySelectorAll('.nodeLabel').forEach((lab) => {
    w = Math.max(w, lab.scrollWidth, lab.offsetWidth)
  })
  if (w === 0) {
    w = Math.max(inner.scrollWidth, inner.offsetWidth)
  }
  return w
}

function measureForeignObjectLabel (_fo, inner, { nowrap = true } = {}) {
  const nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  Object.assign(probe.style, {
    position: 'fixed',
    left: '-12000px',
    top: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    fontFamily: MERMAID_LAYOUT_FONT,
    fontSize: '14px',
    lineHeight: '1.3',
    width: 'max-content',
    maxWidth: 'none'
  })
  const clone = inner.cloneNode(true)
  probe.appendChild(clone)
  document.body.appendChild(probe)

  clone.querySelectorAll('p, span, b, i, strong').forEach((el) => {
    el.style.margin = '0'
    el.style.padding = '0'
  })
  applyMermaidNodeLabelLayoutStyles(clone, { nowrap: nowrapLabel })
  clone.style.display = 'block'
  clone.style.width = 'max-content'
  clone.style.height = 'auto'
  clone.style.padding = '0'
  clone.style.boxSizing = 'border-box'
  clone.querySelectorAll('.nodeLabel, .nodeLabel span').forEach((el) => {
    el.style.display = 'block'
    el.style.width = 'max-content'
    el.style.maxWidth = 'none'
    el.style.whiteSpace = nowrapLabel ? 'nowrap' : 'pre-line'
  })

  let w = 0
  let h = 0
  const labels = clone.querySelectorAll('.nodeLabel')
  if (labels.length) {
    labels.forEach((lab) => {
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
  let h = inner.scrollHeight
  inner.querySelectorAll('.nodeLabel').forEach((lab) => {
    h = Math.max(h, lab.scrollHeight, lab.offsetHeight)
  })
  return h
}

const NODE_SHAPE_SELECTOR =
  'path.label-container, path.basic, path.node-bkg, rect.basic, rect.label-container, polygon'

function readNodeHalfPadding (nodeG, fo) {
  const shape = nodeG.querySelector('path.label-container, path.basic, path.node-bkg')
  if (!shape || !fo) return 8
  try {
    const sb = shape.getBBox()
    const fb = fo.getBBox()
    const px = (sb.width - fb.width) / 2
    const py = (sb.height - fb.height) / 2
    if (px >= 2 && py >= 2 && px <= 120 && py <= 120) {
      return Math.round((px + py) / 2)
    }
  } catch (err) { /* skip */ }
  return 8
}

function syncMermaidLabelGroupTransform (fo, labelW, labelH) {
  const parent = fo.parentElement
  if (!parent || parent.localName !== 'g') return
  const tr = parent.getAttribute('transform') || ''
  if (!/translate\s*\(/i.test(tr)) return
  parent.setAttribute('transform', `translate(${-labelW / 2}, ${-labelH / 2})`)
}

function syncNodeBackgroundShape (nodeG, labelW, labelH, halfPad) {
  const boxW = labelW + halfPad * 2
  const boxH = labelH + halfPad * 2
  nodeG.querySelectorAll('path.label-container, path.basic, path.node-bkg, polygon').forEach((shape) => {
    const prevTransform = shape.getAttribute('transform')
    const base = getShapeBaseBBox(shape)
    if (!base) return
    const sx = boxW / base.w
    const sy = boxH / base.h
    if (!(sx > 0.012 && sy > 0.012 && sx < 24 && sy < 24)) {
      if (prevTransform) shape.setAttribute('transform', prevTransform)
      return
    }
    shape.setAttribute(
      'transform',
      `translate(${-boxW / 2}, ${-boxH / 2}) scale(${sx} ${sy})`
    )
    shape.setAttribute('data-menmen-expanded', '1')
  })
  nodeG.querySelectorAll('rect.basic, rect.label-container').forEach((rect) => {
    rect.setAttribute('x', String(-boxW / 2))
    rect.setAttribute('y', String(-boxH / 2))
    rect.setAttribute('width', String(boxW))
    rect.setAttribute('height', String(boxH))
    rect.removeAttribute('transform')
  })
}

function getShapeBaseBBox (shape) {
  const cached = shape.getAttribute('data-menmen-base-bbox')
  if (cached) {
    const p = cached.split(',').map(parseFloat)
    if (p.length >= 4 && p.every((n) => Number.isFinite(n))) {
      return { x: p[0], y: p[1], w: p[2], h: p[3] }
    }
  }
  const prevTransform = shape.getAttribute('transform')
  shape.removeAttribute('transform')
  let bb
  try {
    bb = shape.getBBox()
  } catch (err) {
    if (prevTransform) shape.setAttribute('transform', prevTransform)
    return null
  }
  if (!(bb.width > 0 && bb.height > 0)) {
    if (prevTransform) shape.setAttribute('transform', prevTransform)
    return null
  }
  shape.setAttribute(
    'data-menmen-base-bbox',
    `${bb.x},${bb.y},${bb.width},${bb.height}`
  )
  if (prevTransform) shape.setAttribute('transform', prevTransform)
  return { x: bb.x, y: bb.y, w: bb.width, h: bb.height }
}

function clearMermaidLabelWidthCaps (svg) {
  svg.querySelectorAll('g.node .nodeLabel, g.node .nodeLabel span').forEach((el) => {
    applyMermaidNodeLabelLayoutStyles(el, { nowrap: true })
  })
  svg.querySelectorAll('.edgeLabel, .edgeLabel span, .edgeLabel foreignObject div').forEach((el) => {
    applyMermaidNodeLabelLayoutStyles(el, { nowrap: false })
  })
}

/** 按真实文字尺寸收紧/撑开方框；nowrap 时仅 <br> 换行，避免自动折行 */
function expandForeignObjectToContent (fo, shapeSelector, { nowrap = true } = {}) {
  const inner = fo.querySelector('div') || fo.querySelector('span')
  if (!inner) return

  const nodeG = shapeSelector ? fo.closest('g.node') : null
  const halfPad = nodeG ? readNodeHalfPadding(nodeG, fo) : 0

  const nowrapLabel = resolveNodeLabelNowrap(inner, nowrap)
  applyMermaidNodeLabelLayoutStyles(inner, { nowrap: nowrapLabel })
  const measured = measureForeignObjectLabel(fo, inner, { nowrap: nowrapLabel })

  let needW = Math.ceil(measured.w + MERMAID_NODE_LABEL_PAD_X)
  let needH = Math.ceil(measured.h + MERMAID_NODE_LABEL_PAD_Y)

  if (nodeG && shapeSelector) {
    fo.setAttribute('x', '0')
    fo.setAttribute('y', '0')
    fo.setAttribute('width', String(needW))
    fo.setAttribute('height', String(needH))
    fo.style.overflow = 'visible'
    applyMermaidNodeForeignObjectInnerStyles(inner, { nowrap: nowrapLabel })
    const contentH = readNodeForeignObjectContentHeight(inner)
    if (contentH + MERMAID_NODE_LABEL_PAD_Y > needH) {
      needH = Math.ceil(contentH + MERMAID_NODE_LABEL_PAD_Y)
      fo.setAttribute('height', String(needH))
    }
    const contentW = readNodeForeignObjectContentWidth(inner)
    const tightW = Math.ceil(contentW + MERMAID_NODE_LABEL_PAD_X)
    if (tightW > 0 && tightW < needW) {
      needW = tightW
      fo.setAttribute('width', String(needW))
    }
    syncMermaidLabelGroupTransform(fo, needW, needH)
    syncNodeBackgroundShape(nodeG, needW, needH, halfPad)
    return
  }

  const w = numAttr(fo, 'width')
  const h = numAttr(fo, 'height')
  const x0 = numAttr(fo, 'x')
  const y0 = numAttr(fo, 'y')
  const cx = x0 + w / 2
  const cy = y0 + h / 2

  fo.setAttribute('width', String(needW))
  fo.setAttribute('height', String(needH))
  fo.setAttribute('x', String(cx - needW / 2))
  fo.setAttribute('y', String(cy - needH / 2))
  fo.style.overflow = 'hidden'
}

function resetClusterLabelTextStyles (svg) {
  svg.querySelectorAll('.cluster-label p, .cluster-label span, .cluster-label .nodeLabel').forEach((el) => {
    el.style.margin = '0'
    el.style.padding = '0'
    el.style.lineHeight = '1.35'
  })
}

/** 标题贴在 subgraph 上边框上时下移，避免笔画压线。已在框内则不动 */
function nudgeClusterLabelsBelowBorder (svg) {
  const vb = svg.viewBox && svg.viewBox.baseVal
  const svgRect = svg.getBoundingClientRect()
  if (!vb || !(vb.height > 0) || !(svgRect.height > 1)) return
  const scaleY = vb.height / svgRect.height
  const pad = 8
  svg.querySelectorAll('g.cluster').forEach((cluster) => {
    const rect = Array.from(cluster.children).find((el) => el.localName === 'rect')
    const label = Array.from(cluster.children).find((el) => el.classList && el.classList.contains('cluster-label'))
    if (!rect || !label) return
    if (!label.hasAttribute('data-menmen-label-tf')) {
      label.setAttribute('data-menmen-label-tf', label.getAttribute('transform') || '')
    }
    const base = label.getAttribute('data-menmen-label-tf')
    label.setAttribute('transform', base)
    const rectTop = rect.getBoundingClientRect().top
    const labelTop = label.getBoundingClientRect().top
    const overlap = (rectTop - labelTop) * scaleY
    if (overlap > 0.5) {
      const dy = overlap + pad
      label.setAttribute('transform', `${base} translate(0, ${dy.toFixed(2)})`.trim())
    }
  })
}

function expandMermaidNodeAndEdgeBoxes (svg) {
  if (svg.getAttribute('data-menmen-layout-done') === '1') return
  clearMermaidLabelWidthCaps(svg)

  svg.querySelectorAll('g.node').forEach((nodeG) => {
    const fo = nodeG.querySelector('foreignObject')
    if (!fo) return
    expandForeignObjectToContent(fo, NODE_SHAPE_SELECTOR)
  })

  svg.querySelectorAll('.edgeLabel foreignObject').forEach((fo) => {
    expandForeignObjectToContent(fo, null, { nowrap: false })
  })
  resetClusterLabelTextStyles(svg)

  svg.setAttribute('data-menmen-layout-done', '1')
}

function parseViewBoxString (vb) {
  if (!vb) return null
  const parts = vb.trim().split(/[\s,]+/).map(parseFloat)
  if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) return null
  return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
}

function readMermaidOriginalViewBox (svg) {
  return parseViewBoxString(svg.getAttribute('data-menmen-original-vb') || svg.getAttribute('viewBox'))
}

function mergeViewBoxRect (a, b) {
  if (!a) return b
  if (!b) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const maxX = Math.max(a.x + a.w, b.x + b.w)
  const maxY = Math.max(a.y + a.h, b.y + b.h)
  return { x, y, w: maxX - x, h: maxY - y }
}

function getMermaidDiagramRoot (svg) {
  if (!svg) return null
  return (
    svg.querySelector('g.root')
    || svg.querySelector('g[class*="flowchart"]')
    || (svg.firstElementChild && svg.firstElementChild.tagName === 'g'
      ? (svg.firstElementChild.querySelector('g') || svg.firstElementChild)
      : null)
  )
}

function readSvgElementBBox (el) {
  if (!el) return null
  try {
    const b = el.getBBox()
    if (!(Number.isFinite(b.x) && Number.isFinite(b.y) && b.width > 0 && b.height > 0)) return null
    if (b.width > 50000 || b.height > 50000) return null
    return { x: b.x, y: b.y, w: b.width, h: b.height }
  } catch (err) {
    return null
  }
}

function captureMermaidGeometryExtents (svg) {
  const rootBox = readSvgElementBBox(getMermaidDiagramRoot(svg))
  if (rootBox) return rootBox

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const bump = (x1, y1, x2, y2) => {
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return
    minX = Math.min(minX, x1)
    minY = Math.min(minY, y1)
    maxX = Math.max(maxX, x2)
    maxY = Math.max(maxY, y2)
  }
  bumpFlowchartPathExtents(svg, bump)
  svg.querySelectorAll('g.node, g.cluster').forEach((el) => {
    const b = readSvgElementBBox(el)
    if (b) bump(b.x, b.y, b.x + b.w, b.y + b.h)
  })
  svg.querySelectorAll('g.edgeLabel').forEach((el) => {
    const b = readSvgElementBBox(el)
    if (b) bump(b.x, b.y, b.x + b.w, b.y + b.h)
  })
  if (!Number.isFinite(minX)) return null
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function clearSvgClipConstraints (svg) {
  svg.removeAttribute('clip-path')
  svg.style.overflow = 'visible'
  svg.querySelectorAll('[clip-path]').forEach((el) => {
    el.removeAttribute('clip-path')
  })
}

/** Mermaid 12 箭头在 path 端点外的 marker 里，viewBox 过紧会被裁掉；并兜底缺失的 marker-end */
function ensureFlowchartArrowMarkers (svg) {
  const defs = svg.querySelector('defs')
  if (!defs) return
  let endId = null
  defs.querySelectorAll('marker').forEach((marker) => {
    const id = marker.getAttribute('id') || ''
    if (/flowchart.*pointEnd|pointEnd|arrowhead|arrow-end/i.test(id)) endId = id
  })
  if (!endId) {
    const fallback = defs.querySelector('marker[orient="auto"], marker[markerUnits="userSpaceOnUse"]')
    if (fallback) endId = fallback.getAttribute('id')
  }
  if (!endId) return
  const markerUrl = `url(#${endId})`
  svg.querySelectorAll('path.flowchart-link, g.edgePath path, g.edgePaths path').forEach((path) => {
    if (!path.getAttribute('marker-end')) path.setAttribute('marker-end', markerUrl)
    if (!path.getAttribute('stroke')) path.setAttribute('stroke', '#333333')
    path.setAttribute('fill', 'none')
  })
  defs.querySelectorAll('marker path, marker .arrowheadPath').forEach((p) => {
    p.setAttribute('fill', '#333333')
    p.setAttribute('stroke', '#333333')
  })
}

function bumpFlowchartPathExtents (svg, bump) {
  svg.querySelectorAll('path.flowchart-link, g.edgePath path, g.edgePaths path, line').forEach((path) => {
    try {
      if (typeof path.getTotalLength === 'function' && path.getTotalLength() > 0) {
        const len = path.getTotalLength()
        const p0 = path.getPointAtLength(0)
        const p1 = path.getPointAtLength(len)
        bump(p0.x, p0.y, p0.x, p0.y)
        bump(p1.x, p1.y, p1.x, p1.y)
      }
      const b = path.getBBox()
      if (b.width > 0 || b.height > 0) bump(b.x, b.y, b.x + b.width, b.y + b.height)
    } catch (err) { /* skip */ }
  })
}

/** 灯箱：在原始 viewBox 基础上与几何范围求并集（只扩不缩） */
function unionViewBoxWithGeometry (svg, pad) {
  const geom = captureMermaidGeometryExtents(svg)
  const cur =
    parseViewBoxString(svg.getAttribute('viewBox')) ||
    readMermaidOriginalViewBox(svg)
  if (!cur) return
  const bounds = geom ? mergeViewBoxRect(cur, geom) : cur
  const edgePad = pad + 40
  svg.setAttribute(
    'viewBox',
    `${bounds.x - edgePad} ${bounds.y - edgePad} ${bounds.w + edgePad * 2} ${bounds.h + edgePad * 2}`
  )
  svg.removeAttribute('width')
  svg.removeAttribute('height')
}

/** 预览/灯箱：按 Mermaid root 真实包围盒收紧 viewBox（去掉源 SVG 内大块留白） */
function fitMermaidViewBoxToContent (svg, pad = 24) {
  const geom = captureMermaidGeometryExtents(svg)
  if (!geom || !(geom.w > 0 && geom.h > 0)) {
    padMermaidViewBoxFromOriginal(svg)
    return
  }
  const arrowPad = 8
  let minX = geom.x - pad
  let minY = geom.y - pad
  let maxX = geom.x + geom.w + pad
  let maxY = geom.y + geom.h + pad
  const bumpPad = (x1, y1, x2, y2) => {
    if (!Number.isFinite(x1) || !Number.isFinite(y1)) return
    minX = Math.min(minX, x1 - arrowPad)
    minY = Math.min(minY, y1 - arrowPad)
    maxX = Math.max(maxX, x2 + arrowPad)
    maxY = Math.max(maxY, y2 + arrowPad)
  }
  bumpFlowchartPathExtents(svg, bumpPad)
  svg.setAttribute(
    'viewBox',
    `${minX} ${minY} ${maxX - minX} ${maxY - minY}`
  )
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  svg.setAttribute('data-menmen-vb-padded', '1')
}

/** 仅基于 Mermaid 原始 viewBox 加边距，避免重算几何把画布撑成空白或裁切 */
function padMermaidViewBoxFromOriginal (svg) {
  if (svg.getAttribute('data-menmen-vb-padded') === '1') return
  const orig = readMermaidOriginalViewBox(svg)
  if (!orig) return
  const pad = 32
  svg.setAttribute(
    'viewBox',
    `${orig.x - pad} ${orig.y - pad} ${orig.w + pad * 2} ${orig.h + pad * 2}`
  )
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  svg.setAttribute('data-menmen-vb-padded', '1')
}

export function getMermaidSvgNaturalSize (svg) {
  if (!svg) return { w: 0, h: 0 }
  const vb = svg.viewBox && svg.viewBox.baseVal
  if (vb && vb.width > 0 && vb.height > 0) {
    return { w: vb.width, h: vb.height }
  }
  const parsed = readMermaidOriginalViewBox(svg)
  if (parsed) return { w: parsed.w, h: parsed.h }
  return { w: 0, h: 0 }
}

/** 灯箱初始缩放：按白底卡片实际尺寸 fit，并固定 pan 层尺寸便于 transform 居中 */
export function computeMermaidLightboxPanZoomOpts (panEl, stage) {
  if (!panEl || !stage) return {}
  const wrap = panEl.querySelector('.menmen-img-lightbox-svg')
  const svg = wrap && wrap.querySelector('svg')
  if (!wrap || !svg) return {}

  wrap.style.display = 'inline-flex'
  wrap.style.alignItems = 'center'
  wrap.style.justifyContent = 'center'
  wrap.style.margin = '0 auto'

  let contentW = wrap.offsetWidth
  let contentH = wrap.offsetHeight
  if (!(contentW > 4 && contentH > 4)) {
    const size = getMermaidSvgNaturalSize(svg)
    contentW = Math.ceil(size.w) + 32
    contentH = Math.ceil(size.h) + 24
  }

  const maxW = stage.clientWidth * 0.92
  const maxH = stage.clientHeight * 0.88
  let fit = Math.min(maxW / contentW, maxH / contentH)
  if (!(fit > 0) || !Number.isFinite(fit)) fit = 1

  panEl.style.width = `${Math.ceil(contentW)}px`
  panEl.style.height = `${Math.ceil(contentH)}px`
  panEl.style.flexShrink = '0'
  panEl.style.boxSizing = 'border-box'
  panEl.style.margin = '0 auto'

  return { initialScale: fit, initialPanX: 0, initialPanY: 0 }
}

function finalizeMermaidSvgDisplay (svg) {
  svg.removeAttribute('style')
  svg.style.display = 'block'
  svg.style.margin = '0 auto'
  svg.style.width = 'auto'
  svg.style.maxWidth = '100%'
  svg.style.height = 'auto'
  svg.style.maxHeight = 'min(75vh, 880px)'
  svg.style.overflow = 'visible'
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
}

/** 灯箱：viewBox 像素尺寸 + 覆盖全局 width:auto!important */
export function finalizeMermaidSvgForLightbox (svg) {
  if (!svg) return
  const { w, h } = getMermaidSvgNaturalSize(svg)
  svg.removeAttribute('style')
  svg.style.display = 'block'
  svg.style.margin = '0'
  svg.style.maxWidth = 'none'
  svg.style.overflow = 'visible'
  if (w > 0 && h > 0) {
    svg.style.setProperty('width', `${Math.ceil(w)}px`, 'important')
    svg.style.setProperty('height', `${Math.ceil(h)}px`, 'important')
  }
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
}

export function applyMenmenMermaidPostRender (rootEl) {
  if (!rootEl) return
  const svg = rootEl.querySelector('svg')
  if (!svg) return
  try {
    expandMermaidNodeAndEdgeBoxes(svg)
  } catch (err) {
    console.warn('[menmen-mermaid] layout failed', err)
  }
  clearSvgClipConstraints(svg)
  ensureFlowchartArrowMarkers(svg)
  svg.removeAttribute('data-menmen-vb-padded')
  fitMermaidViewBoxToContent(svg, 20)
  finalizeMermaidSvgDisplay(svg)
}

function runMermaidPostLayoutPass (rootEl, { lightbox = false } = {}) {
  const svg = rootEl && rootEl.querySelector ? rootEl.querySelector('svg') : null
  if (!svg) return
  clearSvgClipConstraints(svg)
  ensureFlowchartArrowMarkers(svg)
  svg.removeAttribute('data-menmen-vb-padded')
  if (lightbox) {
    fitMermaidViewBoxToContent(svg, 32)
    finalizeMermaidSvgForLightbox(svg)
  } else {
    fitMermaidViewBoxToContent(svg, 20)
    finalizeMermaidSvgDisplay(svg)
  }
  nudgeClusterLabelsBelowBorder(svg)
}

export function scheduleMenmenMermaidPostRender (rootEl) {
  if (!rootEl) return
  window.requestAnimationFrame(() => {
    const svg = rootEl.querySelector('svg')
    if (!svg) return
    try {
      expandMermaidNodeAndEdgeBoxes(svg)
    } catch (err) {
      console.warn('[menmen-mermaid] layout failed', err)
    }
    window.requestAnimationFrame(() => {
      runMermaidPostLayoutPass(rootEl)
      window.setTimeout(() => runMermaidPostLayoutPass(rootEl), 100)
    })
  })
}

export function applyMenmenMermaidLightboxPostRender (rootEl) {
  if (!rootEl) return
  rootEl.setAttribute('data-menmen-mermaid', '1')
  const svg = rootEl.querySelector('svg')
  if (!svg) return
  const origVb = svg.getAttribute('data-menmen-original-vb')
  if (origVb) svg.setAttribute('viewBox', origVb)
  svg.removeAttribute('data-menmen-vb-padded')
  svg.removeAttribute('data-menmen-layout-done')
  expandMermaidNodeAndEdgeBoxes(svg)
  clearSvgClipConstraints(svg)
  ensureFlowchartArrowMarkers(svg)
  svg.removeAttribute('data-menmen-vb-padded')
  fitMermaidViewBoxToContent(svg, 32)
  finalizeMermaidSvgForLightbox(svg)
  nudgeClusterLabelsBelowBorder(svg)
}
