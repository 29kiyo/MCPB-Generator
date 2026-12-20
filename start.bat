@echo off
rem MCPB Generator 起動用 (初回は自動でビルドします)
cd /d "%~dp0"
if not exist node_modules (
  echo 初回セットアップ: npm install を実行します...
  call npm install || goto :fail
)
if not exist dist\main\main.js (
  echo ビルド中...
  call npm run build || goto :fail
)
call npm start
goto :eof
:fail
echo 失敗しました。上のエラーを確認してください。
pause
