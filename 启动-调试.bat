@echo off
chcp 936 >nul
title BIM 可视化工作台（调试窗口）
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0"

if not exist "apps\desktop\node_modules\.bin\electron.CMD" (
  echo   [错误] 依赖没装，先跑 pnpm install
  pause
  exit /b 1
)
if not exist "apps\desktop\out\main\index.js" (
  echo   正在构建…
  call pnpm --filter @bimvz/desktop build
)

cd /d "%~dp0apps\desktop"
rem 用 call 而不是 start：这个窗口一直开着，能看到主进程日志和报错
call "node_modules\.bin\electron.CMD" .
echo.
echo   程序已退出（退出码 %errorlevel%）
pause
