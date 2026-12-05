# Piloto de integração bancária — arquitetura e como ligar

> **Estado (Bloco E, dez/2026): piloto de arquitetura, sem conexão real.**
> Nada no código fala com banco ou agregador nenhum. Os adaptadores
> (`PluggyAdapter`, `BelvoAdapter` em `src/lib/bank-ingestion.ts`) existem
> para fixar a interface e lançam `BankNotConfiguredError` sempre. O que já
> funciona de verdade, no navegador: normalização de eventos, deduplicação
> por `external_id` + usuário, e o fluxo pendente → confirmado/rejeitado,
> com persistência local por usuário (`grana:bank-imported:<user.id>`).
> A rota `/banco` é a tela do piloto.

## Arquitetura-alvo

```
Banco (C6) → agregador (Pluggy ou Belvo) → webhook ou polling
  → endpoint de ingestão (Supabase Edge Function — NÃO o app web)
  → validação de assinatura + gravação do evento bruto (auditoria)
  → deduplicação por external_id + user_id
  → imported_transactions (status 'pending')
  → sugestão de categoria → revisão do usuário em /banco
  → confirmação → transactions → alertas + projeção atualizada
```

Regras que não mudam:

- **O app web nunca recebe webhook direto** e nunca guarda segredo: tokens
  do agregador e chaves de webhook ficam só no servidor (Lovable Secrets /
  Supabase Vault), nunca no bundle e nunca no repo.
- **Nunca pedir nem armazenar** senha do banco, número completo do cartão,
  CVV ou token em texto claro. O fluxo é OAuth/consentimento no ambiente do
  banco/agregador; o app guarda só um token revogável, criptografado, no
  servidor. A tela do app só exibe os últimos 4 dígitos (`account_label`).
- **Idempotência é obrigatória**: o mesmo evento pode chegar duas vezes
  (reenvio de webhook, nova sincronização). A chave é `external_id` do
  agregador + `user_id`, com unique constraint no servidor — o
  `dedupeImported()` do cliente é só a primeira barreira.
- **Tempo real não é prometido**: na prática os agregadores consultam o
  Open Finance periodicamente (polling) e/ou emitem webhooks próprios quando
  detectam movimentação nova. "Caiu na hora" depende do agregador e do banco.
- **Minimização (LGPD)**: importar só data, valor, estabelecimento e
  categoria sugerida — não puxar extrato completo "porque sim".
- **Consentimento explícito e revogável**, com tela de revogação e exclusão
  dos dados importados.

## Esqueleto da Edge Function / endpoint de ingestão

Isto é um esqueleto — **não existe ainda no repo** e só deve ser criado via
Lovable/Supabase, com os segredos no Vault. O endpoint valida a assinatura
do webhook, grava o evento bruto para auditoria e só depois normaliza e
deduz duplicata.

