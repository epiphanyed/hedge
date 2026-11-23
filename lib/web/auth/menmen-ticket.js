'use strict'

const axios = require('axios')
const logger = require('../../logger')
const models = require('../../models')
const config = require('../../config')
const menmenPerm = require('../../menmen-perm')

const tokenCache = new Map()
const TOKEN_CACHE_TTL = 60 * 1000

function getCachedUserId (token) {
  const item = tokenCache.get(token)
  if (item && Date.now() - item.time < TOKEN_CACHE_TTL) {
    return item.userId
  }
  return null
}

function setCachedUserId (token, userId) {
  tokenCache.set(token, { userId, time: Date.now() })
  if (tokenCache.size > 2000) {
    const now = Date.now()
    for (const [k, v] of tokenCache.entries()) {
      if (now - v.time > TOKEN_CACHE_TTL) tokenCache.delete(k)
    }
  }
}

function logoutAndNext (req, res, next) {
  if (typeof req.logout === 'function') {
    req.logout(function () {
      next()
    })
  } else {
    next()
  }
}

async function bindPlatformUserSession (req, res, userId) {
  if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    const currentProfileId = req.user.profileid ? String(req.user.profileid) : null
    if (currentProfileId === String(userId)) {
      return
    }
    logger.info('[menmen-ticket] account switch ' + currentProfileId + ' -> ' + userId)
    await new Promise((resolve) => logoutAndNext(req, res, resolve))
  }

  const userRows = await menmenPerm.queryOne(
    'SELECT id, username, nickname, email, avatar FROM sys_user WHERE id = ? AND (is_deleted IS NULL OR is_deleted = 0) LIMIT 1',
    [userId]
  )
  if (!userRows || !userRows.length) {
    if (!menmenPerm.isEnabled()) {
      const profileObj = {
        provider: 'oauth2',
        id: String(userId),
        displayName: 'user_' + userId,
        username: 'user_' + userId,
        emails: [{ value: `user_${userId}@menmen.internal` }]
      }
      const profileJson = JSON.stringify(profileObj)
      let localUser = await models.User.findOne({ where: { profileid: String(userId) } })
      if (!localUser) {
        localUser = await models.User.create({
          profileid: String(userId),
          profile: profileJson
        })
      } else if (localUser.profile !== profileJson) {
        await localUser.update({ profile: profileJson })
      }
      await new Promise((resolve, reject) => {
        req.login(localUser, (err) => {
          if (err) return reject(err)
          resolve()
        })
      })
    }
    return
  }
  const sysUser = userRows[0]
  const { menmenPublicMediaUrl } = require('../../menmenPublicMediaUrl')
  const avatarPublic = sysUser.avatar ? menmenPublicMediaUrl(sysUser.avatar) : null

  // 避免 alice@menmen.local 等非公网后缀在后续同步到 User.email 时触发 Sequelize isEmail「Validation error」
  const rawEmail = sysUser.email && String(sysUser.email).trim()
  const emailSafe =
    rawEmail && /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(rawEmail) && !/\.(local|internal)$/i.test(rawEmail)
      ? rawEmail
      : `${sysUser.username || 'user'}@example.com`
  const profileObj = {
    provider: 'oauth2',
    id: String(userId),
    displayName: sysUser.nickname || sysUser.username,
    username: sysUser.username,
    avatarUrl: avatarPublic,
    photos: avatarPublic ? [{ value: avatarPublic }] : [],
    emails: [{ value: emailSafe }]
  }
  const profileJson = JSON.stringify(profileObj)

  let localUser = await models.User.findOne({
    where: { profileid: String(userId) }
  })

  if (!localUser) {
    localUser = await models.User.create({
      profileid: String(userId),
      profile: profileJson
    })
  } else if (localUser.profile !== profileJson) {
    await localUser.update({ profile: profileJson })
  }

  await new Promise((resolve, reject) => {
    req.login(localUser, (err) => {
      if (err) return reject(err)
      resolve()
    })
  })
}

function readGatewayUserId (req) {
  const menmen = config.menmen || {}
  const expectedTrust = menmen.gatewayTrust
  if (!expectedTrust) return null
  const trustHdr = req.get && req.get('X-Menmen-Gateway-Trust')
  if (trustHdr !== expectedTrust) return null
  const raw = req.get && req.get('X-Menmen-User-Id')
  if (!raw) return null
  const userId = parseInt(String(raw), 10)
  return Number.isFinite(userId) ? userId : null
}

