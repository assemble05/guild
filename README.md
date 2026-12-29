<img src="logo/logo.png" width="96" alt="Logo da Guild">

# Guild no celular

Acompanhe e responda os agentes do seu OpenBot por um celular Android.

![Tela inicial, com agentes de exemplo](fotos/c-inicio.png)

Funciona com o celular de pé ou deitado.

<img src="fotos/pe-inicio.png" width="240" alt="Início de pé"> <img src="fotos/pe-conversa.png" width="240" alt="Conversa de pé"> <img src="fotos/pe-decisao.png" width="240" alt="Decisão de pé">

O app é a tela, e o seu PC faz o trabalho. O PC precisa ficar ligado, com o OpenBot aberto.

## Precisa de

- Windows 10 ou 11, com OpenBot e pelo menos um agente
- Android 7 ou mais novo e um cabo USB de dados

## Instalar

1. No OpenBot, ligue **Permissions > Local scripts** em cada agente que quiser responder pelo celular.
2. No celular, ative a **Depuração USB** e ligue o cabo ao PC.
3. Baixe `Guild-celular.zip` em **Releases**, extraia e abra `1 - Instalar`.

O passo a passo completo, o uso sem cabo e a solução de problemas estão no [Tutorial.pdf](Tutorial.pdf).

## O que tem aqui

| Pasta ou arquivo | Para que serve |
|---|---|
| `*.bat` | Instalar, abrir, usar sem cabo e desinstalar |
| `programa/` | Programa do PC (Node.js, sem dependências) e a tela do app |
| `Guild.apk` | App Android pronto |
| `app/` | Código do app Android. `montar.sh` gera o APK com a sua própria chave |

## Segurança

- O programa só atende o próprio PC e exige uma chave criada na instalação. O celular chega a ele pelo cabo ou por Wi-Fi, com a depuração do Android.
- Ele lê os dados do OpenBot sem alterar nada. Mensagens e respostas passam pela entrada oficial "Local scripts".
- Use sem cabo só em Wi-Fi de confiança.
