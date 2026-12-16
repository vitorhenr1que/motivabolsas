# Renovação semestral

A virada não exige atualização em massa de `User.currentPayment`. Cada bolsa tem um registro por aluno e semestre em `ScholarshipPeriod`. A primeira adesão representa zero renovações. O contador exibido soma apenas as renovações confirmadas. Um aluno pode voltar após uma pausa sem cobrança automática dos períodos intermediários.

O aluno assina o contrato uma única vez. Um contrato com status `SIGNED` do próprio aluno libera os boletos dos semestres seguintes, inclusive quando o documento antigo não tem semestre registrado. O período do contrato indica sua emissão. A renovação exige a confirmação do pagamento do semestre escolhido. Não vincule o contrato original a cada renovação na importação.

## Antes de ativar

1. Faça backup e ensaie em uma cópia do MySQL. A confirmação de campanhas e a baixa manual usam a chave do painel. Se apenas `NEXT_PUBLIC_ADMIN_KEY` estiver configurada, ela será aceita. Se ambas existirem, `ADMIN_KEY` tem prioridade. Prefira a variável privada para evitar que a chave seja incluída no código do navegador. Mantenha as credenciais do Inter disponíveis no servidor para verificar as notificações bancárias.
2. Gere o cliente com `npx prisma generate` antes do build. A saída em `src/generated/prisma` é local e ignorada pelo Git. Aplique `npx prisma migrate deploy` no banco de destino antes de servir o novo código. Coordene a transição para evitar gravações pelo aplicativo antigo entre a migração e a publicação.
3. Verifique o suporte a transações com `node scripts/ensure-scholarship-engine.cjs`. Se houver tabelas MyISAM ou chaves ausentes, confira o backup e execute o mesmo comando com `--apply` antes de importar. A alteração pode bloquear gravações por alguns instantes.
4. A migração preserva os campos antigos e marca para conferência cadastros com pagamento, assinatura ou contador positivo. Sem vigência configurada, a consulta continua no modo anterior. Novas emissões já ficam vinculadas ao período. Boletos anteriores sem vínculo entram em conferência quando o Inter confirma o pagamento.
5. Execute os comandos abaixo com `DATABASE_URL` apontando explicitamente para o banco de destino. Mantenha os arquivos com dados pessoais em pasta privada fora do repositório.

```sh
node scripts/reconcile-scholarships.cjs > "$HOME/inventario-bolsas.json"
node scripts/reconcile-scholarships.cjs "$HOME/bolsas-conferidas.json"
```

O primeiro comando lista cadastros em revisão, referências antigas, pagamentos sem vínculo e cobranças abertas ou duplicadas. O segundo simula a importação em uma transação e desfaz as gravações. O arquivo de entrada é uma lista revisada pela equipe. Confira o código e CPF no extrato do Inter e o semestre no contrato ou comprovante. Priorize 2027.1 e inclua boletos antigos ainda pagáveis. A data de cadastro e o contador antigo não provam o semestre.

```json
[
  {
    "userId": "id-do-aluno",
    "cpf": "00000000000",
    "operator": "Nome do responsável",
    "evidence": "Referência do comprovante ou contrato conferido",
    "periods": [
      {
        "period": "2027.1",
        "kind": "ADMISSION",
        "confirmedAt": "2026-12-10T15:00:00-03:00",
        "codigoSolicitacao": "codigo-do-inter",
        "due": "2026-12-15",
        "contractId": "id-do-contrato"
      }
    ]
  }
]
```

Use `RENEWAL` para renovação. Omita `confirmedAt` para cobranças em aberto. Omita `contractId` quando não houver documento comprovado e omita o código e o vencimento para baixas manuais sem boleto. Para alguém que apenas assinou e nunca pagou, informe o contrato no período pendente. Inclua um único registro por aluno e semestre. Não inclua cadastros inconclusivos. A importação retira os alunos informados da revisão.

Se o período salvo em `PaymentPeriod` divergir do comprovante, a simulação falhará. Após verificar a divergência, detalhe a evidência e informe `correctPeriod: true` no item. O histórico original permanece disponível e o novo vínculo prevalece. Para uma emissão sem resposta, procure primeiro a cobrança no Inter. Se localizada, informe `reservationId` com o identificador da tentativa e o código real. Use `closed: true` para uma cobrança comprovadamente encerrada sem pagamento. Não libere nova emissão enquanto houver dúvida. Investigue duplicidades financeiras antes de contatar o aluno.

Após conferir os totais da simulação, aplique o mesmo arquivo. A operação é transacional. Use lotes menores se a conferência exceder dois minutos.

```sh
node scripts/reconcile-scholarships.cjs "$HOME/bolsas-conferidas.json" --apply
```

## Virada de 2026.2 para 2027.1

Em **Usuários → Semestres da bolsa**, informe vigência 2026.2, captação 2027.1 e renovação 2027.1. A abertura é imediata se a data estiver vazia. Para programar a vigência, preencha o próximo semestre e a data de início. A aplicação calcula as datas à meia-noite da Bahia a cada consulta. A próxima campanha precisa ser definida pelo administrador.

Confira a prévia e valide com o extrato quem já confirmou 2027.1. Os alunos em revisão ficam fora da renovação automática. Compare os confirmados com os pendentes antes de enviar avisos. Para consultar um período específico, use o filtro de semestre na lista de usuários ou envie `period` nas APIs de relatório. Sem filtro, a lista de pagos usa a vigência e a de renovações pendentes usa a campanha aberta.

Para pausar, limpe o semestre de renovação e sua data, mantendo a vigência. Para retornar à leitura anterior, limpe também vigência e programação. Os dados históricos são preservados. Revise as divergências antes de voltar ao modo anterior, pois o campo antigo não distingue pagamentos antecipados. Não zere os cadastros.

## Testes

Execute `node --test tests/*.test.cjs`. Para incluir o cenário de integração, use uma base MySQL descartável vazia em localhost chamada `motiva_test`, aplique as migrações nela e defina `SCHOLARSHIP_TEST_URL` com a URL dessa base. Os testes usam dados fictícios e simulam o Inter e o Google Drive.
