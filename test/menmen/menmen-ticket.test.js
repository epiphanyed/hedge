'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')

describe('menmen-ticket contract', function () {
  it('anonymous downgrade uses query.articleId only (no Referer)', function () {
    const src = fs.readFileSync(
      path.join(__dirname, '../../lib/web/auth/menmen-ticket.js'),
      'utf8'
    )
    assert.ok(src.includes('host articleId without token'))
    assert.ok(src.includes('req.query.articleId'))
    assert.ok(!src.includes("req.get('Referer')"))
  })

  it('processes session ticket before any gatewayTrust short-circuit', function () {
    const src = fs.readFileSync(
      path.join(__dirname, '../../lib/web/auth/menmen-ticket.js'),
      'utf8'
    )
    const ticketIdx = src.indexOf('req.query.ticket')
    const trustShortCircuit = src.indexOf('无 token 时不伪造网关头')
    assert.ok(ticketIdx > 0, 'session ticket branch must exist')
    // legacy early-return comment must not remain ahead of ticket handling
    assert.ok(trustShortCircuit < 0, 'gatewayTrust no-token early return must be removed')
    assert.ok(src.includes('resolveSessionTicketUserId'))
  })
})
