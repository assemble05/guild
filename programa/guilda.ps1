# Guild no celular: instalar, abrir, usar sem cabo e remover.
param([string]$Acao = 'instalar', [string]$Casa = (Join-Path $env:LOCALAPPDATA 'GuildaCelular'), [switch]$SemCelular)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Porta = if ($env:GUILDA_PORTA) { [int]$env:GUILDA_PORTA } else { 8770 }
$Adb = Join-Path $Casa 'platform-tools\adb.exe'
$Inicio = Join-Path ([Environment]::GetFolderPath('Startup')) 'Guild no celular.vbs'
$InicioAntigo = Join-Path ([Environment]::GetFolderPath('Startup')) 'Guilda no celular.vbs'
$App = 'pl.guilda.celular'

function Write-Ok($t) { Write-Host "  OK  $t" -ForegroundColor Green }
function Write-Step($t) { Write-Host "`n$t" -ForegroundColor Cyan }
function Write-Aviso($t) { Write-Host "  !   $t" -ForegroundColor Yellow }
# O adb escreve avisos no canal de erro; aqui eles viram texto comum.
function Invoke-Adb { $ErrorActionPreference = 'Continue'; (& $Adb @args 2>&1 | ForEach-Object { "$_" }) -join "`n" }

function Get-Phone {
  $avisado = ''
  for ($i = 0; $i -lt 150; $i++) {
    $l = @((Invoke-Adb devices) -split "`r?`n" | Where-Object { $_ -match '^\S+\s+(device|unauthorized|offline)\s*$' -and $_ -notmatch '^emulator-' })
    # Cabo antes do Wi-Fi.
    $bom = @($l | Where-Object { $_ -match '\sdevice\s*$' } | Sort-Object { $_ -match '^\S+:\d+\s' })
    if ($bom.Count) { return ($bom[0] -split '\s+')[0] }
    $falta = if ($l -match 'unauthorized') { 'Olhe o celular e toque em "Permitir" (marque "Sempre permitir deste computador").' } else { 'Esperando o celular: ligue o cabo USB, com a "Depuração USB" ativada (passo 2 do tutorial).' }
    if ($falta -ne $avisado) { Write-Aviso $falta; $avisado = $falta }
    Start-Sleep 2
  }
  throw 'O celular não apareceu. Troque o cabo (alguns só carregam) ou a entrada USB e tente de novo.'
}

# So para o node.exe desta pasta: nenhum outro programa usa essa copia.
function Stop-Guilda { Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $Casa 'node.exe') } | Stop-Process -Force; Start-Sleep 1 }
function Test-Guilda { try { (Invoke-WebRequest "http://localhost:$Porta/" -UseBasicParsing -TimeoutSec 3).Content -match '<title>Guild</title>' } catch { $false } }
function Start-Guilda {
  if (Test-Guilda) { return }
  Start-Process (Join-Path $Casa 'node.exe') -ArgumentList ('"' + (Join-Path $Casa 'guilda-celular.mjs') + '"') -WorkingDirectory $Casa -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) { Start-Sleep 1; if (Test-Guilda) { return } }
  throw "O programa da Guild não abriu. Reinicie o PC e tente de novo. Se continuar, outro programa pode estar usando a porta $Porta."
}
function Open-Phone($serie) {
  $chave = (Get-Content -Raw (Join-Path $Casa 'chave.txt')).Trim()
  [void](Invoke-Adb -s $serie reverse "tcp:$Porta" "tcp:$Porta")
  $r = Invoke-Adb -s $serie shell "am start -n $App/.Main --es k $chave"
  if ($r -match 'Error|Exception') { throw "O app não abriu no celular. $r" }
}

