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

## Backup manual do PostgreSQL local

Este procedimento copia somente a linha JSONB da academia, não o banco inteiro, outros schemas, permissões ou configurações. O arquivo JSON gerado **não é compatível** com os backups `.dat` do Render ou com o restore do pgAdmin; estes continuam exigindo as ferramentas PostgreSQL apropriadas. Não há agendamento, retenção automática, criptografia ou verificação de integridade. Use apenas dados fictícios nesta demonstração.
Backups completos do PostgreSQL podem conter sessões ativas. Após uma restauração completa, elas precisam ser invalidadas antes de liberar o acesso; reiniciar a aplicação não as invalida.

Escolha uma pasta existente **fora do projeto**, com permissões restritas no Windows. O arquivo contém todos os dados da academia, inclusive dados pessoais, valores financeiros, hashes de senhas e links pendentes. Não compartilhe nem publique o arquivo; proteja também quaisquer cópias. As permissões do Windows dependem das ACLs da pasta.

Em um terminal PowerShell, configure `DATABASE_URL` somente para o PostgreSQL local, usando `127.0.0.1` ou `[::1]`, sem parâmetros na URL. Não coloque senhas em comandos compartilhados nem no histórico. Por exemplo, para montar a variável interativamente, ajuste a porta se necessário:

```powershell
$usuario = Read-Host 'Usuário PostgreSQL'
$senha = Read-Host 'Senha PostgreSQL' -AsSecureString
$banco = Read-Host 'Nome do banco local'
$textoSenha = [System.Net.NetworkCredential]::new('', $senha).Password
$env:DATABASE_URL = 'postgresql://' + [uri]::EscapeDataString($usuario) + ':' + [uri]::EscapeDataString($textoSenha) + '@127.0.0.1:5432/' + [uri]::EscapeDataString($banco)
Remove-Variable textoSenha, senha
```

Para criar uma cópia consistente da linha da academia, informe um arquivo que ainda não exista:

```powershell
npm run backup-local -- create 'C:\Backups\MBA\academia.json'
```

Para **testar** a restauração, pare a aplicação e crie no PostgreSQL local um **banco separado e vazio** pelo pgAdmin, com o schema `music_beat_academy` e um usuário com as permissões necessárias nesse schema. Configure `DATABASE_URL` para esse banco de teste, não para o CondoGer nem para o banco original. Execute `npm run init-db` uma vez para criar a tabela vazia, **sem criar conta administradora**; depois:

```powershell
npm run backup-local -- restore 'C:\Backups\MBA\academia.json'
```

O comando exige confirmação interativa com o nome do banco e recusa outros schemas, tabelas ou uma tabela da academia que não esteja recém-inicializada e vazia. A restauração é transacional e não substitui bancos preenchidos. Confira os registros no banco de teste com a versão compatível da aplicação, mantendo a aplicação original parada ou apontada para outro banco. O formato e as coleções básicas são verificados, mas isso não garante que todos os vínculos e dados estejam corretos. Senhas, convites e links ainda válidos voltam ao estado do backup. Este procedimento exclui sessões do arquivo e não as restaura, inclusive se estiverem presentes em backups antigos.

Ao terminar, remova a variável do terminal com `Remove-Item Env:DATABASE_URL`. Este procedimento não restaura automaticamente um ambiente em produção nem substitui testes periódicos de recuperação de um backup completo do PostgreSQL.

## Recuperação isolada no Render

