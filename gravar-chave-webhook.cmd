@echo off
chcp 65001 >nul
title Gravar chave do webhook da Stripe
cd /d "%~dp0servidor-de-licencas"
echo.
echo Cole a chave de assinatura do webhook (comeca com whsec_) e aperte Enter.
echo Ela nao aparece na tela enquanto voce cola - isso e normal.
echo.
call npx wrangler secret put STRIPE_WEBHOOK_SECRET
echo.
echo Pronto. Pode fechar esta janela.
pause
