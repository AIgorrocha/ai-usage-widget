# Como desfazer a aba Orquestrador e o visual novo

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

## 2. Restaurar o programa instalado (versão 1.0.0)

Antes da instalação foi feita uma cópia da pasta instalada em
`%LOCALAPPDATA%\Programs\AI Usage.bak-2026-12-09`. Para voltar a ela:

```powershell
Stop-Process -Name "AI Usage" -Force -ErrorAction SilentlyContinue
$p = "$env:LOCALAPPDATA\Programs"
Remove-Item -Recurse -Force "$p\AI Usage"
Copy-Item -Recurse "$p\AI Usage.bak-2026-12-09" "$p\AI Usage"
Start-Process "$p\AI Usage\AI Usage.exe"
```

Observações:

- Posição da janela, modo compacto e histórico semanal ficam em
  `%APPDATA%\ai-usage` e não são tocados pela instalação nem pela restauração.
  A única coisa nova ali é o campo `orqNotify` (aviso de "esperando você") em
  `window-state.json`, que a versão antiga simplesmente ignora, e o arquivo de
  registro `ai-usage.log`, que pode ser apagado.
- A lista "Aplicativos instalados" do Windows continuará dizendo 1.1.0 depois
  da restauração. É só o rótulo; o programa que roda é o 1.0.0.
- Quando não precisar mais da cópia, apague a pasta `AI Usage.bak-2026-12-09`
  (cerca de 350 MB).
- O instalador antigo continua em `release\AI-Usage-Setup-1.0.0.exe`, se
  preferir reinstalar por ele (`/S` instala em silêncio).
