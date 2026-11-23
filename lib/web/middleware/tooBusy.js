'use strict'

const toobusy = require('toobusy-js')

const errors = require('../../errors')
const config = require('../../config')

toobusy.maxLag(config.tooBusyLag)

module.exports = function (req, res, next) {
  const p = req.path || ''
  // 编辑器启动脚本。忙时 503 会让 linkifyHeaderStyle 保持 undefined，预览直接抛错。
  if (p === '/config' || p === '/status' || p === '/_health') return next()
  if (toobusy()) {
    errors.errorServiceUnavailable(res)
  } else {
    next()
  }
}
