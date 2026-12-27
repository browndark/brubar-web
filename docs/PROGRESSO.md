# Progresso atual

Última validação técnica registrada (2026-12-27):

- 153 testes automatizados verdes.
- Build de produção concluído.
- CI de qualidade verde na main até o PR #5.
- Trabalho posterior na branch `feat/brubar-local-2026-12-27`, sem merge.
- Funcionários por cargo, vendas da equipe e funil de leads testados ao vivo.
- O Doutor treinado com baterias acima de 11 mil interações.
- Premium completo testado ao vivo; WhatsApp na 2.0.
- Idioma do cliente na criação da conta.

## Pendências de lançamento
- Deploy de produção e fotos persistentes.
- Backup fora do servidor e teste de restauração.
- Privacidade/termos com dados do controlador.
- Reconciliar branches locais com a main via PR aprovado.

# Progresso atual

Última validação técnica registrada:

- 11 arquivos de teste.
- 62 testes automatizados.
- Typecheck concluído.
- Lint concluído.
- Build de produção concluído.
- 8 verificações do pentest local concluídas.
- Nenhuma falha no pentest local atual.
- Login tenant validado com cookie e CSRF.
- Login CRM validado com desafio MFA.
- Sincronização e rotas administrativas protegidas contra acesso anônimo.
- Rotas da aplicação, CRM e privacidade respondem HTTP 200.

## Concluído

- PWA offline-first.
- IndexedDB por tenant.
- Sincronização com fila, cursor e tombstones.
- CRM administrativo.
- Perfis mestre, operação e suporte.
- Auditoria técnica.
- MFA TOTP mestre.
- Cookies HttpOnly e CSRF.
- Rate limiting persistente.
- Planos e entitlements.
- Minha assinatura.
- Onboarding persistido.
- Pagamentos manuais e arquitetura de gateway.
- Cupons e descontos comerciais.
- Preparação de staging com bancos separados.
- Provisionamento staging idempotente com role, senha, database e limite de pool por tenant.
- Teste unitário de credenciais e nomes separados por tenant.
- Painel Render autenticado e confirmado: instância `brubar-db` PostgreSQL 18 Free, 256 MB RAM, 1 GB storage e 4,97% utilizado.
- Render Free confirmado sem connection pooling gerenciado, sem read replica, sem high availability e com expiração em 30 dias.
- Pré-verificação do PostgreSQL local concluída sem alteração: PostgreSQL 18 está ativo na porta 5432.
- Foram detectados 14 sessões conectadas e bancos locais existentes; a alteração temporária de `pg_hba.conf` foi cancelada para não afetar outros sistemas.
- Docker está instalado, mas o engine não iniciou e o WSL não está habilitado no ambiente atual.
- Nenhuma credencial administrativa foi criada ou armazenada.
- Provisionamento real não executado.
- Acesso cruzado real não executado.
- Rollback e restauração reais não executados.
- Limites reais de connection/storage não exercitados além da leitura do painel.
- Consulta local PostgreSQL confirmou que o usuário operacional não possui `SUPERUSER`, `CREATEDB` ou `CREATEROLE`.
- Provisionamento staging requer credencial administrativa separada; o usuário atual não foi usado para provisionar banco.
- Script `npm run staging:cross-tenant` disponível para testar dois bancos reais em staging.
- O piloto real não foi executado: o usuário informou que ainda não possui instância staging configurada.
- Provisionamento real, acesso cruzado real, rollback real e teste de limites permanecem pendentes até a credencial administrativa ser configurada fora do repositório.
- Rollback, backup e remoção de role/database documentados sem execução automática.
- Render Free suporta apenas uma instância Postgres, expira em 30 dias e não oferece backups ou pool gerenciado.
- O staging compartilhado está preparado para instância separada/paga; não está ativo em produção.
- Documentação técnica LGPD.
- Checklist de pentest.
- Índices de baixo custo.

## Pendências bloqueadas por decisão externa

- Publicação da política LGPD após revisão jurídica.
- Canal do controlador/encarregado.
- Pentest externo autorizado.
- MFA de perfis operacionais ou suporte.
- Contratação de gateway de pagamento.
- Backup pago ou serviço gerenciado de banco.
- Deploy em produção.

## Pendências técnicas futuras

- Cookies também podem ser adotados integralmente em suporte; manter compatibilidade temporária Bearer.
- Versionamento de conflito por campo.
- Observabilidade distribuída por tenant.
- Backup individual automatizado e restauração validada.
- Testes de integração com banco real executados em staging.
- Integrações Premium: WhatsApp, fidelidade, cupons operacionais, estoque e IA.
