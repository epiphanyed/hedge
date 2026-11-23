const config = require('./config')
const menmenRequestOrigin = require('./web/middleware/menmenRequestOrigin')

/** 未登录跳首页必须留在当前请求的 Host。用 CMD_DOMAIN / HOME_URL 会把 107 反代的笔记踢到 108/，nginx 再 302 /plato/。 */
function requestHome (req) {
  const origin = req && menmenRequestOrigin.buildMenmenRequestOrigin(req)
  const base = String(origin || config.serverURL || '').replace(/\/$/, '')
  return base + '/'
}

module.exports = {
  errorForbidden: function (res) {
    const { req } = res
    if (req.user) {
      responseError(res, 403, 'Forbidden', 'oh no.')
    } else {
      if (!req.session) req.session = {}
      const home = requestHome(req)
      if (req.originalUrl !== '/403') {
        req.session.returnTo = home.replace(/\/$/, '') + (req.originalUrl || '/')
        req.flash('error', 'You are not allowed to access this page. Maybe try logging in?')
      }
      res.redirect(home)
    }
  },
  errorNotFound: function (res) {
    responseError(res, 404, 'Not Found', 'oops.')
  },
  errorBadRequest: function (res) {
    responseError(res, 400, 'Bad Request', 'something not right.')
  },
  errorConflict: function (res) {
    responseError(res, 409, 'Conflict', 'This note already exists.')
  },
  errorTooLong: function (res) {
    responseError(res, 413, 'Payload Too Large', 'Shorten your note!')
  },
  errorTooManyRequests: function (res) {
    responseError(res, 429, 'Too Many Requests', 'Try again later.')
  },
  errorInternalError: function (res) {
    responseError(res, 500, 'Internal Error', 'wtf.')
  },
  errorServiceUnavailable: function (res) {
    res.status(503).send('I\'m busy right now, try again later.')
  }
}

function responseError (res, code, detail, msg) {
  res.status(code).render('error.ejs', {
    title: code + ' ' + detail + ' ' + msg,
    code,
    detail,
    msg,
    opengraph: []
  })
}
