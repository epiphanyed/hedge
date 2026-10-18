'use strict'

const fs = require('fs')
const path = require('path')
const vm = require('vm')

const vendorPath = path.join(__dirname, '..', 'public', 'js', 'vendor', 'mermaid.min.js')
const buildPath = path.join(__dirname, '..', 'public', 'build', 'mermaid.min.js')

function fail (msg) {
  console.error(`FAIL: ${msg}`)
  process.exit(1)
}

if (!fs.existsSync(vendorPath)) {
  fail(`missing ${vendorPath} — run yarn build`)
}

const source = fs.readFileSync(vendorPath, 'utf8')
if (!source.includes('__esbuild_esm_mermaid_nm')) {
  fail('mermaid vendor bundle missing __esbuild_esm_mermaid_nm (was it re-minified?)')
}
if (source.startsWith('"use strict";var V2i=Object.defineProperty')) {
  fail('mermaid vendor bundle looks esbuild-corrupted')
}

const sandbox = { console, globalThis: {} }
sandbox.globalThis = sandbox
sandbox.window = sandbox
try {
  vm.runInNewContext(source, sandbox, { filename: 'mermaid.min.js', timeout: 60000 })
} catch (err) {
  fail(`mermaid vendor bundle did not execute: ${err.message}`)
}
if (typeof sandbox.mermaid !== 'object' || typeof sandbox.mermaid.render !== 'function') {
  fail('mermaid vendor bundle did not expose mermaid.render')
}

if (fs.existsSync(buildPath)) {
  fs.unlinkSync(buildPath)
  console.warn(`removed stale ${buildPath} (use /js/vendor/mermaid.min.js)`)
}

console.log('OK mermaid vendor bundle')
