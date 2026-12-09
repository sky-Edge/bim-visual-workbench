@echo off
chcp 936 >nul
setlocal EnableExtensions
title BIM 可视化工作台
rem Electron 会认这个变量，一旦被设成 1 就以 Node 模式运行、不弹窗口，必须清掉。
set "ELECTRON_RUN_AS_NODE="
set "ROOT=%~dp0"
cd /d "%ROOT%"

if not exist "apps\desktop\node_modules\.bin\electron.CMD" (
  echo.
  echo   [错误] 依赖尚未安装。
  echo   请先在项目根目录执行一次： pnpm install
  echo.
  pause
  exit /b 1
)

set "ELECTRON_EXE=%ROOT%apps\desktop\node_modules\electron\dist\electron.exe"

rem 兜底：若 pnpm 切换了带 peer 后缀的 electron 目录导致缺少 dist\electron.exe，自动复用 .pnpm 中已有的运行时
if not exist "%ELECTRON_EXE%" (
  for /d %%D in ("%ROOT%node_modules\.pnpm\electron@*") do (
    if exist "%%~fD\node_modules\electron\dist\electron.exe" (
      set "ELECTRON_EXE=%%~fD\node_modules\electron\dist\electron.exe"
    )
  )
)

if not exist "%ELECTRON_EXE%" (
  echo.
  echo   [提示] 缺少 Electron 桌面运行时，正在尝试补齐下载...
  node "apps\desktop\node_modules\electron\install.js"
  if errorlevel 1 (
    echo.
    echo   [错误] Electron 运行时下载失败，请检查网络或代理后重试。
    echo.
    pause
    exit /b 1
  )
)

if not exist "apps\desktop\out\main\index.js" (
  echo   第一次启动，正在构建界面，大约十几秒...
  call pnpm --filter @bimvz/desktop build
  if errorlevel 1 (
    echo.
    echo   [错误] 构建失败，请查看上方报错信息。
    echo.
    pause
    exit /b 1
  )
)

cd /d "%ROOT%apps\desktop"
if exist "%ELECTRON_EXE%" (
  start "" "%ELECTRON_EXE%" .
) else (
  start "" "node_modules\.bin\electron.CMD" .
)
exit /b 0
