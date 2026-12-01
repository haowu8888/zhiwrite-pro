@echo off
setlocal

cd /d "%~dp0"

echo [1/5] Checking project directory...
if not exist "package.json" (
  echo ERROR: package.json not found. Please run this script from the project root.
  exit /b 1
)

echo [2/5] Checking npm...
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm.cmd not found. Please install Node.js first.
  exit /b 1
)

echo [3/5] Checking environment config...
if not exist ".env" (
  echo ERROR: .env not found.
  echo Copy .env.example to .env, then fill real AI_API_KEY and AI service settings.
  echo Command:
  echo   copy .env.example .env
  exit /b 1
)

echo [4/5] Checking dependencies...
if not exist "node_modules" (
  echo node_modules not found. Installing dependencies...
  call npm.cmd install
  if errorlevel 1 (
    echo ERROR: npm install failed.
    exit /b 1
  )
)

echo [5/5] Migrating database and starting server...
call npm.cmd run migrate
if errorlevel 1 (
  echo ERROR: database migration failed.
  exit /b 1
)

echo.
echo Server will start at the PORT configured in .env, usually:
echo   http://127.0.0.1:3000
echo.
call npm.cmd run dev
