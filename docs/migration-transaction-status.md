# Colunas próprias para "a receber" e "baixa de conta" em `transactions`

> **Como aplicar:** colar o bloco do passo 1 no **Supabase SQL Editor** (ou
> pedir ao Lovable para aplicá-lo). **Não** aplicar via migration local: a
> regra do `AGENTS.md` é que o esquema muda pelo Lovable, não à mão em
> `supabase/migrations/` nem em `drizzle/`.
>
> **Status: NÃO APLICADO — nada aqui foi executado no banco ao vivo.**
>
> Hoje essas duas informações vivem codificadas em `description`:
> `"[A RECEBER] Fonte: X | descrição"` e `"Baixa de conta: <categoria> | <mês>"`,
> com parse por prefixo em `src/lib/finance.ts` (`receivableDetails()`).
> Funciona, mas qualquer edição manual da descrição quebra a semântica.
> Esta migration cria as colunas próprias e preenche as linhas existentes
> a partir das descrições.

## Decisão registrada: os prefixos nas descrições são MANTIDOS por enquanto

**Não** remover os prefixos nesta etapa. Motivos:

1. O código ainda **escreve** os prefixos ao criar lançamentos
   (`lancar.tsx` monta `"[A RECEBER] Fonte: X | ..."`;
   `index.tsx` monta `"Baixa de conta: <categoria> | <mês>"` ao dar baixa).
   Remover os prefixos do banco sem mudar o código faria os novos lançamentos
   voltarem com prefixo e os antigos sem — comportamento inconsistente.
2. O mês da baixa vive **só** na descrição (`"Baixa de conta: Aluguel |
2026-12"`): não há coluna de mês para a baixa. Apagar o prefixo apagaria
   o mês junto, e a tela de Início deixaria de saber a qual mês a baixa
   pertence. Remover esse prefixo exige antes uma coluna (ou regra) para o mês.
3. O `select` do provider ainda **não busca** as novas colunas (de propósito:
   buscá-las antes de existirem quebraria a query — ver "Depois da migration").
   Enquanto o código lê por prefixo, o prefixo precisa continuar lá.

A limpeza dos prefixos fica para o passo "Depois da migration" abaixo, com o
SQL pronto — só para rodar **depois** de o código parar de escrevê-los.

## 1. SQL exato — aplicar via Lovable / Supabase SQL Editor

```sql
-- Colunas novas, todas nullable: linhas antigas ficam com NULL até o backfill,
-- e o código continua funcionando (o normalizador cai para o parse por prefixo).
alter table public.transactions
  add column if not exists status text
    check (status is null or status in ('receivable', 'received')),
  add column if not exists kind text
    check (kind is null or kind in ('bill_settlement')),
  add column if not exists source text;

-- Backfill: "a receber" -> status='receivable', source=X.
-- '[A RECEBER] Fonte: X | descrição' -> source='X';
-- '[A RECEBER] <descrição sem fonte>' -> source=NULL.
update public.transactions
set status = 'receivable',
    source = case
      when description like '[A RECEBER] Fonte: %'
      then nullif(btrim(split_part(split_part(description, 'Fonte: ', 2), ' | ', 1)), '')
      else null
    end
where description like '[A RECEBER] %'
  and status is null;

-- Backfill: baixa de conta -> kind='bill_settlement'.
update public.transactions
set kind = 'bill_settlement'
where description like 'Baixa de conta: %'
  and kind is null;
```

Valores e semântica:

| Coluna   | Valores             | Significado                                                                                                                                                                                         |
| -------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status` | `NULL`              | Lançamento comum (recebido/pago).                                                                                                                                                                   |
| `status` | `'receivable'`      | Conta a receber pendente (ainda não entrou no saldo).                                                                                                                                               |
| `status` | `'received'`        | **Reservado:** para um fluxo futuro em que o "a receber" é marcado como recebido sem apagar a linha. Hoje o app apaga o pendente e cria um recebimento novo, então nada escreve `'received'` ainda. |
| `kind`   | `NULL`              | Lançamento comum.                                                                                                                                                                                   |
| `kind`   | `'bill_settlement'` | Despesa criada pela baixa de uma conta do orçamento do mês.                                                                                                                                         |
| `source` | `NULL` ou texto     | Fonte do "a receber" (ex.: `"Cliente Y"`). Só faz sentido com `status='receivable'`.                                                                                                                |

A lógica de parse/backfill acima é a mesma implementada em forma pura e
testada em `src/lib/finance.ts` (`backfillTransactionFields()`, testes em
`src/lib/transaction-status.test.ts`): o SQL e a função TypeScript foram
escritos para concordar, incluindo o caso "sem fonte" (`source = NULL`, e não
`"Fonte não informada"`).

### Verificação (rodar depois do passo 1)

```sql
-- Quantos registros o backfill atingiu (comparar com o esperado antes de aplicar)
select status, kind, count(*)
from public.transactions
group by status, kind
order by status nulls first, kind nulls first;

