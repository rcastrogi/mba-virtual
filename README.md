# Music Beat Academy — sala virtual

Protótipo de aulas de música em português do Brasil. **Use somente dados fictícios**, mesmo quando hospedado: a aplicação ainda não está pronta para dados reais ou de menores.

## Executar localmente

É necessário Node.js 22 ou superior. Na pasta do projeto:

```powershell
npm ci
npm run create-admin
npm start
```

Crie a primeira conta pelo terminal interativo, com o servidor parado. A senha não aparece na tela e deve ter pelo menos 8 caracteres. Depois abra `http://localhost:3000/`. O arquivo `data\demo.json` é criado com dados fictícios e não deve ser compartilhado.

Para executar os testes: `npm test`. Os testes de PostgreSQL usam PGlite; eles não substituem testes em uma instância PostgreSQL real nem na infraestrutura do Render.

## Contas e acesso

- A administração cadastra alunos, cria convites e gerencia contas. O convite de conta é exibido para envio manual, vale 48 horas e só pode ser usado uma vez. Criar outro convite para o mesmo e-mail invalida os anteriores ainda não usados.
- Em **Modalidades**, a administração pode adicionar ou renomear opções. Ao renomear, os vínculos de alunos e aulas são atualizados. Em **Alunos**, selecione uma ou mais modalidades cadastradas. Nomes de dados antigos são preservados na lista.
- Aluno é vinculado a um cadastro; responsável, a um ou mais. Eles veem apenas os dados e aulas dos alunos vinculados. Responsáveis não podem alterar atividades.
- Professores veem as aulas atribuídas a eles e os alunos dessas aulas. A administração precisa atribuir o professor à primeira aula de cada aluno; em aulas antigas, use **Vincular professor**. Professores podem agendar aulas apenas para alunos já vinculados a eles.
- Em **Minhas aulas**, a administração ou o professor responsável registra, a partir do horário agendado, o resultado da aula, a presença ou ausência confirmada manualmente e as observações pedagógicas. Relatórios são privados para esses perfis; alunos e responsáveis não os recebem. A aula com registro não pode ser remarcada, cancelada ou atribuída a outro professor: corrija o relatório ou, se necessário, exclua-o expressamente antes de alterar a aula. A exclusão é permanente e não há auditoria de alterações.
- Em **Acompanhamento**, a administração vê o conjunto da escola e pode filtrar por professor; professores veem suas próprias aulas e atividades de autoria identificada. Os filtros de aluno, modalidade e período também estão disponíveis. O período usa a data agendada da aula ou a data de criação da atividade; atividades antigas sem autoria ou modalidade não entram nos filtros correspondentes. A frequência é calculada apenas sobre presenças e ausências registradas, nunca pela conexão à sala.
- Materiais ligados a uma aula são visíveis apenas para quem tem acesso à aula. Bandas ficam restritas à administração. A desativação de uma conta encerra suas sessões no servidor.
- Senhas usam scrypt; sessões e limite de tentativas ficam na memória do processo. Reiniciar o servidor encerra as sessões. Não há recuperação de senha, envio automático de e-mail ou auditoria completa.

## Preparação para Render e `/mba`

O plano escolhido é substituir temporariamente o serviço web do CondoGer, **sem alterar ou apagar seus dados**, e usar um schema separado no PostgreSQL existente. Não houve publicação nem alteração no Render. Quando a substituição ocorrer, o endereço principal deixará de servir o CondoGer; este protótipo atenderá apenas `/mba/` e suas rotas. Preserve o código, configuração e procedimento de retorno do CondoGer.

O armazenamento PostgreSQL usa uma tabela JSONB no schema fixo `music_beat_academy`, com transações para serializar alterações. É uma adaptação para este protótipo, não um modelo relacional pronto para produção. **Não importa automaticamente os dados locais**; o banco começa vazio.

Antes de qualquer alteração no banco compartilhado:

