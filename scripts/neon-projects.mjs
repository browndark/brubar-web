import { setTimeout as delay } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { check } from './neon-database.mjs'
import { databaseResourceId, directUrl, isNeon, neonUrl } from '../server/database-url.ts'

export function required(key) {
  const value = process.env[key]?.trim()
  check(value, 'Missing ' + key)
  return value
}

async function api(route, body) {
  const response = await fetch('https://console.neon.tech/api/v2/' + route, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { authorization: 'Bearer ' + required('NEON_API_KEY'), 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  check(response.ok, 'Neon API HTTP ' + response.status)
  return response.json()
}

export function checkSubject(subject) {
  check(subject === 'master' || /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(subject), 'Invalid subject')
}

export function projectMap(subjects, map) {
  check(map && Object.keys(map).length === subjects.length, 'Project map does not match inventory')
  const projects = subjects.map(subject => {
    checkSubject(subject)
    const id = map[subject]
    check(typeof id === 'string' && /^[a-z0-9-]+$/.test(id), 'Invalid or missing project ID')
    return id
  })
  check(new Set(projects).size === projects.length, 'Each shop and master require independent Neon projects')
  return projects
}

// Never retry POST automatically. Persist the returned ID before waiting for compute.
export async function createProject(subject, persist) {
  checkSubject(subject)
  const { project, operations } = await api('projects', { project: {
    org_id: required('NEON_ORG_ID'), name: 'brubar-' + subject,
    region_id: required('NEON_REGION'), pg_version: 18,
  } })
  await persist(project.id)
  await waitForOperations(project.id, operations)
}

async function waitForOperations(id, operations) {
  for (const operation of operations) {
    let status = operation.status
    for (let i = 0; i < 90 && ['running','scheduling'].includes(status); i++) {
      await delay(2000)
      const result = await api('projects/' + id + '/operations/' + operation.id)
      status = result.operation.status
    }
    check(status === 'finished', 'Check provisioning in Neon before continuing')
  }
}

export async function projectAccess(id, subject) {
  checkSubject(subject)
  check(/^[a-z0-9-]+$/.test(id), 'Invalid project ID')
  const orgId = required('NEON_ORG_ID')
  const filter = new URLSearchParams({ org_id: orgId, search: id })
  const { projects } = await api('projects?' + filter)
  const project = projects.find(p => p.id === id)
  // A pre-existing master linked by the operator need not be renamed.
  const linked = subject === 'master' && project && project.name !== 'brubar-master'
    ? JSON.parse(await readFile('.neon', 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '{}'
      throw error
    })) : {}
  const linkedMaster = linked.orgId === orgId && linked.projectId === id
  check(project && (!project.org_id || project.org_id === orgId) && (linkedMaster || project.name === 'brubar-' + subject) &&
    project.region_id === required('NEON_REGION') && project.pg_version === 18, 'Unexpected project organization, region or PostgreSQL version')
  const base = 'projects/' + id
  const read = async role => {
    const params = new URLSearchParams({ database_name: 'neondb', role_name: role, pooled: 'false' })
    const { uri } = await api(base + '/connection_uri?' + params)
    check(isNeon(uri) && new URL(uri).pathname === '/neondb' && new URL(uri).username === role, 'Unexpected Neon database')
    return directUrl(uri)
  }
  const admin = await read('neondb_owner')
  const { endpoints } = await api(base + '/endpoints')
  const endpoint = endpoints.find(ep => ep.id === new URL(admin).hostname.split('.')[0])
  check(endpoint?.type === 'read_write' && /^br-[a-z0-9-]+$/.test(endpoint.branch_id), 'Unexpected Neon compute')
  const role = subject === 'master' ? 'brubar_master' : 'brubar_' + subject.replaceAll('-', '')
  const readRuntime = async () => {
    const url = await read(role)
    check(databaseResourceId(admin) === databaseResourceId(url), 'Endpoint changed')
    return neonUrl(url, true)
  }
  const rotate = async () => {
    const { operations } = await api(base + '/branches/' + endpoint.branch_id + '/roles/' + role + '/reset_password', {})
    await waitForOperations(id, operations)
    return readRuntime()
  }
  return { admin, rotate, readRuntime }
}