function Install-Guilda {
  Write-Step '1 de 4  Conferindo o OpenBot'
  $ob = Join-Path $env:APPDATA 'OpenBot'
  if (-not (Test-Path (Join-Path $ob 'openbot.db'))) { throw 'Não achei o OpenBot neste usuário do Windows. Instale, abra uma vez, crie um agente e rode de novo.' }
  Write-Ok 'OpenBot encontrado'
  if (-not (Test-Path (Join-Path $ob 'automation\url'))) { Write-Aviso 'Falta ligar "Local scripts" nos agentes (passo 1 do tutorial). Sem isso dá para ver, mas não para responder.' }

  Write-Step '2 de 4  Copiando e baixando o que falta (cerca de 100 MB na primeira vez)'
  Stop-Guilda
  New-Item -ItemType Directory -Force $Casa | Out-Null
  Copy-Item (Join-Path $PSScriptRoot '*') $Casa -Recurse -Force
  $no = Join-Path $Casa 'node.exe'
  if (-not (Test-Path $no)) {
    # Node.js: o motor que roda a Guild. Vem do site oficial e o arquivo e conferido com a soma publicada la.
    $base = 'https://nodejs.org/dist/latest-v24.x'
    Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile "$no.soma" -UseBasicParsing
    $linha = Get-Content "$no.soma" | Where-Object { $_ -match '\swin-x64/node\.exe\s*$' } | Select-Object -First 1
    Remove-Item "$no.soma"
    Invoke-WebRequest "$base/win-x64/node.exe" -OutFile "$no.baixando" -UseBasicParsing
    if (-not $linha -or (Get-FileHash "$no.baixando" -Algorithm SHA256).Hash -ne ($linha -split '\s+')[0]) { Remove-Item "$no.baixando"; throw 'O download do Node.js veio com defeito. Rode de novo.' }
    Move-Item "$no.baixando" $no
  }
  Write-Ok 'Node.js, que roda o programa'
  if (-not (Test-Path $Adb)) {
    $zip = Join-Path $Casa 'adb.zip'
    Invoke-WebRequest 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip -UseBasicParsing
    Expand-Archive $zip $Casa -Force
    Remove-Item $zip
  }
  Write-Ok 'Ferramenta do Google que conversa com o celular'

  Write-Step '3 de 4  Ligando a Guild no PC'
  Start-Guilda
  if ($SemCelular) { Write-Ok 'Ligada'; return }
  $linha = 'CreateObject("WScript.Shell").Run """' + $no + '"" ""' + (Join-Path $Casa 'guilda-celular.mjs') + '""", 0, False'
  [IO.File]::WriteAllText($Inicio, "' Liga a Guild do celular junto com o Windows. Apague este arquivo para parar.`r`n$linha`r`n", [Text.Encoding]::Unicode)
  if (Test-Path $InicioAntigo) { Remove-Item $InicioAntigo -Force }
  Write-Ok 'Ligada, e vai ligar sozinha com o Windows'

  Write-Step '4 de 4  Instalando no celular'
  $serie = Get-Phone
  $r = Invoke-Adb -s $serie install -r (Join-Path (Split-Path $PSScriptRoot) 'Guild.apk')
  if ($r -notmatch 'Success') {
    if ($r -match 'USER_RESTRICTED|CANCELED') { throw 'O celular recusou. Em Xiaomi, ative também "Instalar via USB" nas Opções do desenvolvedor; nos outros, aceite o aviso na tela.' }
    throw "O celular recusou a instalação. $r"
  }
  Open-Phone $serie
  Write-Ok 'App instalado e aberto no celular'
  Write-Host "`nPronto! A Guild está no celular." -ForegroundColor Green
}

try {
  if ($Acao -in 'abrir', 'semcabo' -and -not (Test-Path $Adb)) { throw 'Rode primeiro o "1 - Instalar".' }
  switch ($Acao) {
    'instalar' { Install-Guilda }
    'abrir' {
      Start-Guilda
      $wifi = Join-Path $Casa 'wifi.txt'
      if (Test-Path $wifi) { [void](Invoke-Adb connect (Get-Content -Raw $wifi).Trim()) }
      Open-Phone (Get-Phone)
      Write-Ok 'Aberta no celular'
    }
    'semcabo' {
      Write-Step 'Deixe o cabo ligado e o celular no mesmo Wi-Fi do PC'
      $serie = Get-Phone
      if ($serie -match ':') { Write-Ok 'Já está sem cabo.'; return }
      $ip = [regex]::Match((Invoke-Adb -s $serie shell 'ip -4 addr show wlan0'), 'inet (\d+\.\d+\.\d+\.\d+)').Groups[1].Value
      if (-not $ip) { throw 'O celular não está no Wi-Fi.' }
      [void](Invoke-Adb -s $serie tcpip 5555)
      Start-Sleep 3
      $r = Invoke-Adb connect "${ip}:5555"
      if ($r -notmatch 'connected to') { throw "O PC não alcançou o celular. Os dois precisam estar no mesmo Wi-Fi. $r" }
      [IO.File]::WriteAllText((Join-Path $Casa 'wifi.txt'), "${ip}:5555")
      Start-Guilda
      Open-Phone "${ip}:5555"
      Write-Ok 'Pronto, pode tirar o cabo. Se o celular reiniciar, ligue o cabo e rode isto de novo.'
    }
    'remover' {
      Stop-Guilda
      if (Test-Path $Adb) { [void](Invoke-Adb kill-server) }
      foreach ($v in $Inicio, $InicioAntigo) { if (Test-Path $v) { Remove-Item $v -Force } }
      Start-Sleep 1
      if (Test-Path (Join-Path $Casa 'guilda-celular.mjs')) { Remove-Item $Casa -Recurse -Force }
      Write-Ok 'Removida do PC. No celular, desinstale o app como qualquer outro e desligue a Depuração USB.'
    }
    default { throw "Ação desconhecida: $Acao" }
  }
} catch { Write-Host "`nNão deu certo: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
