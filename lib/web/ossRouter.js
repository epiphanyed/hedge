'use strict'

/**
 * 无 nginx 时（本机直连 :3000），补齐与网关一致的公开桶代理：
 *   /oss/user-avatars/** → MinIO /user-avatars/**
 *   /oss/project/**      → MinIO /project/**
 * 有 nginx 时仍由网关反代；本路由作为直连兜底。
 */

const http = require('http')
const https = require('https')
const { URL } = require('url')
const Router = require('express').Router

const config = require('../config')
const errors = require('../errors')
const logger = require('../logger')

const ossRouter = (module.exports = Router())

const PUBLIC_OSS_RE = /^\/oss\/(user-avatars|project)\/.+/

function minioOrigin () {
  const m = config.minio || {}
  if (!m.endPoint) return null
  return {
    protocol: m.secure ? 'https:' : 'http:',
    hostname: m.endPoint,
    port: m.port || (m.secure ? 443 : 9000)
  }
}

function proxyToMinio (req, res) {
  const origin = minioOrigin()
  if (!origin) {
    return errors.errorNotFound(res)
  }

  const objectPath = req.path.replace(/^\/oss/, '')
  let target
  try {
    target = new URL(`${origin.protocol}//${origin.hostname}:${origin.port}`)
    target.pathname = objectPath
    const q = req.url.indexOf('?')
    if (q >= 0) target.search = req.url.slice(q + 1)
  } catch (err) {
    logger.warn(`ossRouter: bad target path ${req.path}: ${err.message}`)
    return errors.errorNotFound(res)
  }

  const lib = origin.protocol === 'https:' ? https : http
  const upstream = lib.get(target, { timeout: 15000 }, (up) => {
    if (up.statusCode === 404) {
      up.resume()
      return errors.errorNotFound(res)
    }
    if (!up.statusCode || up.statusCode >= 400) {
      const code = up.statusCode || 502
      up.resume()
      logger.warn(`ossRouter: MinIO ${code} for ${target.href}`)
      if (code >= 500) return errors.errorServiceUnavailable(res)
      return res.status(code).end()
    }
    res.status(up.statusCode)
    if (up.headers['content-type']) res.setHeader('Content-Type', up.headers['content-type'])
    if (up.headers['content-length']) res.setHeader('Content-Length', up.headers['content-length'])
    if (up.headers.etag) res.setHeader('ETag', up.headers.etag)
    res.setHeader('Cache-Control', 'public, max-age=86400')
    up.pipe(res)
  })

  upstream.on('timeout', () => {
    upstream.destroy()
    if (!res.headersSent) errors.errorServiceUnavailable(res)
  })
  upstream.on('error', (err) => {
    logger.error(`ossRouter: proxy ${target && target.href} failed: ${err.message}`)
    if (!res.headersSent) errors.errorServiceUnavailable(res)
  })
}

ossRouter.get(PUBLIC_OSS_RE, proxyToMinio)

module.exports.proxyToMinio = proxyToMinio
