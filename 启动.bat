@echo off
chcp 936 >nul
title BIM 可视化工作台
rem Electron 会认这个变量，一旦被设成 1 就以 Node 模式运行、不弹窗口。必须清掉。
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0"

if not exist "apps\desktop\node_modules\.bin\electron.CMD" (
  echo.
  echo   [错误] 依赖没装。
  echo   请先在这个目录执行一次： pnpm install
  echo.
  pause
  exit /b 1
)

if not exist "apps\desktop\out\main\index.js" (
  echo   第一次启动，正在构建界面，大约十几秒…
  call pnpm --filter @bimvz/desktop build
  if errorlevel 1 (
    echo.
    echo   [错误] 构建失败，看看上面的报错。
    pause
    exit /b 1
  )
)

cd /d "%~dp0apps\desktop"
start "" "node_modules\.bin\electron.CMD" .
exit /b 0