function readRequestToken (req) {
  if (req.headers && req.headers.authorization) {
    const authHeader = String(req.headers.authorization).trim()
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.substring(7).trim()
    }
    if (authHeader) return authHeader
  }
  if (req.cookies && req.cookies.Authorization) {
    return req.cookies.Authorization
  }
  if (req.cookies && (req.cookies.satoken || req.cookies['satoken'])) {
    return req.cookies.satoken || req.cookies['satoken']
  }
  return null
}

async function resolveSessionTicketUserId (ticket) {
  const menmen = config.menmen || {}
  if (!ticket || !menmen.internalEvictToken) return null
  const blogBase = (menmen.blogServiceUrl || 'http://127.0.0.1:9999/api').replace(/\/+$/, '')
  try {
    const resp = await axios.get(`${blogBase}/hedgedoc/session-ticket/resolve`, {
      params: { ticket },
      headers: { 'X-Menmen-Internal': menmen.internalEvictToken },
      timeout: 2500,
      validateStatus: () => true
    })
    if (resp.status !== 200 || !resp.data || resp.data.userId == null) return null
    const userId = parseInt(String(resp.data.userId), 10)
    return Number.isFinite(userId) ? userId : null
  } catch (err) {
    logger.warn('[menmen-ticket] session ticket resolve failed: ' + err.message)
    return null
  }
}

module.exports = async function menmenTicketAuth (req, res, next) {
  if (!menmenPerm.isEnabled()) {
    return next()
  }

  try {
    const gatewayUserId = readGatewayUserId(req)
    if (gatewayUserId != null) {
      await bindPlatformUserSession(req, res, gatewayUserId)
      return next()
    }

    const menmen = config.menmen || {}

    // Plato iframe 静默登录：?ticket= 必须在 gatewayTrust 短路之前处理。
    // 否则 Nginx 未注入 X-Menmen-User-Id、浏览器又无 Sa-Token Cookie 时，
    // 会跳过 ticket → 无 HD session → socket.io「AUTH failed: No cookie transmitted」死转圈。
    const sessionTicket = req.query && req.query.ticket
    if (sessionTicket) {
      const ticketUserId = await resolveSessionTicketUserId(sessionTicket)
      if (ticketUserId != null) {
        await bindPlatformUserSession(req, res, ticketUserId)
        return next()
      }
      // ticket 在 URL 里但 Redis 无记录（过期 / 缓存了旧 noteUrl / 连错 Redis）：
      // 绝不能走下面「无凭证就 logout」——否则会拆掉尚可用的 HD session，iframe 被 302 到首页。
      logger.warn(
        '[menmen-ticket] ticket present but resolve miss (len=' +
          String(sessionTicket).length +
          '); keep existing session if any'
      )
      return next()
    }

    const token = readRequestToken(req)
    if (!token) {
      // 匿名降级：Plato 带 articleId 打开文档但未附带平台凭证时，销毁残留 HD Session（不用 Referer，防伪造）
      const fromHostArticle =
        req.query && req.query.articleId != null && String(req.query.articleId).trim() !== ''
      if (
        fromHostArticle &&
        req.isAuthenticated &&
        req.isAuthenticated() &&
        req.user &&
        req.user.profileid
      ) {
        logger.info(
          '[menmen-ticket] host articleId without token, logout stale profileid ' + req.user.profileid
        )
        await new Promise((resolve) => logoutAndNext(req, res, resolve))
      }
      return next()
    }

    let userId = getCachedUserId(token)
    if (!userId) {
      const authBase = menmen.authServiceUrl || 'http://auth:9002'
      const resp = await axios.get(`${authBase}/api/auth/validate`, {
        headers: {
          Cookie: `Authorization=${encodeURIComponent(token)}`,
          Authorization: token
        },
        timeout: 2500,
        validateStatus: () => true
      })
      if (resp.status === 200) {
        const raw = resp.headers['x-user-id']
        userId = raw ? parseInt(String(raw), 10) : NaN
        if (!Number.isFinite(userId)) userId = null
        else setCachedUserId(token, userId)
      }
    }

    if (!userId) {
      const fromHostArticle =
        req.query && req.query.articleId != null && String(req.query.articleId).trim() !== ''
      if (
        fromHostArticle &&
        req.isAuthenticated &&
        req.isAuthenticated() &&
        req.user &&
        req.user.profileid
      ) {
        logger.info(
          '[menmen-ticket] invalid token with articleId, logout stale profileid ' + req.user.profileid
        )
        await new Promise((resolve) => logoutAndNext(req, res, resolve))
      }
      return next()
    }

    await bindPlatformUserSession(req, res, userId)
    return next()
  } catch (err) {
    logger.warn('[menmen-ticket] silent auth failed: ' + err.message)
    return next()
  }
}
