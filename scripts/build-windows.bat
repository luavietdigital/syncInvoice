@echo off
chcp 65001 >nul
setlocal

echo ============================================================
echo   SyncInvoice — Dong goi bo cai dat Windows (.exe)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai dat Node.js. Vui long tai Node.js 20 LTS tai https://nodejs.org
  pause
  exit /b 1
)

cd /d "%~dp0.."

echo [1/4] Cai dat thu vien nen tang...
call npm install
if errorlevel 1 goto :error

echo.
echo [2/4] Bien dich giao dien Web (Vite) va May chu cuc bo (esbuild)...
call npm run build
if errorlevel 1 goto :error
call npm run build:server
if errorlevel 1 goto :error

echo.
echo [3/4] Cai dat cong cu dong goi Electron (tam thoi)...
call npm install --no-save electron@35.1.5 electron-builder@26.0.12
if errorlevel 1 goto :error

echo.
echo [4/4] Tao file cai dat SyncInvoice-Setup.exe...
call npx electron-builder --win nsis --config desktop/electron-builder.yml --publish never
if errorlevel 1 goto :error

echo.
echo ============================================================
echo   HOAN TAT! File cai dat nam trong thu muc: release\
echo ============================================================
start "" "%cd%\release"
pause
exit /b 0

:error
echo.
echo [LOI] Qua trinh dong goi gap su co. Vui long kiem tra thong bao o tren.
pause
exit /b 1
