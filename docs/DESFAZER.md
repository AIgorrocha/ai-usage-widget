# Como desfazer o visual novo e a aba Orquestrador

Duas coisas podem ser desfeitas, e cada uma é independente: o **código** (pasta
do projeto) e o **programa instalado** no Windows.

## 1. Voltar o código ao ponto de segurança

O ponto de segurança é o commit `2f52fe6` ("estado local antes da aba
Orquestrador"), que fica na branch `todos-na-mesma-tela`. A nova versão vive
na branch `orquestrador-e-visual`; nada foi enviado ao GitHub.

No PowerShell, dentro da pasta do projeto:

```powershell
cd "C:\Users\Igor\Desktop\PROJETOS GIT\ai-usage-widget"
git checkout todos-na-mesma-tela
```

Isso troca os arquivos para o estado de antes, sem apagar a branch nova (dá
para voltar com `git checkout orquestrador-e-visual`). Para descartar a branch
nova de vez, depois de trocar: `git branch -D orquestrador-e-visual`.

## 1b. Voltar só a tela nova (1.2.0) para a anterior (1.1.0)

O último commit da versão 1.1.0 é `84346b4`. Para voltar o código a ela:
`git checkout 84346b4` (ou `git revert` dos commits "v1.2" para manter o histórico).

## 2. Restaurar o programa instalado

Há cópias da pasta instalada, feitas antes de cada instalação:

- `AI Usage.bak-1.2.1`: o programa na versão 1.2.1 (gaveta nova; nomes sob os avatares cortavam). Para voltar a ela, use esse nome nos comandos abaixo.
- `AI Usage.bak-1.1.0`: o programa na versão 1.1.0 (aba Orquestrador, visual anterior).
- `AI Usage.bak-2026-12-09`: o programa na versão 1.0.0 (original).

Para voltar à 1.1.0, troque o nome da pasta na linha abaixo por `AI Usage.bak-1.1.0`.
Para voltar à 1.0.0, use `AI Usage.bak-2026-12-09`.

Todas ficam em `%LOCALAPPDATA%\Programs`. Comandos (exemplo com a 1.1.0):

```powershell
Stop-Process -Name "AI Usage" -Force -ErrorAction SilentlyContinue
$p = "$env:LOCALAPPDATA\Programs"
Remove-Item -Recurse -Force "$p\AI Usage"
Copy-Item -Recurse "$p\AI Usage.bak-1.1.0" "$p\AI Usage"
Start-Process "$p\AI Usage\AI Usage.exe"
```

Observações:

- Posição da janela, modo compacto e histórico semanal ficam em
  `%APPDATA%\ai-usage` e não são tocados pela instalação nem pela restauração.
  A única coisa nova ali (desde a 1.1.0) é o campo `orqNotify` (aviso de "esperando você") em
  `window-state.json`, que a versão antiga simplesmente ignora, e o arquivo de
  registro `ai-usage.log`, que pode ser apagado.
- A lista "Aplicativos instalados" do Windows continuará dizendo 1.2.0 depois
  da restauração. É só o rótulo; o programa que roda é o da cópia restaurada.
- Quando não precisar mais das cópias, apague as pastas `AI Usage.bak-*`
  (cerca de 350 MB cada).
- Os instaladores antigos (1.0.0 e 1.1.0) continuam na pasta `release`, se
  preferir reinstalar por ele (`/S` instala em silêncio).
