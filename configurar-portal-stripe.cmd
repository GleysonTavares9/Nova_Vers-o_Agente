@echo off
chcp 65001 >nul
title Portal de cobrança direto (Stripe)
cd /d "%~dp0servidor-de-licencas"
echo.
echo  Este passo faz o botao "Ver cobrancas, trocar cartao ou cancelar"
echo  abrir o portal da Stripe DIRETO, sem pedir e-mail ao cliente.
echo.
echo  Antes, crie a chave na Stripe (modo de producao):
echo    Desenvolvedores - Chaves de API - Criar chave restrita
echo    Nome: Central portal   /   Permissao: "Portal do cliente" = Gravacao
echo    (deixe todas as outras como Nenhuma) e copie a chave (comeca com rk_live_)
echo.
echo  Quando pedir, cole a chave e aperte Enter (ela nao aparece na tela).
echo.
call npx --yes wrangler secret put STRIPE_SECRET_KEY
if errorlevel 1 goto erro
echo.
echo  Publicando o servidor de licencas...
call npx --yes wrangler deploy
if errorlevel 1 goto erro
echo.
echo  [OK] Pronto. Na Central: Planos - "Ver cobrancas, trocar cartao ou cancelar".
goto fim
:erro
echo.
echo  [!!] Algo deu errado (veja as mensagens acima). Se pedir login da Cloudflare, entre e rode de novo.
:fim
echo.
pause