```ts
// supabase/functions/bank-webhook/index.ts (ESQUELETO — não implementado)
import { createClient } from "@supabase/supabase-js";

// Segredos SÓ via ambiente do servidor (Supabase Vault / Lovable Secrets):
//  - AGGREGATOR_WEBHOOK_SECRET: segredo compartilhado p/ validar a assinatura
//  - SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: acesso ao banco no servidor
const WEBHOOK_SECRET = Deno.env.get("AGGREGATOR_WEBHOOK_SECRET")!;
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// 1. Validação de assinatura HMAC (o agregador assina o corpo bruto com o
//    segredo compartilhado; sem assinatura válida, rejeitar com 401).
//    Comparação em tempo constante para não vazar informação por timing.
async function isValidSignature(rawBody: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expectedHex = [...new Uint8Array(expected)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // Comparar em tempo constante (mesmo tamanho; rejeitar se diferir).
  if (expectedHex.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expectedHex.length; i++)
    diff |= expectedHex.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const rawBody = await req.text();
  if (!(await isValidSignature(rawBody, req.headers.get("x-webhook-signature")))) {
    return new Response("Assinatura inválida", { status: 401 });
  }
  const event = JSON.parse(rawBody); // Validar com o mesmo schema de src/lib/bank-ingestion.ts
  // 2. Gravar o evento BRUTO para auditoria (tabela bank_events), antes de
  //    qualquer processamento — se algo der errado depois, dá para reprocessar.
  const { error: auditError } = await supabase.from("bank_events").insert({
    user_id: event.user_id, // resolvido a partir da conexão do agregador
    provider: event.provider,
    external_id: event.external_id,
    raw: event,
  });
  if (auditError) return new Response("Falha ao registrar evento", { status: 500 });
  // 3. Idempotência: unique (user_id, external_id) em imported_transactions.
  //    O insert com onConflict ignora o reenvio do mesmo evento.
  const { error } = await supabase.from("imported_transactions").upsert(
    {
      user_id: event.user_id,
      external_id: event.external_id,
      source: "bank",
      statement_date: event.date,
      description: event.description,
      amount: event.amount, // assinado: negativo = saída
      type: event.amount < 0 ? "despesa" : "recebimento",
      status: "pending",
      raw: event,
    },
    { onConflict: "user_id,external_id", ignoreDuplicates: true },
  );
  if (error) return new Response("Falha ao importar", { status: 500 });
  return new Response("ok", { status: 200 });
});
```

Tabelas que o Lovable precisa criar antes (ver também
`docs/automation-tables.md`, que já especifica `imported_transactions`):

- `bank_connections` (`user_id`, `provider`, `institution`, `account_last_four`,
  `consent_expires_at`, `status`, token cifrado no servidor — nunca no cliente).
- `bank_events` (evento bruto, para auditoria e reprocessamento).
- `imported_transactions` — já especificada em `docs/automation-tables.md`
  (com `unique (user_id, external_id)` e RLS owner-only).

## O que o usuário precisa fornecer/decidir (via fluxo seguro)

Nada disto vai em chat, e-mail ou código. Tudo pelo fluxo seguro do
Lovable/Supabase (Secrets/Vault) ou pelo painel do agregador:

1. **Agregador escolhido**: Pluggy ou Belvo (avaliar cobertura do C6,
   latência real de sincronização, preço por conexão/usuário e se há webhook
   de nova transação). Decisão comercial/técnica pendente.
2. **Conta no agregador** criada pelo usuário, com o aplicativo cadastrado
   (client id/secret do agregador) — as credenciais vão para o Vault, nunca
   para o chat.
3. **Segredo do webhook** (`AGGREGATOR_WEBHOOK_SECRET`) gerado no painel do
   agregador e guardado no Vault — é ele que permite validar a assinatura
   HMAC no esqueleto acima.
4. **Consentimento Open Finance no C6**: o usuário autoriza, no ambiente do
   banco, quais contas compartilhar e por quanto tempo (até 12 meses,
   revogável a qualquer momento). O app não vê a senha do banco em nenhum
   momento.
5. **Confirmação de cobertura**: o agregador escolhido cobre o C6 para
   conta e cartão? E as parcelas do cartão vêm separadas ou como uma única
   transação? (Varia por emissor/agregador — checar no piloto, não assumir.)
6. **URL pública do endpoint** de ingestão (Edge Function) para cadastrar
   como webhook no agregador, e a decisão polling × webhook (começar com
   polling + webhook se disponível).

## O que já está pronto em código

- `src/lib/bank-ingestion.ts` (+ testes): tipos, `BankAggregator`,
  `PluggyAdapter`/`BelvoAdapter` (stubs), `normalizeBankEvent`,
  `dedupeImported`, `confirmImported`/`rejectImported`, persistência local.
- `src/routes/banco.tsx`: status, explicação honesta do piloto, passos para
  ligar, revisão de pendentes e simulação sem rede.
- `src/routes/agente.tsx` usa as importações pendentes nas recomendações.
