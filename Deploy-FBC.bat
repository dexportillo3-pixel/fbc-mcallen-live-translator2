@echo off
setlocal
cd /d "%~dp0"
echo ==========================================
echo FBC McAllen Live Translator - Cloudflare
echo ==========================================
where node >nul 2>nul
if errorlevel 1 (
 echo Node.js is not installed. Install the current LTS from https://nodejs.org/en/download
 echo Then double-click Deploy-FBC.bat again.
 pause
 exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
 echo npm is missing. Reinstall Node.js LTS.
 pause
 exit /b 1
)
echo Checking project and installing Cloudflare deployment tools...
call npm install
if errorlevel 1 goto fail
call npm run check
if errorlevel 1 goto fail
echo Log into YOUR Cloudflare account in the browser and approve Wrangler.
call npx wrangler login
if errorlevel 1 goto fail
echo Deploying the church website. It stays locked until all secrets are configured.
call npx wrangler deploy
if errorlevel 1 goto fail
echo.
echo Paste your OpenAI API key in the private Wrangler prompt, NOT in chat.
call npx wrangler secret put OPENAI_API_KEY
if errorlevel 1 goto fail
echo.
echo Enter a NEW studio password of at least 12 characters, known only to the operator.
call npx wrangler secret put STUDIO_PASSWORD
if errorlevel 1 goto fail
echo.
echo Enter the congregation's shared invitation password, Christmas for the initial test.
call npx wrangler secret put ROOM_PASSWORD
if errorlevel 1 goto fail
call npx wrangler deploy
if errorlevel 1 goto fail
echo.
echo Finished! Copy the HTTPS workers.dev URL printed above and add /studio for the laptop.
echo Sign in at /studio, then copy the generated private listener link and send it to your wife.
echo Keep your API key and studio password private.
pause
exit /b 0
:fail
echo A step failed. Do not paste any API key into chat or a screenshot. Ask for help with the error message only.
pause
exit /b 1
