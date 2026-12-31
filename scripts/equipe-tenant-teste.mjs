import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { encryptBackup, verifyBackup } from './backup-recovery.mjs'
import { decryptDatabaseUrl } from '../server/database-crypto.ts'
import { databaseResourceId, directUrl } from '../server/database-url.ts'

const TENANT_ID='22ac9a6f-0bb1-41bd-8aa5-4b86ec82254c'
const PROJECT_ID='damp-bonus-44632689'
const EXPECTED_NAME='Bar do Bruno (teste)'
const MIGRATION='20261229210000_brubar_equipe'
const TABLES=['EquipeRole','EquipeEmployee','EquipeSession','EquipeTimeEntry','EquipeTimeCorrection','EquipeShift','EquipeShiftSwap','EquipeTask','EquipeAnnouncement','EquipeAnnouncementRead','EquipeCommissionRule','EquipeCommissionEntry','EquipeAuditEvent']
const run=promisify(execFile)
function check(c,m){if(!c)throw new Error(m)}
async function loadEnv(){
 const text=await readFile('.env','utf8')
 for(const line of text.split(/\r?\n/)){
  const m=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if(!m||process.env[m[1]])continue
  let v=m[2]; if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1)
  process.env[m[1]]=v
 }
}
async function ownerUrl(){
 const cmd=process.platform==='win32'?'npx.cmd':'npx'
 const {stdout}=await run(cmd,['-y','neonctl','connection-string','--project-id',PROJECT_ID,'--role-name','neondb_owner','--database-name','neondb'],{timeout:120000,maxBuffer:1024*1024,windowsHide:true,shell:process.platform==='win32'})
 const url=stdout.trim().split(/\s+/).find(x=>x.startsWith('postgres'))
 check(url,'Owner URL ausente'); return directUrl(url)
}
async function main(){
 await loadEnv()
 check(process.env.DATABASE_URL,'DATABASE_URL ausente')
 const master=new PrismaClient({datasourceUrl:process.env.DATABASE_URL})
 let tenant
 try{
  const rows=await master.tenant.findMany({where:{archivedAt:null,databaseStatus:'ACTIVE'},select:{id:true,businessName:true,encryptedDatabaseUrl:true,databaseResourceId:true,planName:true}})
  console.log(JSON.stringify({activeTenants:rows.length,names:rows.map(r=>r.businessName)}))
  tenant=rows.find(r=>r.id===TENANT_ID)
  check(tenant&&tenant.businessName===EXPECTED_NAME&&tenant.encryptedDatabaseUrl,'Tenant teste nao confirmado')
 }finally{await master.$disconnect()}
 const runtimeUrl=decryptDatabaseUrl(tenant.encryptedDatabaseUrl)
 const runtime=new PrismaClient({datasourceUrl:runtimeUrl})
 let before
 try{
  const binding=await runtime.databaseBinding.findUnique({where:{id:1}})
  check(binding?.subject===TENANT_ID,'Binding divergente')
  const est=await runtime.establishment.findUnique({where:{id:'establishment'},select:{name:true}})
  check(est?.name===EXPECTED_NAME,'Estabelecimento divergente: '+(est?.name||'ausente'))
  const applied=await runtime.$queryRawUnsafe('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')
  const local=(await readdir('prisma/migrations',{withFileTypes:true})).filter(x=>x.isDirectory()).map(x=>x.name).sort()
  const appliedNames=applied.map(x=>x.migration_name)
  const pending=local.filter(x=>!appliedNames.includes(x))
  const tables=await runtime.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'Equipe%' ORDER BY tablename")
  before={pending,equipeTables:tables.map(x=>x.tablename)}
  console.log(JSON.stringify({verified:true,tenant:EXPECTED_NAME,plan:tenant.planName,pending,equipeTables:before.equipeTables}))
  const masterOnly=['20261226120000_tenant_system_logs','20261226160000_staff_roles_sales_notifications','20261226170000_crm_leads_tasks','20261227090000_tenant_language']; check(pending.every(x=>masterOnly.includes(x)||x===MIGRATION),'Pendencias inesperadas: '+pending.join(','))
  check(before.equipeTables.length===0||before.equipeTables.length===13,'Tabelas Equipe parciais')
 }finally{await runtime.$disconnect()}
 if(!before.pending.includes(MIGRATION)){console.log(JSON.stringify({alreadyApplied:true}));}
 else{
  const u=new URL(runtimeUrl); u.hostname=u.hostname.replace(/-pooler\./,'.'); for(const k of ['schema','connection_limit','pool_timeout','pgbouncer','statement_cache_size','sslaccept'])u.searchParams.delete(k); u.searchParams.set('sslmode','require'); const pw=decodeURIComponent(u.password); u.password=''
  const {stdout}=await run('docker',['run','--rm','-e','PGPASSWORD','postgres:18','pg_dump','--format=custom','--no-owner','--no-acl',u.href],{env:{...process.env,PGPASSWORD:pw},encoding:'buffer',timeout:600000,maxBuffer:512*1024*1024,windowsHide:true})
  const dump=Buffer.from(stdout); check(dump.subarray(0,5).toString()==='PGDMP','Dump invalido')
  const manifest={format:'brubar-pg-backup-v1',scope:'tenant',tenantId:TENANT_ID,createdAt:new Date().toISOString(),pgDumpCustom:dump.toString('base64')}
  const dir=path.join(process.env.BACKUP_ROOT||path.join(process.cwd(),'backups'),'tenant',TENANT_ID); await mkdir(dir,{recursive:true})
  const artifactPath=path.join(dir,'pre-equipe-'+Date.now()+'.brubar-backup'); await writeFile(artifactPath,encryptBackup(Buffer.from(JSON.stringify(manifest))),{flag:'wx'})
  const verified=await verifyBackup(artifactPath)
  check(verified.tenantId===TENANT_ID,'Backup divergente')
  console.log(JSON.stringify({backupVerified:true,createdAt:verified.createdAt}))
  const adminUrl=await ownerUrl()
  check(new URL(adminUrl).username==='neondb_owner','Papel dono inesperado')
  check(databaseResourceId(adminUrl)===databaseResourceId(runtimeUrl),'Projeto Neon divergente do tenant')
  if(tenant.databaseResourceId)check(databaseResourceId(adminUrl)===tenant.databaseResourceId,'Resource divergente do cadastro')
  const admin=new PrismaClient({datasourceUrl:adminUrl})
  try{
   const binding=await admin.databaseBinding.findUnique({where:{id:1}})
   check(binding?.subject===TENANT_ID,'Binding dono divergente')
  }finally{await admin.$disconnect()}
  const cli=path.join(process.cwd(),'node_modules','prisma','build','index.js')
  await run(process.execPath,[cli,'db','execute','--schema','prisma/schema.prisma','--file',path.join('prisma','migrations',MIGRATION,'migration.sql')],{env:{...process.env,DATABASE_URL:adminUrl},timeout:600000,maxBuffer:8*1024*1024,windowsHide:true})
  await run(process.execPath,[cli,'migrate','resolve','--applied',MIGRATION],{env:{...process.env,DATABASE_URL:adminUrl},timeout:600000,maxBuffer:8*1024*1024,windowsHide:true})
  console.log(JSON.stringify({migrationApplied:MIGRATION}))
 }
 // Grants idempotentes ao papel runtime do tenant teste.
 const adminUrl=await ownerUrl()
 check(databaseResourceId(adminUrl)===databaseResourceId(runtimeUrl),'Projeto Neon divergente grants')
 const role='brubar_'+TENANT_ID.replaceAll('-','')
 check(new URL(runtimeUrl).username===role,'Papel runtime inesperado')
 const admin=new PrismaClient({datasourceUrl:adminUrl})
 try{
  for(const t of TABLES)await admin.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${t}" TO "${role}"`)
 }finally{await admin.$disconnect()}
 const rt=new PrismaClient({datasourceUrl:runtimeUrl})
 try{
  const counts={}
  for(const t of TABLES){const r=await rt.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}"`);counts[t]=r[0].n}
  const mig=await rt.$queryRawUnsafe("SELECT migration_name FROM \"_prisma_migrations\" WHERE migration_name='20261229210000_brubar_equipe' AND finished_at IS NOT NULL")
  check(mig.length===1,'Migration nao registrada')
  const probe='probe-'+Date.now(); await rt.$executeRawUnsafe(`INSERT INTO "EquipeRole" (id,"establishmentId",name,permissions,"updatedAt") VALUES ('${probe}','establishment','Probe temporario',ARRAY[]::text[],CURRENT_TIMESTAMP)`); await rt.$executeRawUnsafe(`DELETE FROM "EquipeRole" WHERE id='${probe}'`); console.log(JSON.stringify({tablesVerified:TABLES.length,counts,migrationRegistered:true,writeProbe:true}))
 }finally{await rt.$disconnect()}
}
main().catch(e=>{console.error(JSON.stringify({error:String(e?.message||e).replace(/postgres(?:ql)?:\/\/\S+/gi,'[redacted]')}));process.exitCode=1})