1. Confirme o plano, acesso e backups recuperáveis do PostgreSQL. Verifique que o schema `music_beat_academy` não existe e obtenha autorização para criá-lo.
2. Com um administrador do banco, crie esse schema e um usuário específico da academia com acesso apenas ao necessário nesse schema. Não use a conta nem as permissões amplas do CondoGer. O isolamento depende das permissões efetivamente configuradas e não impede acesso por administradores do banco.
3. Configure `DATABASE_URL` com a conexão desse usuário por canal seguro, sem registrar a senha em código, arquivos versionados, comandos compartilhados ou conversas. Use a URL interna quando aplicação e banco estiverem na mesma região do Render. Para conexão externa, configure TLS e validação apropriados.
4. Execute `npm run init-db` **uma única vez**, usando essa conexão. O comando cria `music_beat_academy.app_data` e falha se a tabela já existir; não apaga nem substitui tabelas existentes. O schema deve ter sido criado previamente.
5. Execute `npm run create-admin` em um terminal interativo com a mesma conexão. Não há senha padrão. Se usar uma conexão externa para esses comandos, restrinja o acesso à rede e utilize TLS.

Para preparar o serviço no Render, depois de concluídas essas etapas e mediante autorização para publicar:

| Configuração | Valor |
| --- | --- |
| Comando de instalação | `npm ci --omit=dev` |
| Comando de início | `npm start` |
| `DATABASE_URL` | Conexão privada e específica da academia |
| `HOST` | `0.0.0.0` |
| `APP_ORIGIN` | Origem HTTPS exata, por exemplo `https://www.condoger.com.br`, sem caminho nem barra final |
| `BASE_PATH` | `/mba` |
| Health check | `/mba/` |

O Render fornece `PORT`. A origem deve corresponder ao domínio realmente usado pelo navegador; configure DNS, domínio e HTTPS antes de testar. Com `BASE_PATH=/mba`, a aplicação redireciona `/mba` para `/mba/` e gera convites com o prefixo. Fora do Render, sem `DATABASE_URL`, o protótipo usa o arquivo local; em produção ou no Render, iniciar sem banco configurado falha em vez de usar dados temporários.

Confira se seu plano oferece os meios necessários para executar a inicialização: serviços gratuitos do Render não oferecem shell, e o PostgreSQL gratuito tem prazo de expiração. Verifique os [planos e limitações atuais](https://render.com/docs/free) antes de qualquer implantação. Crie os dados iniciais sem expor o banco ou credenciais.

## Recursos e limitações

- Um aluno pode estudar várias modalidades. Há agenda, recorrência limitada, materiais por link, atividades e sala de vídeo para até seis participantes.
- A sala usa WebRTC entre navegadores; sinalização e controle de presença ficam na memória de uma única instância. Reinícios interrompem sessões e salas; não escale para múltiplas instâncias com a implementação atual. Clientes modificados podem manter conexões de mídia já estabelecidas mesmo após uma revogação.
- As animações começam ativadas, inclusive quando o dispositivo indica preferência por movimento reduzido. O botão **Animações** permite desativá-las ou reativá-las; a escolha é salva no navegador quando possível.
- A câmera e a partitura compartilhada aparecem em janelas independentes, redimensionáveis na visualização de cada participante. Para exibir uma partitura, compartilhe a janela ou aba em que ela está aberta. Não há envio de arquivos, áudio do sistema ou gravação.
- Câmera, microfone e compartilhamento de tela exigem `localhost` ou HTTPS. Para redes reais é necessário avaliar e implantar STUN/TURN: `ICE_SERVERS` aceita uma lista JSON entregue aos navegadores; não inclua credenciais que não possam ser expostas. A configuração, por si só, não implanta os servidores.
- A segurança ainda exige revisão independente, controle de tentativas adequado atrás do proxy, gestão de sessões, recuperação de senha, monitoramento, backup e testes reais. Também são necessárias análise de privacidade e adequação à LGPD antes de usar dados reais, especialmente de crianças.
- Horários usam o fuso do navegador; não há envio de lembretes com a página fechada, sincronização de metrônomo ou garantia de latência adequada para tocar em conjunto.
