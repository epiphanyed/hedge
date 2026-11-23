'use strict'

const logger = require('../logger')

const INTERNAL_HOST = process.env.CMD_MENMEN_MINIO_INTERNAL_HOST || 'minio'
const INTERNAL_PORT = toIntegerConfig(process.env.CMD_MENMEN_MINIO_INTERNAL_PORT) || 9000

function toIntegerConfig (value) {
  if (value === undefined || value === null || value === '') return undefined
  const n = parseInt(String(value), 10)
  return Number.isFinite(n) ? n : undefined
}

function isNamedGatewayHost (host) {
  if (!host) return false
  if (host === 'localhost' || host === '127.0.0.1') return true
  if (host === 'menmendoc.com' || host === 'www.menmendoc.com') return true
  if (/\.menmendoc\.(com|test)$/i.test(host)) return true
  return false
}

/**
 * Hedge 容器内 MinIO SDK 不可指向网关 :80/:443，也不可把 CMD_DOMAIN 误当成 MinIO。
 * 专用 MinIO 局域网 IP（如 192.168.0.108:9000，与 CMD_DOMAIN=107 不同）必须保留。
 */
function normalizeMenmenMinioEndpoint (config) {
  if (!config || !config.minio || !config.minio.endPoint) return

  const minio = config.minio
  const endPoint = String(minio.endPoint).trim()
  const port = minio.port || 9000
  const domain = config.domain ? String(config.domain).trim() : ''

  if (endPoint === INTERNAL_HOST && port === INTERNAL_PORT && !minio.secure) return

  const isWebPort = port === 80 || port === 443
  const sameAsDomain = Boolean(domain) && endPoint === domain
  const namedGateway = isNamedGatewayHost(endPoint)

  // 勿把「另一台机器上的 :9000 MinIO」当成网关改写掉
  if (!isWebPort && !sameAsDomain && !namedGateway) return

  logger.warn(
    'menmen: MinIO SDK must not use gateway :80/:443 or CMD_DOMAIN (%s:%s); using %s:%s on docker network',
    endPoint,
    port,
    INTERNAL_HOST,
    INTERNAL_PORT
  )

  minio.endPoint = INTERNAL_HOST
  minio.port = INTERNAL_PORT
  minio.secure = false
}

module.exports = {
  normalizeMenmenMinioEndpoint,
  INTERNAL_HOST,
  INTERNAL_PORT
}
