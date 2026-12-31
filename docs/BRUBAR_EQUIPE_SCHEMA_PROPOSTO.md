# Brubar Equipe — schema Prisma proposto (NÃO aplicado)

Fase 2, 2026-12-29. Proposta para revisão; nenhuma migration foi criada ou
aplicada, em nenhum banco. As tabelas vivem no banco isolado de cada
estabelecimento (tenant), ao lado de `Establishment`/`AdminUser`, nunca no
banco master do CRM.

```prisma
model EquipeRole {
  id              String           @id @default(uuid())
  establishmentId String
  name            String
  permissions     String[]         // chaves de src/domain/equipe.ts, sanitizadas no servidor
  isOwner         Boolean          @default(false)
  systemKey       String?          // owner/manager/waiter… quando cargo de sistema
  createdAt       DateTime         @default(now())
  updatedAt       DateTime         @updatedAt
  establishment   Establishment    @relation(fields: [establishmentId], references: [id], onDelete: Cascade)
  employees       EquipeEmployee[]

  @@unique([establishmentId, name])
  @@index([establishmentId])
}

model EquipeEmployee {
  id              String        @id @default(uuid())
  establishmentId String
  roleId          String
  name            String
  email           String
  passwordHash    String?       // nulo enquanto convite não aceito
  status          String        @default("invited") // invited | active | inactive
  dailyHours      Float
  weeklyHours     Float
  shiftStart      String        // "17:00"
  shiftEnd        String        // "23:00", pode virar a noite
  breakMinutes    Int           @default(0)
  daysOfWeek      Int[]         // 0=domingo … 6=sábado
  sessionVersion  Int           @default(1) // revogação: token carrega a versão
  inviteExpiresAt DateTime?
  deactivatedAt   DateTime?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt
  establishment   Establishment @relation(fields: [establishmentId], references: [id], onDelete: Cascade)
  role            EquipeRole    @relation(fields: [roleId], references: [id], onDelete: Restrict)

  @@unique([establishmentId, email])
  @@index([establishmentId, status])
  @@index([roleId])
}

model EquipeAuditEvent {
  id              String        @id @default(uuid())
  establishmentId String
  actorEmployeeId String
  action          String        // employee.created, role.updated, …
  targetId        String
  details         Json?
  createdAt       DateTime      @default(now())
  establishment   Establishment @relation(fields: [establishmentId], references: [id], onDelete: Cascade)

  @@index([establishmentId, createdAt])
  @@index([establishmentId, targetId])
}
```

Notas de migração futura (só com OK do Bruno, branch própria):

- Adicionar relações inversas em `Establishment` (`equipeRoles`,
  `equipeEmployees`, `equipeAuditEvents`).
- Semear cargos de sistema por estabelecimento na ativação do Premium,
  a partir de `SYSTEM_ROLES`; proprietário inicial ligado ao dono atual.
- Token de sessão do funcionário carrega `employeeId` + `sessionVersion`;
  backend compara com o banco a cada rota protegida (revogação imediata).
- Downgrade do Premium: tabelas e histórico preservados, acesso bloqueado
  pelo entitlement, nada é apagado.
- Backup/restauração do tenant já cobre as tabelas novas por serem do
  banco do estabelecimento; validar no teste de restore antes de homologar.