Consulte **Recovery** no banco usado pela academia. Conforme o plano, o Render oferece recuperação para um ponto no tempo (PITR) em uma **nova instância** e exportações lógicas do banco inteiro; consulte [recuperação e backups do Render](https://render.com/docs/postgresql-backups). A janela exibida pelo painel, os custos, o conteúdo e a disponibilidade dependem do plano. Uma exportação anterior à criação da academia não contém os dados posteriores.

Para ensaiar a recuperação, confirme custos e obtenha autorização antes de criar a nova instância. Escolha um ponto posterior aos dados de teste que deseja conferir, sem alterar a instância original nem as variáveis do serviço ativo. Restrinja o acesso à cópia e use uma aplicação de teste separada; valide os registros e permissões da academia e registre o resultado sem copiar dados ou credenciais para repositórios e conversas. Backups completos podem conter outros schemas e sessões: mantenha a cópia isolada, sem acesso público, e invalide as sessões antes de permitir acesso. Remova a instância de teste apenas após conferir que é a cópia correta e obter autorização. Este procedimento não foi executado e não comprova a restauração.

Revise as regras de acesso externo do PostgreSQL antes de usar dados reais. Alterações na rede de um banco compartilhado podem afetar outros serviços e exigem planejamento e autorização. Os limites de tentativas são locais ao processo e usam o endereço da conexão direta; atrás de proxy podem agrupar pessoas diferentes. Não confie em cabeçalhos de IP enviados pelo cliente sem validar toda a cadeia de proxies. Até que o controle seja projetado e testado para a infraestrutura, mantenha apenas dados fictícios.

## Contas e acesso

- O menu organiza as páginas em **Agenda**, **Ensino** e **Administração**, conforme as permissões da conta. No celular, use o botão **Menu** para abrir a navegação.
- A visão geral mostra aulas e ensaios do dia no fuso do navegador, além de pendências específicas do perfil. Esses dados são atualizados ao carregar a plataforma ou após alterações; não há atualização automática contínua.
- A administração cadastra alunos, cria convites e gerencia contas. O convite de conta é exibido para envio manual, vale 48 horas e só pode ser usado uma vez. Criar outro convite para o mesmo e-mail invalida os anteriores ainda não usados.
- Em **Filiais**, cadastre unidades; registros antigos são associados à Matriz. Cada aluno, professor e espaço pertence a uma filial. A administração acessa todas; para aulas presenciais, o espaço precisa pertencer à filial escolhida, mas aluno e professor podem pertencer a outras. A filial é opcional para aulas virtuais. As reservas usam a filial do estúdio. Não é possível transferir um espaço com compromissos futuros.
- Em **Alunos**, edite dados pessoais e endereço; em **Professores e valores**, complete o cadastro do professor após ele ativar o convite. Os campos pessoais são enviados apenas à administração. O CPF segue o formato numérico atual e é armazenado como texto. A mudança alfanumérica anunciada pela Receita Federal refere-se ao CNPJ.
- A busca de CEP é opcional e consulta o ViaCEP diretamente do navegador, compartilhando o CEP e dados técnicos de conexão com o provedor. Confira os resultados e complete número e complemento. Nesta demonstração, use somente dados fictícios, inclusive nas consultas.
- Em **Administração → Configurações**, a administração configura ou altera a senha financeira compartilhada, separada da senha de acesso. A alteração exige a senha financeira anterior; ela é armazenada como hash. Não há recuperação automática. A primeira configuração pode ser feita por qualquer administrador; combine a senha por canal seguro.
- Em **Professores e valores**, a administração associa valores por aula às modalidades do professor. Clique em **Valores por aula → Exibir valores** e informe a senha financeira para consultar ou alterar. Os valores não constam das respostas comuns e são apagados da tela ao fechar a janela. Há limite de tentativas em memória por administrador, inclusive para operações bem-sucedidas; aguarde dez minutos se atingir o limite.
- Em **Administração → Financeiro**, a administração informa a senha financeira e seleciona a competência para consultar mensalidades e apuração docente. Os valores não aparecem nas respostas comuns e são ocultados ao usar **Ocultar valores**, sair da página ou encerrar a sessão. A consulta e cada alteração consomem uma tentativa do mesmo limite financeiro.
- As mensalidades são lançadas manualmente, com aluno, vencimento e valor. Há no máximo uma mensalidade não cancelada por aluno e competência; cancelar uma pendente permite outro lançamento. A baixa é integral e manual: não realiza cobrança nem movimentação bancária. Desfazer uma baixa não devolve dinheiro. Baixas e baixas desfeitas ficam no histórico do lançamento.
- A apuração docente inclui apenas aulas com relatório de aula realizada e aluno presente, pela competência da data agendada no fuso de São Paulo. O valor vigente do professor e modalidade é fixado quando a aula se torna elegível; alterações posteriores na tabela não recalculam a aula. Se não havia valor ou a aula é anterior a esse recurso, ela fica pendente até um ajuste manual com motivo. Ajustes preservam os valores anteriores. Corrigir ou remover o relatório pode retirar a aula da apuração; se voltar a ser elegível com o mesmo professor e modalidade, o valor fixado é preservado. A apuração não registra nem realiza pagamentos a professores.
- Em **Modalidades**, a administração pode adicionar ou renomear opções. Ao renomear, os vínculos de alunos e aulas são atualizados. Em **Alunos**, selecione uma ou mais modalidades cadastradas. Nomes de dados antigos são preservados na lista.
- Em **Salas e estúdios**, a administração cadastra e edita espaços, modalidades aceitas e equipamentos. Um estúdio pode receber aulas presenciais e ensaios. Não é possível desativar um espaço ocupado no futuro, retirar uma modalidade necessária a aulas futuras ou mudar um estúdio para sala quando há ensaios futuros.
- Ao agendar uma aula, escolha **Virtual** ou **Presencial**. A presencial exige espaço ativo compatível com a modalidade; aulas antigas continuam virtuais. Aulas presenciais usam os mesmos relatórios, atividades e materiais, mas não têm link de videoconferência.
- Em **Minhas aulas**, o calendário semanal apresenta as aulas e reservas de ensaio visíveis ao perfil, no fuso do navegador. Filtre por filial, professor, modalidade, espaço ou formato e navegue entre semanas. Ensaios sem professor responsável não aparecem no filtro de professor; ensaios não possuem modalidade e não aparecem quando esse filtro está selecionado. Aulas canceladas são identificadas no calendário.
- No agendamento, selecione de 1 a 12 aulas semanais. A sequência é gravada integralmente ou não é gravada; conflitos são apresentados com os horários de São Paulo. Para sequências, conflitos confirmados de aluno ou professor com ensaios também impedem o agendamento. Ensaios antigos sem integrantes identificados geram aviso, pois não permitem verificação completa; aulas individuais mantêm os avisos existentes.
- Em **Agenda → Lembretes manuais**, a administração consulta aulas e ensaios nas próximas 24 horas e cancelamentos até o horário previsto, atualiza a lista e prepara uma mensagem para copiar e enviar individualmente. A lista usa o horário do navegador; não há envio automático, agendamento de envio ou registro de entrega. Cancelamentos continuam na lista até o horário previsto mesmo após o envio manual.
- A tela sugere o e-mail cadastrado do aluno, contas ativas de aluno e responsável vinculadas e o professor responsável ativo. Confira os contatos e destinatários antes de enviar. Para ensaios, usa os integrantes fixados na reserva; reservas antigas sem lista precisam ser revisadas e ensaios sem professor responsável exigem identificação manual. Se não houver responsável ativo ou professor identificado, a tela avisa. A inclusão no cadastro não comprova consentimento para comunicação.
- A **lista de espera** é restrita à administração. Cadastre aluno e modalidade, com filial e professor preferenciais opcionais e observações; a administração decide manualmente quando agendar ou cancelar o interesse. A aula deve manter o aluno, a modalidade e a filial escolhida, se houver; o professor é apenas uma preferência. Um agendamento bem-sucedido marca o interesse como agendado, mas não há oferta ou reserva automática e o cancelamento posterior da aula não reabre a lista.
- A administração pode **Agendar reposição** para qualquer aula, inclusive cancelada: a nova aula mantém aluno e modalidade quando a original a possui, mas pode ter outro professor, horário ou formato. Em **Minhas aulas**, o acompanhamento inclui aulas canceladas antigas: sem reposição ativa ainda não registrada, a situação é pendente; com uma reposição ativa sem relatório, agendada; com uma reposição ativa registrada como realizada, concluída. Registros como não realizada mantêm a pendência. O acompanhamento considera reposições sucessivas e agrupa cancelamentos com um cancelamento anterior da mesma sequência. A aula original permanece inalterada; frequência e cobranças não são ajustadas automaticamente. A decisão é manual e não há limite automático de reposições. Cada agendamento a partir da espera ou de uma reposição cria apenas uma aula.
- A administração cadastra e edita bandas vinculando alunos cadastrados. Em bandas antigas, o texto anterior dos integrantes permanece como histórico e deve ser revisado: ele não cria vínculos automaticamente. Integrantes externos não são cadastrados.
- A administração e professores podem reservar um estúdio para uma banda, remarcar e cancelar suas próprias reservas; a administração gerencia todas. O professor responsável é opcional e pode ser definido ou alterado na reserva; o professor que gerencia uma reserva só pode selecionar a si próprio. Professores veem as reservas que criaram ou pelas quais são responsáveis. A ocupação de salas e estúdios é compartilhada entre aulas e ensaios, e a mesma banda não pode reservar dois ensaios sobrepostos. A agenda compartilhada mostra somente espaço e horários ocupados. Datas antigas cadastradas diretamente em bandas não reservam estúdios.
- A reserva fixa os alunos vinculados à banda naquele momento. Para uma reserva antiga sem lista, a administração pode fixar uma vez os alunos atualmente vinculados à banda; confira o histórico antes de confirmar. Ao agendar ou alterar uma aula ou ensaio, conflitos de alunos e professor com ensaios ou aulas geram alertas, sem impedir o agendamento; ensaios antigos sem lista impedem a verificação completa e também geram alerta. Conflitos entre aulas ou pelo mesmo espaço continuam bloqueando a operação.
- A partir do horário previsto, a administração ou o professor responsável pode registrar repertório e presença de cada integrante fixado. O registro fica visível a todos os integrantes e seus responsáveis vinculados. Reservas com registro não podem ser alteradas ou canceladas até a exclusão expressa do registro; editar substitui o conteúdo anterior e a exclusão é permanente.
- Aluno é vinculado a um cadastro; responsável, a um ou mais. Eles veem apenas os dados e aulas dos alunos vinculados. Responsáveis não podem alterar atividades.
- Em **Ensino → Avisos**, a administração publica comunicados internos para um aluno e seus responsáveis ou para todos os alunos cadastrados naquele momento. Contas criadas depois e vinculadas a um desses alunos também poderão ver o aviso; alunos cadastrados depois não o recebem. Professores não acessam esses avisos. A leitura é marcada manualmente por cada conta, sem comprovar que o conteúdo foi lido; a administração não consulta quem marcou. Ao cancelar um aviso, ele deixa de aparecer aos destinatários, mas eles podem já ter visto ou copiado o conteúdo. Os avisos permanecem no histórico administrativo e no backup.
- Os avisos não são enviados por e-mail, WhatsApp ou notificações externas, nem aparecem automaticamente com a página fechada. Para verificar novas publicações, entre na plataforma ou use **Atualizar avisos**. Não há respostas ou conversas nesse recurso.
- Professores veem as aulas atribuídas a eles e os alunos dessas aulas. A administração precisa atribuir o professor à primeira aula de cada aluno; em aulas antigas, use **Vincular professor**. Professores podem agendar aulas apenas para alunos já vinculados a eles.
- Em **Minhas aulas**, a administração ou o professor responsável registra, a partir do horário agendado, o resultado da aula, a presença ou ausência confirmada manualmente e as observações pedagógicas. Relatórios são privados para esses perfis; alunos e responsáveis não os recebem. A aula com registro não pode ser remarcada, cancelada ou atribuída a outro professor: corrija o relatório ou, se necessário, exclua-o expressamente antes de alterar a aula. A exclusão é permanente; a auditoria registra a ação, mas não permite restaurar o conteúdo anterior.
- Na visão geral, alunos e responsáveis consultam o resultado e a frequência registrados das aulas dos alunos vinculados, inclusive registros antigos. Os textos pedagógicos dos relatórios e das avaliações permanecem privados. A frequência é informada manualmente e uma correção ou exclusão do relatório altera a informação exibida.
- Em **Acompanhamento**, a administração vê o conjunto da escola e pode filtrar por professor; professores veem suas próprias aulas e atividades de autoria identificada. Os filtros de aluno, modalidade e período também estão disponíveis. O período usa a data agendada da aula ou a data de criação da atividade; atividades antigas sem autoria ou modalidade não entram nos filtros correspondentes. A frequência é calculada apenas sobre presenças e ausências registradas, nunca pela conexão à sala.
- Em **Acompanhamento → Avaliações descritivas**, a administração ou o professor registra uma avaliação sem periodicidade fixa, com data, modalidade, avaliação geral e campos opcionais de pontos fortes, dificuldades, recomendações e próximas metas. Para criar, escolha um professor ativo que já tenha aula vinculada ao aluno. Cada avaliação é visível e editável apenas pela administração e pelo professor responsável; alunos, responsáveis e outros professores não a recebem. O histórico é filtrado pela data informada. Editar substitui o conteúdo anterior; a auditoria registra a ação, mas não permite recuperá-lo.
- Materiais ligados a uma aula são visíveis apenas para quem tem acesso à aula. Bandas ficam restritas à administração. A desativação de uma conta encerra suas sessões no servidor.
- Para recuperar uma conta ativa, a administração usa **Contas e convites → Recuperar senha**, confirma a identidade da pessoa e envia o link manualmente por um canal confiável. O link expira em 30 minutos, só pode ser usado uma vez e um novo link invalida o anterior. A troca encerra as sessões existentes; desativar a conta invalida links pendentes. Se ninguém conseguir acessar uma conta administradora, ainda não há recuperação por essa interface.
- Em **Auditoria**, a administração consulta os 100 eventos mais recentes: ações de contas, cadastros, agenda, materiais, relatórios e operações financeiras. Registram-se identificadores, ação e horário, sem senhas, valores financeiros nem conteúdo dos relatórios. Não se registram todas as leituras, falhas ou tentativas de acesso, e não há proteção contra alterações diretas no armazenamento; não é uma auditoria independente ou imutável.
- Eventos com mais de 365 dias deixam de aparecer e são removidos no próximo evento ou na limpeza diária enquanto o servidor estiver funcionando; se estiver desligado, a limpeza ocorre após a próxima inicialização. A retenção de backups é separada: cópias antigas podem continuar contendo eventos removidos.
- Em **Alunos**, a administração recebe aviso para aluno com data de nascimento cadastrada e menos de 18 anos sem conta ativa de responsável vinculada. Uma data ausente ou convite pendente não confirma o vínculo; o cálculo usa a data de São Paulo. O aviso não bloqueia acesso e não comprova consentimento ou conformidade legal.
- Em **Privacidade**, contas autenticadas podem registrar pedidos de acesso, correção, exclusão ou outros pedidos sobre seus dados; alunos e responsáveis também podem selecionar alunos vinculados. Somente a conta solicitante e a administração veem cada pedido, seus detalhes e o histórico de respostas da administração. As respostas são manuais, não podem ser editadas ou removidas pela interface e não alteram a situação do pedido; a administração pode concluí-lo ou reabri-lo separadamente. A confirmação da identidade e o atendimento são manuais. Não há prazo automático, notificação, exportação nem exclusão de dados; o solicitante precisa retornar à plataforma para consultar a resposta. A conclusão registrada não comprova o atendimento. Pedidos e respostas permanecem no armazenamento e nos backups, sem exclusão automática ou interface de remoção, até que a política de retenção seja definida.
- Senhas usam scrypt. Há uma sessão por conta, válida por até oito horas e persistida no mesmo armazenamento dos dados; um novo acesso invalida a sessão anterior. No servidor local, ela também fica no arquivo de dados. Reiniciar o servidor não encerra a sessão; sair, desativar a conta ou recuperar a senha a revoga. Abas do mesmo navegador recebem aviso quando suportam BroadcastChannel; em outro dispositivo, dados já exibidos podem continuar visíveis até uma nova solicitação ou a expiração. Os limites de tentativas continuam na memória do processo e precisam ser revistos para uso atrás de proxy e em múltiplas instâncias. Não há envio automático de e-mail.

## Preparação para Render e `/mba`

O ambiente de testes usa um schema separado no PostgreSQL e atende em `/mba/`. Permanece restrito a dados fictícios; a publicação não significa que esteja pronto para uso real.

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
| Health check | `/mba/health` |

O Render fornece `PORT`. A origem deve corresponder ao domínio realmente usado pelo navegador; configure DNS, domínio e HTTPS antes de testar. Com `BASE_PATH=/mba`, a aplicação redireciona `/mba` para `/mba/` e gera convites com o prefixo. Fora do Render, sem `DATABASE_URL`, o protótipo usa o arquivo local; em produção ou no Render, iniciar sem banco configurado falha em vez de usar dados temporários.

A rota pública de health check retorna `200` quando consegue consultar o registro da academia e `503` quando o armazenamento está indisponível. Ela não expõe os dados nem comprova que todas as funções estão operacionais; não substitui monitoramento, testes de restauração ou os demais requisitos para produção.
No Render, falhas consecutivas do health check podem retirar a instância de serviço e reiniciá-la; uma indisponibilidade prolongada do banco pode, portanto, interromper salas e o acesso ao sistema. Valide o comportamento e os alertas em um ambiente de testes antes de ativá-lo no serviço existente.

Confira se seu plano oferece os meios necessários para executar a inicialização: serviços gratuitos do Render não oferecem shell, e o PostgreSQL gratuito tem prazo de expiração. Verifique os [planos e limitações atuais](https://render.com/docs/free) antes de qualquer implantação. Crie os dados iniciais sem expor o banco ou credenciais.

## Recursos e limitações

- Um aluno pode estudar várias modalidades. Há agenda, recorrência limitada, materiais por link, atividades e sala de vídeo para até seis participantes.
- A sala usa WebRTC entre navegadores; sinalização e controle de presença ficam na memória de uma única instância. Reinícios interrompem salas; não escale para múltiplas instâncias com a implementação atual. Clientes modificados podem manter conexões de mídia já estabelecidas mesmo após uma revogação.
- As animações começam ativadas, inclusive quando o dispositivo indica preferência por movimento reduzido. O botão **Animações** permite desativá-las ou reativá-las; a escolha é salva no navegador quando possível.
- A câmera e a partitura compartilhada aparecem em janelas independentes, redimensionáveis na visualização de cada participante. Para exibir uma partitura, compartilhe a janela ou aba em que ela está aberta. Não há envio de arquivos, áudio do sistema ou gravação.
- Câmera, microfone e compartilhamento de tela exigem `localhost` ou HTTPS. Para redes reais é necessário avaliar e implantar STUN/TURN: `ICE_SERVERS` aceita uma lista JSON entregue aos navegadores; não inclua credenciais que não possam ser expostas. A configuração, por si só, não implanta os servidores.
- A segurança ainda exige revisão independente, controle de tentativas adequado atrás do proxy, gestão de sessões, recuperação de senha, monitoramento, backup e testes reais. Também são necessárias análise de privacidade e adequação à LGPD antes de usar dados reais, especialmente de crianças.
- Horários usam o fuso do navegador; não há envio de lembretes com a página fechada, sincronização de metrônomo ou garantia de latência adequada para tocar em conjunto.