-- Amostra: conferir se a fonte foi extraída certo
select description, status, kind, source
from public.transactions
where status = 'receivable'
limit 10;

-- Não pode haver 'a receber' com prefixo e status diferente de 'receivable',
-- nem baixa de conta sem kind (o backfill cobre todos os prefixos existentes)
select count(*) as inconsistentes
from public.transactions
where (description like '[A RECEBER] %' and status is distinct from 'receivable')
   or (description like 'Baixa de conta: %' and kind is distinct from 'bill_settlement');
-- Esperado: 0
```

## 2. O que já foi feito em código (nesta entrega)

- `src/lib/finance.ts`: `transactionSchema` aceita `status`, `kind` e
  `source` como **opcionais e anuláveis** — linhas sem as colunas (select
  atual) e linhas com `NULL` passam na validação.
- `src/lib/finance.ts`: `normalizeTransaction()` prefere as colunas quando
  presentes (não-nulas) e cai para o parse por prefixo quando ausentes.
  `isReceivable()` / `isBillSettlement()` encapsulam o teste.
- `src/routes/index.tsx` e `src/routes/projecao.tsx` usam o normalizador
  onde antes liam o prefixo direto — comportamento **idêntico** para os dados
  atuais.
- Testes puros em `src/lib/transaction-status.test.ts` (normalizador, backfill
  e schema).

## 3. Depois da migration — mudar o código (não fazer antes)

> **Por que o `select` NÃO foi mudado agora:** o provider busca as transações
> com `.select("id,date,type,amount,category,description")`. Se `status`,
> `kind` ou `source` entrassem nesse `select` antes de existirem no banco ao
> vivo, o PostgREST devolveria erro de coluna desconhecida e a query inteira
> do plano (`["house-plan", user.id]`) falharia — o app ficaria sem dados.
> Só é seguro incluí-las **depois** de o passo 1 ter sido aplicado e
> verificado no banco ao vivo.

Depois de aplicar e verificar o passo 1, nesta ordem:

1. **`src/components/plan/provider.tsx`**, na busca de transações
   (função `queryFn`, hoje
   `.select("id,date,type,amount,category,description")`): trocar por
   `.select("id,date,type,amount,category,description,status,kind,source")`.
   A partir daí o normalizador passa a ler as colunas.
2. **`src/components/plan/provider.tsx`**, função `add()`: ao inserir um
   "a receber", incluir `status: "receivable"` e `source: <fonte>`; ao
   inserir uma baixa de conta, incluir `kind: "bill_settlement"`. Hoje esses
   valores vão só na `description`.
3. **`src/routes/lancar.tsx`** e **`src/routes/index.tsx`**
   (`paymentDescription`): parar de montar o prefixo na `description` e
   passar a gravar só a descrição limpa + as colunas do passo 2. Manter o
   `normalizeTransaction()` como fallback para linhas antigas.
4. **Só depois do passo 3**, limpar os prefixos das linhas antigas (o app
   não escreve mais prefixos, então nada volta a criá-los):

```sql
-- ATENÇÃO: rodar SOMENTE depois de o código parar de escrever os prefixos.
-- "A receber": tira o prefixo e a fonte; sem separador ' | ', usa a descrição
-- padrão 'Valor a receber' (mesma regra de receivableDetails()).
update public.transactions
set description = case
  when position(' | ' in description) > 0
  then substr(description, position(' | ' in description) + 3)
  else 'Valor a receber'
end
where status = 'receivable'
  and description like '[A RECEBER] %';

-- "Baixa de conta": NÃO há SQL de limpeza aqui de propósito — o mês da baixa
-- vive só na descrição e seria perdido. Antes de limpar, criar uma coluna
-- (ex.: settlement_month) ou outra regra para guardar o mês.
```

5. Depois da limpeza, o `normalizeTransaction()` continua valendo como
   compatibilidade (linhas sem coluna ou com `NULL` caem no parse), e o
   `receivableDetails()` pode ser removido quando não houver mais nenhuma
   descrição com prefixo no banco.
