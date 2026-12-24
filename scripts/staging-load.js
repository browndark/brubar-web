import http from 'k6/http'
import { check, sleep } from 'k6'

const origin = (__ENV.STAGING_ORIGIN || '').replace(/\/$/, '')
const expectedHost = __ENV.STAGING_EXPECTED_HOST || ''
const path = __ENV.STAGING_READ_PATH || ''
const match = /^https:\/\/([^/:?#]+)(?::\d+)?$/i.exec(origin)

if (__ENV.CONFIRM_STAGING_LOAD !== 'yes' || !match || match[1].toLowerCase() !== expectedHost.toLowerCase()) {
  throw new Error('Require CONFIRM_STAGING_LOAD=yes and an HTTPS STAGING_ORIGIN matching STAGING_EXPECTED_HOST.')
}
if (!/^\/api\/[a-zA-Z0-9/_-]+$/.test(path)) {
  throw new Error('Set STAGING_READ_PATH to a safe, read-only API path without query parameters.')
}
if (!__ENV.STAGING_BEARER_TOKEN) throw new Error('Set a dedicated staging-only read token.')

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '1m', target: 10 },
    { duration: '30s', target: 50 },
    { duration: '1m', target: 50 },
    { duration: '30s', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }],
    http_req_duration: [{ threshold: 'p(95)<2000', abortOnFail: true, delayAbortEval: '30s' }],
    checks: [{ threshold: 'rate>0.95', abortOnFail: true, delayAbortEval: '30s' }],
  },
}

export default function () {
  const response = http.get(`${origin}${path}`, {
    headers: { Authorization: `Bearer ${__ENV.STAGING_BEARER_TOKEN}` },
    redirects: 0,
    timeout: '10s',
    tags: { name: 'staging-read' },
  })
  check(response, { 'read returns 200': (result) => result.status === 200 })
  sleep(1)
}