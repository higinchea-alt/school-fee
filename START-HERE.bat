@echo off
cd /d "%~dp0"
title School Fee Server
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Opening the download page.
  echo Install the LTS version, then double-click this file again.
  start https://nodejs.org
  pause
  exit /b
)
if not exist node_modules (
  echo Installing, please wait about 1 minute...
  call npm.cmd install
  if errorlevel 1 (
    echo Install failed. Take a photo of this window and send it to Claude.
    pause
    exit /b
  )
)
if not exist .env (
  echo.
  echo First time setup. Use letters and numbers only for the password.
  set /p PW=Choose an admin password:
  set /p TK=Paste your Bakong token and press Enter :
  > .env echo ADMIN_PASSWORD=%PW%
  >> .env echo BAKONG_TOKEN=%TK%
  >> .env echo BAKONG_ACCOUNT=khqr@aclb
  >> .env echo BAKONG_ACCOUNT_INFO=85587336679
  >> .env echo ACQUIRING_BANK=ACLEDA
  >> .env echo MERCHANT_NAME=CHEA HIGECH
  >> .env echo MERCHANT_CITY=PHNOM PENH
  >> .env echo CURRENCY=USD
  >> .env echo PORT=3000
  >> .env echo POLL_SECONDS=30
  >> .env echo DAILY_CHECK_LIMIT=90
  >> .env echo QR_MINUTES=10
  >> .env echo BAKONG_BASE=
  echo Saved.
)
echo.
echo Starting. Keep this window open. Open Chrome and go to:
echo   http://localhost:3000          (parents)
echo   http://localhost:3000/admin    (you)
echo.
start "" http://localhost:3000/admin
call npm.cmd start
pause
